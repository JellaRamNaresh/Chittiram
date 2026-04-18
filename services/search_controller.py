import re
from datetime import datetime

TIME_SENSITIVE_KEYWORDS = {
    "latest",
    "current",
    "today",
    "now",
    "news",
    "update",
    "this year",
    "stock",
    "price",
    "weather",
}


def should_trigger_live_search(query: str) -> bool:
    query_lower = query.lower().strip()
    words = set(re.findall(r"\b\w+\b", query_lower))

    # Strict keyword match only
    for keyword in TIME_SENSITIVE_KEYWORDS:
        if " " in keyword:
            if keyword in query_lower:
                return True
        elif keyword in words:
            return True

    # Explicit current year mention
    current_year = str(datetime.now().year)
    if current_year in query_lower:
        return True

    return False
