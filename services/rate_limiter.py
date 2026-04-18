import time
from collections import defaultdict

CHAT_LIMIT = 30          # max chat requests per minute
SEARCH_LIMIT = 8         # max search-triggered requests per minute
WINDOW_SECONDS = 60

chat_tracker = defaultdict(list)
search_tracker = defaultdict(list)


def _clean_old_requests(timestamps):
    current = time.time()
    return [t for t in timestamps if current - t < WINDOW_SECONDS]


def check_chat_limit(ip: str) -> bool:
    timestamps = chat_tracker[ip]
    timestamps = _clean_old_requests(timestamps)
    chat_tracker[ip] = timestamps

    if len(timestamps) >= CHAT_LIMIT:
        return False

    chat_tracker[ip].append(time.time())
    return True


def check_search_limit(ip: str) -> bool:
    timestamps = search_tracker[ip]
    timestamps = _clean_old_requests(timestamps)
    search_tracker[ip] = timestamps

    if len(timestamps) >= SEARCH_LIMIT:
        return False

    search_tracker[ip].append(time.time())
    return True
