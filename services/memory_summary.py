import re

from services.memory_store import load_memory, save_memory


SUMMARY_TRIGGER_MESSAGES = 12
SUMMARY_SOURCE_MESSAGES = 8


def _message_role(item: dict) -> str:
    role = str(item.get("role", "")).strip().lower()
    if role in {"user", "assistant"}:
        return role

    sender = str(item.get("sender", "")).strip().lower()
    if sender in {"user", "assistant"}:
        return sender
    return ""


def _message_text(item: dict) -> str:
    content = str(item.get("content", "")).strip()
    if content:
        return content
    return str(item.get("message", "")).strip()


def _compact_text(text: str, max_words: int = 14) -> str:
    cleaned = " ".join(str(text or "").split())
    if not cleaned:
        return ""

    # Keep only a lightweight phrase-like snippet.
    cleaned = re.sub(r"[^\w\s.,!?'-]", "", cleaned)
    words = cleaned.split()
    if len(words) <= max_words:
        return cleaned
    return " ".join(words[:max_words]).strip() + "..."


def _build_summary(source_messages: list[dict]) -> str:
    user_bits = []
    assistant_bits = []

    for item in source_messages:
        role = _message_role(item)
        text = _compact_text(_message_text(item))
        if not text:
            continue

        if role == "user" and len(user_bits) < 2:
            user_bits.append(text)
        elif role == "assistant" and len(assistant_bits) < 2:
            assistant_bits.append(text)

    if not user_bits and not assistant_bits:
        return ""

    summary_parts = []
    if user_bits:
        summary_parts.append(
            "Earlier, the user discussed " + "; ".join(user_bits) + "."
        )
    if assistant_bits:
        summary_parts.append(
            "Chittee replied with guidance around " + "; ".join(assistant_bits) + "."
        )
    summary_parts.append(
        "Use this as background context and continue the conversation naturally."
    )

    return " ".join(summary_parts).strip()


def update_conversation_summary(conversation_history):
    history = conversation_history if isinstance(conversation_history, list) else []
    if len(history) <= SUMMARY_TRIGGER_MESSAGES:
        return

    source_messages = history[:SUMMARY_SOURCE_MESSAGES]
    summary = _build_summary(source_messages)
    if not summary:
        return

    memory = load_memory()
    memory["conversation_summary"] = summary
    save_memory(memory)
