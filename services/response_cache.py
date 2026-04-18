import hashlib
import time


cache_store = {}
CACHE_TTL_SECONDS = 300


def _cache_key(message: str) -> str:
    return str(message or "").strip().lower()


def _cache_tag(key: str) -> str:
    return hashlib.md5(key.encode("utf-8")).hexdigest()[:8]


def get_cached_response(message):
    key = _cache_key(message)
    if not key:
        return None

    entry = cache_store.get(key)
    if not entry:
        return None

    age = time.time() - float(entry.get("timestamp", 0))
    if age < CACHE_TTL_SECONDS:
        print(f"CACHE_HIT=True KEY={_cache_tag(key)} AGE_SEC={int(age)}")
        return str(entry.get("reply", ""))

    del cache_store[key]
    print(f"CACHE_EXPIRED=True KEY={_cache_tag(key)}")
    return None


def store_response(message, reply):
    key = _cache_key(message)
    text = str(reply or "").strip()
    if not key or not text:
        return

    cache_store[key] = {
        "reply": text,
        "timestamp": time.time(),
    }
    print(f"CACHE_STORE=True KEY={_cache_tag(key)}")
