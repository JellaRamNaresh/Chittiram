import re

from services.memory_store import load_memory, save_memory


AMBIGUOUS_REFERENCES = ("it", "that", "they", "this", "those")
ANCHOR_BLOCK_KEYWORDS = (
    "time",
    "date",
    "day",
    "year",
    "weather",
    "price",
    "news",
)
TOPIC_STOPWORDS = {
    "a",
    "an",
    "about",
    "are",
    "do",
    "for",
    "how",
    "i",
    "is",
    "it",
    "me",
    "my",
    "of",
    "on",
    "tell",
    "the",
    "this",
    "that",
    "they",
    "those",
    "to",
    "we",
    "what",
    "when",
    "where",
    "who",
    "why",
    "you",
}
GENERIC_TOPIC_WORDS = {
    "founded",
    "found",
    "created",
    "started",
    "history",
    "details",
    "information",
    "info",
    "about",
    "tell",
    "explain",
}


def _clean_text(message: str) -> str:
    return " ".join(str(message or "").strip().split())


def _load_anchor() -> str:
    memory = load_memory()
    return str(memory.get("topic_anchor", "")).strip()


def _save_anchor(anchor: str) -> None:
    memory = load_memory()
    memory["topic_anchor"] = str(anchor or "").strip()
    save_memory(memory)


def _extract_after_pattern(text: str, pattern: str) -> str:
    match = re.search(pattern, text, flags=re.IGNORECASE)
    if not match:
        return ""
    candidate = match.group(1).strip(" .,!?:;")
    candidate = re.sub(r"\s+", " ", candidate)
    return candidate


def _normalize_topic(candidate: str) -> str:
    topic = _clean_text(candidate).strip(" .,!?:;")
    if not topic:
        return ""

    # Drop long trailing clauses to keep the anchor lightweight.
    topic = re.split(r"\b(?:because|and|but|with|for)\b", topic, maxsplit=1, flags=re.IGNORECASE)[0].strip()
    words = [w for w in topic.split() if w.lower() not in TOPIC_STOPWORDS]
    if not words:
        return ""
    if words[0].lower() in AMBIGUOUS_REFERENCES:
        return ""
    if len(words) <= 2 and all(word.lower() in GENERIC_TOPIC_WORDS for word in words):
        return ""

    # Keep at most first 4 words for a stable anchor.
    return " ".join(words[:4]).strip()


def detect_topic(message):
    text = _clean_text(message)
    if not text:
        return ""

    # Common "about X" style prompts.
    candidates = [
        _extract_after_pattern(text, r"\b(?:tell me|explain|details|info|information)\s+about\s+(.+)$"),
        _extract_after_pattern(text, r"\b(?:about|regarding|on)\s+(.+)$"),
        _extract_after_pattern(text, r"\b(?:who is|what is|where is|when was|when is)\s+(.+)$"),
        _extract_after_pattern(text, r"^(?:tell me|explain|describe)\s+(.+)$"),
    ]

    for candidate in candidates:
        topic = _normalize_topic(candidate)
        if topic and topic.lower() not in AMBIGUOUS_REFERENCES:
            return topic

    return ""


def update_topic_anchor(message):
    topic = detect_topic(message)
    if topic:
        _save_anchor(topic)
    return topic


def expand_followup(message):
    text = _clean_text(message)
    if not text:
        return text

    lower = text.lower()
    if any(keyword in lower for keyword in ANCHOR_BLOCK_KEYWORDS):
        return text

    # If the current message already has a clear topic, keep it unchanged.
    if detect_topic(text):
        return text

    if not any(re.search(rf"\b{re.escape(word)}\b", lower) for word in AMBIGUOUS_REFERENCES):
        return text

    anchor = _load_anchor()
    if not anchor:
        return text

    expanded = re.sub(r"\bit\b", anchor, text, flags=re.IGNORECASE)
    expanded = re.sub(r"\bthat\b", anchor, expanded, flags=re.IGNORECASE)
    expanded = re.sub(r"\bthis\b", anchor, expanded, flags=re.IGNORECASE)
    expanded = re.sub(r"\bthose\b", anchor, expanded, flags=re.IGNORECASE)
    expanded = re.sub(r"\bthey\b", anchor, expanded, flags=re.IGNORECASE)
    expanded = re.sub(r"\s+", " ", expanded).strip()
    return expanded
