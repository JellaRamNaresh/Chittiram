import json
import re
from pathlib import Path


CHATS_DIR = Path("data/chats")
CHAT_PREFIX = "chat_"


def _ensure_chat_dir() -> None:
    CHATS_DIR.mkdir(parents=True, exist_ok=True)


def _chat_path(chat_id: str):
    safe_id = str(chat_id or "").strip()
    if not re.fullmatch(r"chat_[A-Za-z0-9_-]+", safe_id):
        return None
    return CHATS_DIR / f"{safe_id}.json"


def _normalize_chat(chat: dict) -> dict:
    if not isinstance(chat, dict):
        return {"id": "", "title": "New Chat", "messages": []}

    chat_id = str(chat.get("id", "")).strip()
    title = str(chat.get("title", "New Chat")).strip() or "New Chat"
    messages = chat.get("messages", [])

    normalized_messages = []
    if isinstance(messages, list):
        for item in messages:
            if not isinstance(item, dict):
                continue
            role = str(item.get("role", "")).strip().lower()
            content = str(item.get("content", "")).strip()
            if role in {"user", "assistant"} and content:
                normalized_messages.append({"role": role, "content": content})

    return {
        "id": chat_id,
        "title": title,
        "messages": normalized_messages,
    }


def _write_chat(chat: dict) -> None:
    _ensure_chat_dir()
    normalized = _normalize_chat(chat)
    chat_id = normalized.get("id", "")
    if not chat_id:
        return

    path = _chat_path(chat_id)
    if not path:
        return

    with path.open("w", encoding="utf-8") as f:
        json.dump(normalized, f, ensure_ascii=False, indent=2)


def _next_chat_number() -> int:
    _ensure_chat_dir()
    max_num = 0
    for path in CHATS_DIR.glob("chat_*.json"):
        stem = path.stem
        match = re.fullmatch(r"chat_(\d+)", stem)
        if match:
            max_num = max(max_num, int(match.group(1)))
    return max_num + 1


def create_chat():
    chat_id = f"{CHAT_PREFIX}{_next_chat_number()}"
    chat = {
        "id": chat_id,
        "title": "New Chat",
        "messages": [],
    }
    _write_chat(chat)
    return chat


def list_chats():
    _ensure_chat_dir()
    chats = []
    for path in sorted(CHATS_DIR.glob("chat_*.json")):
        try:
            with path.open("r", encoding="utf-8") as f:
                chat = _normalize_chat(json.load(f))
        except (OSError, ValueError):
            continue

        if chat.get("id"):
            chats.append(
                {
                    "id": chat["id"],
                    "title": chat.get("title", "New Chat"),
                }
            )
    return chats


def load_chat(chat_id):
    path = _chat_path(chat_id)
    if not path or not path.exists():
        return None

    try:
        with path.open("r", encoding="utf-8") as f:
            chat = _normalize_chat(json.load(f))
    except (OSError, ValueError):
        return None

    if not chat.get("id"):
        return None
    return chat


def append_message(chat_id, role, content):
    role_text = str(role or "").strip().lower()
    content_text = str(content or "").strip()
    if role_text not in {"user", "assistant"} or not content_text:
        return

    chat = load_chat(chat_id)
    if not chat:
        return

    chat["messages"].append(
        {
            "role": role_text,
            "content": content_text,
        }
    )
    _write_chat(chat)
