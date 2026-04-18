import re


conversation_history = []
MAX_CONTEXT_MESSAGES = 8

RESET_PHRASES = (
    "new topic",
    "change topic",
    "switch topic",
    "forget that",
    "leave that",
    "another topic",
)

FOLLOW_UP_HINTS = (
    "it",
    "that",
    "they",
    "them",
    "this",
    "those",
    "these",
    "he",
    "she",
    "him",
    "her",
)

STOPWORDS = {
    "a",
    "an",
    "about",
    "am",
    "and",
    "are",
    "can",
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
    "or",
    "please",
    "tell",
    "the",
    "to",
    "was",
    "what",
    "when",
    "who",
    "why",
    "you",
}


def add_message(role: str, content: str):
    role_text = str(role or "").strip().lower()
    content_text = str(content or "").strip()

    if role_text not in {"user", "assistant"}:
        return
    if not content_text:
        return

    conversation_history.append(
        {
            "role": role_text,
            "content": content_text,
        }
    )

    if len(conversation_history) > MAX_CONTEXT_MESSAGES:
        del conversation_history[:-MAX_CONTEXT_MESSAGES]


def get_context():
    return list(conversation_history)


def clear_context():
    conversation_history.clear()


def _message_tokens(text: str) -> set[str]:
    words = re.findall(r"[a-zA-Z0-9]+", str(text or "").lower())
    return {w for w in words if w and w not in STOPWORDS}


def _is_follow_up(message: str) -> bool:
    msg = str(message or "").lower()
    return any(re.search(rf"\b{re.escape(hint)}\b", msg) for hint in FOLLOW_UP_HINTS)


def _history_topic_tokens() -> set[str]:
    tokens = set()
    for item in conversation_history:
        if item.get("role") != "user":
            continue
        tokens.update(_message_tokens(item.get("content", "")))
    return tokens


def update_context(message: str):
    msg = str(message or "").strip().lower()
    if not msg:
        return

    if any(phrase in msg for phrase in RESET_PHRASES):
        clear_context()
        return

    if not conversation_history:
        return

    if _is_follow_up(msg):
        return

    current_tokens = _message_tokens(msg)
    history_tokens = _history_topic_tokens()

    # If the new user query has no topical overlap with prior user turns,
    # treat it as a topic switch and reset short-term context.
    if current_tokens and history_tokens and not (current_tokens & history_tokens):
        clear_context()
