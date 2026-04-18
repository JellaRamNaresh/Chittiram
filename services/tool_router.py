from services.system_tools import (
    get_current_time,
    get_current_date,
    get_current_day,
    get_current_year,
)
from services.search_controller import should_trigger_live_search
from services.google_search import google_search


TIME_KEYWORDS = ("time", "current time", "time now", "what time")
DATE_KEYWORDS = ("date", "today's date", "today date", "current date")
DAY_KEYWORDS = ("day today", "what day", "current day")
YEAR_KEYWORDS = ("year", "current year")


def _contains_any(text: str, keywords: tuple[str, ...]) -> bool:
    return any(keyword in text for keyword in keywords)


def route_tools(user_message: str):
    msg = user_message.lower()

    # ---- SYSTEM TOOLS ----
    if _contains_any(msg, TIME_KEYWORDS):
        return {"type": "system", "response": get_current_time()}

    if _contains_any(msg, DATE_KEYWORDS):
        return {"type": "system", "response": get_current_date()}

    if _contains_any(msg, DAY_KEYWORDS):
        return {"type": "system", "response": get_current_day()}

    if _contains_any(msg, YEAR_KEYWORDS):
        return {"type": "system", "response": get_current_year()}

    # ---- LIVE SEARCH ----
    if should_trigger_live_search(user_message):
        live_context = google_search(user_message)
        return {"type": "search", "context": live_context}

    # ---- DEFAULT ----
    return {"type": "llm"}
