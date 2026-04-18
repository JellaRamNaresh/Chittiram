import os
import re
import sys
import time
import uuid
import tempfile
from datetime import datetime
from urllib.parse import urlparse
import requests

from dotenv import load_dotenv
load_dotenv()
from config import GEMINI_API_KEYS, GEMINI_MODEL

from flask import Flask, Response, jsonify, render_template, request, stream_with_context

from emotion.detector import detect_emotion
from emotion.log import log_emotion
from llm.connector import query_llm, query_llm_stream
from memory.store import load_recent, save_message
from routes.tts import tts_bp
from services.chat_sessions import (
    append_message as append_chat_message,
    create_chat,
    load_chat,
)
from services.google_search import google_search
from services.intent_router import classify_intent
from services.memory_store import (
    get_conversation_summary,
    get_memory_context,
    load_memory,
    save_memory,
    store_time_event,
    update_profile,
    store_user_note,
    update_last_topics,
)
from services.memory_summary import update_conversation_summary
from services.memory_reasoner import generate_memory_prompt
from services.profile_learning import extract_profile_info
from services.rate_limiter import check_chat_limit, check_search_limit
from services.response_cache import get_cached_response, store_response
from services.request_logger import log_request
from services.stt_service import transcribe_audio
from services.topic_anchor import expand_followup, update_topic_anchor
from services.time_memory import extract_time_event
from services.tool_router import route_tools

ELEVEN_API_KEY = os.getenv("ELEVEN_API_KEY")
ELEVEN_VOICE_ID = os.getenv("ELEVEN_VOICE_ID")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "gemma:2b")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434/api/generate")
OLLAMA_TAGS_URL = os.getenv("OLLAMA_TAGS_URL", "http://localhost:11434/api/tags")
OLLAMA_TIMEOUT_SECONDS = int(os.getenv("OLLAMA_TIMEOUT_SECONDS", "45"))
OFFLINE_HISTORY_LIMIT = int(os.getenv("OFFLINE_HISTORY_LIMIT", "4"))
OFFLINE_MAX_PROMPT_CHARS = int(os.getenv("OFFLINE_MAX_PROMPT_CHARS", "2200"))
OFFLINE_MODE = False

def resource_path(relative_path):
    try:
        base_path = sys._MEIPASS
    except Exception:
        base_path = os.path.abspath(".")
    return os.path.join(base_path, relative_path)


def internet_available() -> bool:
    """Return True when a quick outbound connectivity check succeeds."""
    try:
        requests.get("https://www.google.com", timeout=2)
        return True
    except Exception:
        return False


def _messages_to_prompt(messages: list[dict]) -> str:
    """Convert the existing chat message structure into a plain prompt for Ollama."""
    prompt_parts = []
    for message in messages:
        role = str(message.get("role", "")).strip().lower()
        content = str(message.get("content", "")).strip()
        if not content:
            continue

        if role == "system":
            prompt_parts.append(content)
        elif role == "user":
            prompt_parts.append(f"User: {content}")
        elif role == "assistant":
            prompt_parts.append(f"Assistant: {content}")

    return "\n\n".join(prompt_parts)


def _build_offline_prompt(messages: list[dict]) -> str:
    """
    Build a compact prompt for local models.
    The offline model needs much less context than Gemini to stay fast and stable.
    """
    system_notes: list[str] = []
    dialogue: list[tuple[str, str]] = []

    for message in messages:
        role = str(message.get("role", "")).strip().lower()
        content = " ".join(str(message.get("content", "")).split()).strip()
        if not content:
            continue

        if role == "system":
            if (
                "appears" in content.lower()
                or "respond" in content.lower()
                or "profile" in content.lower()
                or "upcoming events" in content.lower()
            ):
                system_notes.append(content[:220])
        elif role in {"user", "assistant"}:
            dialogue.append((role, content[:280]))

    recent_dialogue = dialogue[-OFFLINE_HISTORY_LIMIT:]
    recent_user_messages = [content for role, content in recent_dialogue if role == "user"]
    last_assistant_reply = next(
        (content for role, content in reversed(recent_dialogue) if role == "assistant"),
        "",
    )

    prompt_parts = [
        "You are Chittee 7.9, an emotionally intelligent AI companion.",
        "Never describe yourself as a generic chatbot, bot, or assistant.",
        "If the user asks who you are, say you are Chittee 7.9.",
        "Reply in a natural conversational style using 1 to 2 short sentences unless the user asks for more detail.",
        "Keep answers warm, clear, interactive, and under 55 words when possible.",
        "Stay on the user's latest topic only.",
        "Do not mention unrelated earlier topics.",
        "Do not repeat earlier replies.",
        "Do not use numbered lists unless the user explicitly asks for steps.",
    ]

    if system_notes:
        prompt_parts.append("Helpful context:")
        prompt_parts.extend(f"- {note}" for note in system_notes[-3:])

    if len(recent_user_messages) > 1:
        prompt_parts.append("Recent user context:")
        for content in recent_user_messages[-3:-1]:
            prompt_parts.append(f"- {content}")

    if last_assistant_reply:
        prompt_parts.append("Previous Chittee reply for continuity (do not copy or repeat):")
        prompt_parts.append(last_assistant_reply[:220])

    latest_user_message = recent_user_messages[-1] if recent_user_messages else ""
    if latest_user_message:
        prompt_parts.append(f"Current user message: {latest_user_message}")

    prompt_parts.append("Chittee 7.9:")
    prompt = "\n".join(prompt_parts).strip()
    return prompt[:OFFLINE_MAX_PROMPT_CHARS]


def _compact_offline_response(text: str) -> str:
    clean = " ".join(str(text or "").split()).strip()
    if not clean:
        return ""

    clean = re.sub(r"\bChittee\s*9\b", "Chittee 7.9", clean, flags=re.IGNORECASE)
    clean = re.sub(r"\bChittee\b(?!\s*7\.9)", "Chittee 7.9", clean, flags=re.IGNORECASE)
    clean = re.sub(
        r"\b(i am|i'm)\s+a\s+(generic\s+)?chatbot\b[^.!?]*",
        "I am Chittee 7.9, your AI companion.",
        clean,
        flags=re.IGNORECASE,
    )
    clean = re.sub(r"(?:^|\s)\d+\.\s*", " ", clean).strip()

    sentences = [segment.strip() for segment in re.split(r"(?<=[.!?])\s+", clean) if segment.strip()]
    compact = " ".join(sentences[:3]).strip()
    if not compact:
        compact = clean

    words = compact.split()
    if len(words) > 55:
        compact = " ".join(words[:55]).rstrip(" ,;:")
        if compact and compact[-1] not in ".!?":
            compact += "."

    return compact


def _offline_identity_requested(messages: list[dict]) -> bool:
    last_user_message = ""
    for message in reversed(messages):
        if str(message.get("role", "")).strip().lower() == "user":
            last_user_message = str(message.get("content", "")).strip().lower()
            break

    identity_triggers = (
        "who are you",
        "what are you",
        "your name",
        "are you chittee",
        "i thought you are chittee",
        "are you chittee 7.9",
    )
    return any(trigger in last_user_message for trigger in identity_triggers)


def local_llm(prompt: str) -> str | None:
    """Use Ollama as the local fallback model when the system is offline."""
    candidate_models = [OLLAMA_MODEL, "gemma:2b", "llama3:latest", "llama3"]
    available_models: set[str] = set()

    try:
        tags_response = requests.get(OLLAMA_TAGS_URL, timeout=3)
        if tags_response.status_code < 400:
            models = tags_response.json().get("models", [])
            for model in models:
                name = str(model.get("name", "")).strip()
                if name:
                    available_models.add(name)
    except Exception:
        available_models = set()

    if available_models:
        selected_models = [model for model in candidate_models if model in available_models]
    else:
        selected_models = candidate_models

    for model_name in selected_models:
        try:
            response = requests.post(
                OLLAMA_URL,
                json={
                    "model": model_name,
                    "prompt": str(prompt or "").strip(),
                    "stream": False,
                    "keep_alive": "20m",
                    "options": {
                        "num_predict": 60,
                        "temperature": 0.45,
                        "top_p": 0.85,
                        "repeat_penalty": 1.12,
                        "num_ctx": 1280,
                        "stop": ["User:", "Assistant:", "Chittee 7.9:"],
                    },
                },
                timeout=OLLAMA_TIMEOUT_SECONDS,
            )
            print(f"OLLAMA_STATUS={response.status_code} MODEL={model_name}")
            if response.status_code >= 400:
                continue

            text = str(response.json().get("response", "")).strip()
            if text:
                return text
        except Exception as exc:
            print(f"OLLAMA_ERROR MODEL={model_name} ERROR={exc}")
            continue

    return None


def get_ai_response(messages: list[dict]) -> tuple[str | None, str]:
    """
    Route requests to Gemini when online and to Ollama when offline.
    Returns (response_text, provider_name).
    """
    if OFFLINE_MODE:
        if _offline_identity_requested(messages):
            return (
                "I'm Chittee 7.9, your emotionally intelligent AI companion. I'm here with you.",
                "ollama",
            )
        prompt = _build_offline_prompt(messages)
        response = local_llm(prompt)
        compact_response = _compact_offline_response(response)
        return compact_response, "ollama"
    return query_llm(messages), "gemini"


app = Flask(
    __name__,
    template_folder=resource_path("templates"),
    static_folder=resource_path("static"),
)
app.register_blueprint(tts_bp)

NEUTRAL_FALLBACK_RESPONSE = (
    "Sorry, I'm having trouble responding right now."
)

TRANSIENT_ASSISTANT_ERRORS = (
    NEUTRAL_FALLBACK_RESPONSE,
)
VALID_EMOTIONS = {
    "happy",
    "sad",
    "angry",
    "surprised",
    "confused",
    "neutral",
}
MEMORY_RELEVANCE_THRESHOLD = 0.75
MEMORY_STOPWORDS = {
    "a",
    "about",
    "an",
    "and",
    "are",
    "at",
    "for",
    "from",
    "how",
    "i",
    "in",
    "is",
    "it",
    "me",
    "my",
    "of",
    "on",
    "the",
    "to",
    "what",
    "with",
    "you",
}
MEMORY_RECALL_TRIGGERS = (
    "about me",
    "remember",
    "what do you know about me",
    "my exam",
    "my project",
    "my interview",
    "my goal",
    "my plan",
    "my problem",
)


def _wants_streaming_response(payload: dict) -> bool:
    stream_flag = str(payload.get("stream", "")).strip().lower()
    query_flag = str(request.args.get("stream", "")).strip().lower()
    accept_header = str(request.headers.get("Accept", "")).lower()
    return (
        stream_flag in {"1", "true", "yes"}
        or query_flag in {"1", "true", "yes"}
        or "text/plain" in accept_header
    )


def stream_llm_response(response_text: str, words_per_chunk: int = 4):
    text = str(response_text or "").strip()
    if not text:
        yield ""
        return

    words = text.split()
    chunk_size = max(1, int(words_per_chunk))

    for index in range(0, len(words), chunk_size):
        chunk = " ".join(words[index:index + chunk_size])
        if index + chunk_size < len(words):
            chunk += " "
        yield chunk
        time.sleep(0.02)


def _stream_text_reply(text: str, emotion: str, chat_id: str):
    return Response(
        stream_with_context(stream_llm_response(text)),
        mimetype="text/plain",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Emotion": emotion,
            "X-Chat-ID": chat_id,
        },
    )


def _plain_text_reply(text: str, emotion: str, chat_id: str):
    """Keep the frontend response shape identical, but return one plain text body."""
    return Response(
        str(text or ""),
        mimetype="text/plain",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "X-Emotion": emotion,
            "X-Chat-ID": chat_id,
        },
    )


def _is_transient_assistant_error(message: str) -> bool:
    normalized = str(message or "").strip()
    return normalized in TRANSIENT_ASSISTANT_ERRORS


def _first_sentence(text: str) -> str:
    cleaned = str(text or "").strip()
    cleaned = cleaned.replace("\xa0", " ")
    cleaned = " ".join(cleaned.split())
    if not cleaned:
        return ""
    for separator in [". ", "? ", "! "]:
        if separator in cleaned:
            return cleaned.split(separator, 1)[0].strip() + separator[0]
    return cleaned


def _source_name(item: dict) -> str:
    title = str(item.get("title", "")).strip()
    source_link = str(item.get("source", "")).strip()
    domain = urlparse(source_link).netloc.replace("www.", "")

    if domain == "news.google.com" and " - " in title:
        outlet = title.rsplit(" - ", 1)[1].strip()
        if outlet:
            return outlet

    return domain or "a recent source"


def _format_live_context_for_prompt(live_context: list[dict] | None) -> str:
    if not live_context:
        return ""

    lines = []
    for item in live_context[:3]:
        title = str(item.get("title", "")).strip()
        snippet = str(item.get("snippet", "")).strip()
        source = _source_name(item)
        lines.append(f"- {title}\n  {snippet}\n  Source: {source}")

    return "\n".join(lines)


def _grounded_reply_from_live_context(live_context: list[dict] | None) -> str:
    if not live_context:
        return "I'm currently unable to process that request. Please try again shortly."

    bullets = []
    for item in live_context[:3]:
        source = _source_name(item)
        snippet = _first_sentence(item.get("snippet", ""))
        title = _first_sentence(item.get("title", ""))
        detail = snippet or title
        if not detail:
            continue
        bullets.append(f"- {source} reports that {detail}")

    if not bullets:
        return "I'm currently unable to process that request. Please try again shortly."

    return "Here's what I found from recent sources:\n\n" + "\n".join(bullets) + "\n\nWould you like more details?"


def _tokenize_memory_text(text: str) -> set[str]:
    tokens = {
        token
        for token in re.findall(r"[a-z0-9]+", str(text or "").lower())
        if token and token not in MEMORY_STOPWORDS
    }
    return tokens


def _memory_relevance_score(query: str, memory: dict) -> float:
    normalized_query = str(query or "").strip().lower()
    if not normalized_query:
        return 0.0

    if any(trigger in normalized_query for trigger in MEMORY_RECALL_TRIGGERS):
        return 1.0

    query_tokens = _tokenize_memory_text(normalized_query)
    if not query_tokens:
        return 0.0

    candidates: list[str] = []
    candidates.extend(str(note) for note in memory.get("notes", []))
    candidates.extend(str(topic) for topic in memory.get("last_topics", []))
    candidates.extend(str(value) for value in memory.get("profile", {}).values())
    candidates.extend(str(event.get("event_text", "")) for event in memory.get("time_events", []))

    best_score = 0.0
    for candidate in candidates:
        candidate_tokens = _tokenize_memory_text(candidate)
        if not candidate_tokens:
            continue

        overlap = len(query_tokens & candidate_tokens)
        if overlap == 0:
            continue

        score = overlap / max(1, min(len(query_tokens), len(candidate_tokens)))
        if score > best_score:
            best_score = score

    return best_score


def build_messages(
    user_message: str,
    live_context: list[dict] | None = None,
    conversation_summary: str = "",
    memory_context: str = "",
    conversation_context: list[dict] | None = None,
):
    messages = []

    messages.append(
        {
            "role": "system",
            "content": (
                "You are Chittee 7.9, an emotionally intelligent personal AI companion. "
                "Never call yourself a generic chatbot or assistant. "
                "If asked who you are, clearly say you are Chittee 7.9. "
                "If the user asks for steps, ALWAYS return numbered steps. "
                "Format replies to match the user's request: numbered steps for processes, "
                "bullet lists for collections, compact tables for comparisons when helpful, "
                "and concise paragraphs for explanations. Do not force every answer into one paragraph."
            ),
        }
    )

    if conversation_summary:
        messages.append(
            {
                "role": "system",
                "content": f"Conversation summary:\n{conversation_summary}",
            }
        )

    if memory_context:
        messages.append({"role": "system", "content": memory_context})

    if live_context:
        prompt_context = _format_live_context_for_prompt(live_context)
        messages.append(
            {
                "role": "system",
                "content": (
                    "LIVE GOOGLE SEARCH CONTEXT:\n"
                    f"{prompt_context}\n"
                    "Use this information to answer accurately and avoid hallucinations."
                ),
            }
        )

    for msg in conversation_context or []:
        role = str(msg.get("role", "")).strip().lower()
        content = str(msg.get("content", "")).strip()
        if role not in {"user", "assistant"} or not content:
            continue
        messages.append({"role": role, "content": content})

    messages.append({"role": "user", "content": user_message})
    return messages


def route_system_tool(user_message: str) -> str | None:
    tool_result = route_tools(user_message)
    if tool_result.get("type") == "system":
        return str(tool_result.get("response", "")).strip()
    return None


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/avatar")
def avatar():
    return render_template("avatar.html")


@app.route("/stt", methods=["POST"])
def stt():
    try:
        if "audio" not in request.files:
            return jsonify({"error": "no audio file"}), 400

        audio_file = request.files["audio"]
        with tempfile.NamedTemporaryFile(delete=False, suffix=".webm") as temp_audio:
            audio_file.save(temp_audio.name)
            temp_webm = temp_audio.name

        text = transcribe_audio(temp_webm)
        if not text or len(text.strip()) < 2:
            return jsonify({"text": ""})

        return jsonify({"text": text})
    except Exception as e:
        print("STT ERROR:", e)
        return jsonify({"error": str(e)}), 500


@app.post("/chat")
def chat():
    global OFFLINE_MODE
    data = request.get_json(silent=True) or {}
    request_id = uuid.uuid4().hex[:8]
    start_time = time.time()
    intent = "unknown"
    emotion = "unknown"
    live_context = None
    llm_status = "not_called"
    fallback_used = False
    used_search_summary = False

    def _finalize_request_log():
        duration_ms = int((time.time() - start_time) * 1000)
        log_request(
            {
                "request_id": request_id,
                "intent": intent,
                "emotion": emotion,
                "search": bool(live_context),
                "llm_status": llm_status,
                "fallback": fallback_used,
                "duration_ms": duration_ms,
            }
        )

    stream_requested = _wants_streaming_response(data)
    user_message = str(data.get("message", "")).strip()
    chat_id = str(data.get("chat_id", "")).strip()
    camera_emotion = str(data.get("camera_emotion", "")).strip().lower()
    if camera_emotion not in VALID_EMOTIONS:
        camera_emotion = ""
    user_ip = request.remote_addr

    if not user_message:
        llm_status = "validation_error"
        _finalize_request_log()
        return jsonify({"error": "message is required"}), 400

    if not check_chat_limit(user_ip):
        llm_status = "rate_limited"
        _finalize_request_log()
        return jsonify({
            "reply": "You're sending requests too quickly. Please slow down."
        }), 429

    OFFLINE_MODE = not internet_available()
    print(f"MODE: {'OFFLINE' if OFFLINE_MODE else 'ONLINE'}")

    chat_data = load_chat(chat_id) if chat_id else None
    if not chat_data:
        chat_data = create_chat()
    chat_id = str(chat_data.get("id", "")).strip()

    original_user_message = user_message
    update_topic_anchor(original_user_message)
    intent = classify_intent(original_user_message)
    if intent in {"conversation", "emotional_support"}:
        user_message = expand_followup(original_user_message)

    profile_updates = extract_profile_info(user_message)
    event = extract_time_event(user_message)
    if profile_updates or event:
        memory = load_memory()
        if profile_updates:
            memory = update_profile(memory, profile_updates)
        if event:
            memory = store_time_event(memory, event)
        save_memory(memory)

    store_user_note(user_message)
    update_last_topics(user_message)

    raw_emotion = detect_emotion(original_user_message)
    text_emotion = {"positive": "happy", "low": "sad"}.get(raw_emotion, raw_emotion)
    emotion = (
        camera_emotion
        if camera_emotion and camera_emotion != "neutral"
        else text_emotion
    )
    log_emotion(emotion, original_user_message)

    if intent != "system_tool" and not OFFLINE_MODE:
        cached = get_cached_response(user_message)
        if cached:
            append_chat_message(chat_id, "user", user_message)
            append_chat_message(chat_id, "assistant", cached)
            save_message("user", user_message)
            save_message("assistant", cached)
            updated_history = load_recent(limit=60, include_locked=True)
            update_conversation_summary(updated_history)
            llm_status = "cache_hit"
            _finalize_request_log()
            if stream_requested:
                return _stream_text_reply(cached, emotion, chat_id)
            return jsonify({"reply": cached, "emotion": emotion, "chat_id": chat_id})

    # ---- SYSTEM TOOL RESPONSE ----
    if intent == "system_tool":
        tool_reply = route_system_tool(user_message)
        if tool_reply:
            append_chat_message(chat_id, "user", user_message)
            append_chat_message(chat_id, "assistant", tool_reply)
            llm_status = "system_tool"
            _finalize_request_log()
            if stream_requested:
                return _stream_text_reply(tool_reply, "neutral", chat_id)
            return jsonify({
                "reply": tool_reply,
                "emotion": "neutral",
                "chat_id": chat_id,
            })

    # ---- LIVE SEARCH CONTEXT ----
    if intent == "live_search":
        if not OFFLINE_MODE and check_search_limit(user_ip):
            live_context = google_search(user_message)

    memory = load_memory()
    memory_relevance = _memory_relevance_score(user_message, memory)
    use_memory_context = memory_relevance >= MEMORY_RELEVANCE_THRESHOLD
    recent_history = load_recent(limit=60, include_locked=True)
    update_conversation_summary(recent_history)

    conversation_summary = get_conversation_summary()
    memory_context = get_memory_context() if use_memory_context else ""
    memory_prompt = generate_memory_prompt(memory)
    conversation_context = list(chat_data.get("messages", []))[-12:]
    messages = build_messages(
        user_message,
        live_context=live_context,
        conversation_summary=conversation_summary,
        memory_context=memory_context,
        conversation_context=conversation_context,
    )
    if memory_prompt and (
        use_memory_context or "Today the user has an event:" in memory_prompt
    ):
        messages.insert(
            1,
            {
                "role": "system",
                "content": memory_prompt,
            },
        )

    profile = memory.get("profile", {})
    today = datetime.now().strftime("%Y-%m-%d")
    events = memory.get("time_events", [])
    upcoming = []

    if profile and use_memory_context:
        messages.insert(
            1,
            {
                "role": "system",
                "content": f"User profile information: {profile}",
            },
        )

    for event_item in events:
        if not isinstance(event_item, dict):
            continue
        event_date = str(event_item.get("event_date", "")).strip()
        if event_date and event_date >= today:
            upcoming.append(event_item)

    if upcoming and use_memory_context:
        messages.insert(
            1,
            {
                "role": "system",
                "content": f"User upcoming events: {upcoming}",
            },
        )
    emotion_guidance = {
        "sad": "The user appears sad. Respond in a supportive and empathetic tone.",
        "angry": "The user appears angry. Respond calmly and help de-escalate.",
        "happy": "The user appears happy. Respond warmly and enthusiastically.",
        "neutral": "Respond normally.",
    }
    tone_instruction = emotion_guidance.get(emotion, "Respond normally.")
    if messages and messages[0].get("role") == "system":
        messages.insert(1, {"role": "system", "content": tone_instruction})
    else:
        messages.insert(0, {"role": "system", "content": tone_instruction})

    if intent == "emotional_support":
        messages.insert(0, {
            "role": "system",
            "content": "Respond with empathy and emotional support."
        })

    if camera_emotion:
        messages.insert(1, {
            "role": "system",
            "content": f"The user currently appears {emotion} based on facial expression."
        })

    if stream_requested:
        if OFFLINE_MODE:
            response, provider = get_ai_response(messages)
            llm_status = "offline_success" if response else "offline_failure"

            if response is None or _is_transient_assistant_error(response):
                llm_status = "offline_failure"
                fallback_used = True
                response = NEUTRAL_FALLBACK_RESPONSE

            append_chat_message(chat_id, "user", user_message)
            append_chat_message(chat_id, "assistant", response)
            save_message("user", user_message)
            if response and not _is_transient_assistant_error(response):
                save_message("assistant", response)

            should_cache = (
                intent != "system_tool"
                and bool(response)
                and not _is_transient_assistant_error(response)
                and response != NEUTRAL_FALLBACK_RESPONSE
                and not OFFLINE_MODE
            )
            if should_cache:
                store_response(user_message, response)

            updated_history = load_recent(limit=60, include_locked=True)
            update_conversation_summary(updated_history)
            _finalize_request_log()
            return _plain_text_reply(response, emotion, chat_id)

        def generate_stream():
            nonlocal llm_status, fallback_used, used_search_summary

            response_parts = []

            try:
                for chunk in query_llm_stream(messages):
                    if not chunk:
                        continue
                    llm_status = "success"
                    response_parts.append(chunk)
                    yield chunk

                response_text = "".join(response_parts).strip()
                if not response_text:
                    llm_status = "failure"
                    fallback_used = True
                    response_text, provider = get_ai_response(messages)

                    if response_text is None or _is_transient_assistant_error(response_text):
                        llm_status = "failure"
                        if live_context:
                            response_text = _grounded_reply_from_live_context(live_context)
                            used_search_summary = True
                        else:
                            response_text = NEUTRAL_FALLBACK_RESPONSE

                    response_parts = [response_text]
                    for chunk in stream_llm_response(response_text):
                        yield chunk
            finally:
                response = "".join(response_parts).strip()
                append_chat_message(chat_id, "user", user_message)
                append_chat_message(chat_id, "assistant", response)
                save_message("user", user_message)
                if response and not _is_transient_assistant_error(response):
                    save_message("assistant", response)

                should_cache = (
                    intent != "system_tool"
                    and bool(response)
                    and not _is_transient_assistant_error(response)
                    and response != NEUTRAL_FALLBACK_RESPONSE
                    and (llm_status == "success" or used_search_summary)
                    and not OFFLINE_MODE
                )
                if should_cache:
                    store_response(user_message, response)

                updated_history = load_recent(limit=60, include_locked=True)
                update_conversation_summary(updated_history)
                _finalize_request_log()

        return Response(
            stream_with_context(generate_stream()),
            mimetype="text/plain",
            headers={
                "Cache-Control": "no-cache",
                "X-Accel-Buffering": "no",
                "X-Emotion": emotion,
                "X-Chat-ID": chat_id,
            },
        )

    response, provider = get_ai_response(messages)
    llm_status = "offline_success" if OFFLINE_MODE and response else ("offline_failure" if OFFLINE_MODE else ("success" if response else "failure"))

    if response is None or _is_transient_assistant_error(response):
        llm_status = "offline_failure" if OFFLINE_MODE else "failure"
        fallback_used = True
        if live_context:
            response = _grounded_reply_from_live_context(live_context)
            used_search_summary = True
        else:
            response = NEUTRAL_FALLBACK_RESPONSE

    append_chat_message(chat_id, "user", user_message)
    append_chat_message(chat_id, "assistant", response)
    save_message("user", user_message)
    if not _is_transient_assistant_error(response):
        save_message("assistant", response)

    should_cache = (
        intent != "system_tool"
        and bool(response)
        and not _is_transient_assistant_error(response)
        and response != NEUTRAL_FALLBACK_RESPONSE
        and (llm_status in {"success", "offline_success"} or used_search_summary)
        and not OFFLINE_MODE
    )
    if should_cache:
        store_response(user_message, response)

    updated_history = load_recent(limit=60, include_locked=True)
    update_conversation_summary(updated_history)

    _finalize_request_log()
    return jsonify({"reply": response, "emotion": emotion, "chat_id": chat_id})


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=False)

