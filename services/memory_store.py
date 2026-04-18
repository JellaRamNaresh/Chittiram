import json
import re
from pathlib import Path


MEMORY_FILE = Path("data/user_memory.json")

IMPORTANT_NOTE_PHRASES = (
    "my exam",
    "my project",
    "my interview",
    "my goal",
    "my plan",
    "my problem",
)

STOPWORDS = {
    "a",
    "an",
    "and",
    "are",
    "at",
    "for",
    "from",
    "i",
    "in",
    "is",
    "it",
    "my",
    "of",
    "on",
    "the",
    "to",
    "with",
}


def _default_memory() -> dict:
    return {
        "profile": {},
        "notes": [],
        "last_topics": [],
        "conversation_summary": "",
        "topic_anchor": "",
        "time_events": [],
    }


def _ensure_parent_dir() -> None:
    MEMORY_FILE.parent.mkdir(parents=True, exist_ok=True)


def _normalize_memory(memory: dict) -> dict:
    if not isinstance(memory, dict):
        return _default_memory()

    normalized = _default_memory()
    profile = memory.get("profile")
    notes = memory.get("notes")
    last_topics = memory.get("last_topics")
    conversation_summary = memory.get("conversation_summary")
    topic_anchor = memory.get("topic_anchor")
    time_events = memory.get("time_events")

    if isinstance(profile, dict):
        normalized["profile"] = profile
    if isinstance(notes, list):
        normalized["notes"] = [str(item).strip() for item in notes if str(item).strip()]
    if isinstance(last_topics, list):
        normalized["last_topics"] = [
            str(item).strip() for item in last_topics if str(item).strip()
        ]
    if isinstance(conversation_summary, str):
        normalized["conversation_summary"] = conversation_summary.strip()
    if isinstance(topic_anchor, str):
        normalized["topic_anchor"] = topic_anchor.strip()
    if isinstance(time_events, list):
        clean_events = []
        for item in time_events:
            if not isinstance(item, dict):
                continue
            event_text = str(item.get("event_text", "")).strip()
            event_date = str(item.get("event_date", "")).strip()
            if event_text and event_date:
                clean_events.append(
                    {
                        "event_text": event_text,
                        "event_date": event_date,
                    }
                )
        normalized["time_events"] = clean_events

    return normalized


def load_memory():
    _ensure_parent_dir()

    if not MEMORY_FILE.exists():
        memory = _default_memory()
        save_memory(memory)
        return memory

    try:
        with MEMORY_FILE.open("r", encoding="utf-8") as f:
            memory = json.load(f)
    except (OSError, ValueError):
        memory = _default_memory()
        save_memory(memory)
        return memory

    memory = _normalize_memory(memory)
    memory.setdefault("profile", {})
    save_memory(memory)
    return memory


def save_memory(memory: dict):
    _ensure_parent_dir()
    normalized = _normalize_memory(memory)
    with MEMORY_FILE.open("w", encoding="utf-8") as f:
        json.dump(normalized, f, indent=2, ensure_ascii=False)


def store_user_note(message: str):
    text = str(message or "").strip()
    if not text:
        return

    lower = text.lower()
    if not any(phrase in lower for phrase in IMPORTANT_NOTE_PHRASES):
        return

    memory = load_memory()
    notes = memory["notes"]
    notes.append(text)
    memory["notes"] = notes[-20:]
    save_memory(memory)


def _extract_topic(message: str) -> str:
    msg = str(message or "").strip()
    if not msg:
        return ""

    lowered = msg.lower()
    topic_map = (
        ("ai project", "AI project"),
        ("job interview", "job interview"),
        ("interview", "interview"),
        ("exam", "exam"),
        ("goal", "goal"),
        ("plan", "plan"),
        ("problem", "problem"),
        ("stress", "stress"),
        ("ai development", "AI development"),
        ("development", "development"),
        ("weather", "weather"),
        ("news", "news"),
    )

    for needle, topic in topic_map:
        if needle in lowered:
            return topic

    words = re.findall(r"[a-zA-Z0-9]+", lowered)
    keywords = [word for word in words if word not in STOPWORDS]
    if not keywords:
        return ""
    return " ".join(keywords[:3])


def update_last_topics(message: str):
    topic = _extract_topic(message)
    if not topic:
        return

    memory = load_memory()
    topics = memory["last_topics"]

    deduped = [t for t in topics if t.lower() != topic.lower()]
    deduped.append(topic)
    memory["last_topics"] = deduped[-5:]
    save_memory(memory)


def get_memory_context() -> str:
    memory = load_memory()
    notes = memory.get("notes", [])
    topics = memory.get("last_topics", [])

    note_lines = "\n".join(f"- {note}" for note in notes[-20:]) or "- none"
    topic_lines = "\n".join(f"- {topic}" for topic in topics[-5:]) or "- none"

    return f"User notes:\n{note_lines}\n\nRecent topics:\n{topic_lines}"


def get_conversation_summary() -> str:
    memory = load_memory()
    return str(memory.get("conversation_summary", "")).strip()


def store_time_event(memory, event):
    if "time_events" not in memory:
        memory["time_events"] = []

    memory["time_events"].append(event)

    return memory


def update_profile(memory, updates):
    if "profile" not in memory:
        memory["profile"] = {}

    for key, value in updates.items():
        memory["profile"][key] = value

    return memory
