import re


def contains_word(text: str, word: str) -> bool:
    return re.search(rf"\b{re.escape(word)}\b", text) is not None


def _contains_any_word(text: str, keywords: list[str]) -> bool:
    return any(contains_word(text, keyword) for keyword in keywords)


def classify_intent(message: str) -> str:
    msg = str(message or "").lower().strip()

    system_keywords = [
        "time",
        "date",
        "day",
        "year",
    ]

    search_keywords = [
        "latest",
        "today",
        "current",
        "news",
        "weather",
        "price",
        "stock",
        "update",
    ]

    emotion_keywords = [
        "stress",
        "sad",
        "lonely",
        "depressed",
        "anxious",
        "worried",
    ]

    if _contains_any_word(msg, system_keywords):
        return "system_tool"

    if _contains_any_word(msg, emotion_keywords):
        return "emotional_support"

    if _contains_any_word(msg, search_keywords):
        return "live_search"

    return "conversation"
