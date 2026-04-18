import json
import os
from datetime import datetime
from config import MEMORY_FILE
MEMORY_FILE = "memory.json"

def _load():
    if not os.path.exists(MEMORY_FILE):
        return []

    try:
        with open(MEMORY_FILE, "r", encoding="utf-8") as f:
            content = f.read().strip()
            if not content:
                return []
            return json.loads(content)
    except Exception:
        return []

def _save(data):
    with open(MEMORY_FILE, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)

def save_message(sender, message, locked=False):
    data = _load()
    data.append({
        "timestamp": datetime.now().isoformat(),
        "sender": sender,
        "message": message,
        "locked": locked
    })
    _save(data)

def load_recent(limit=5, include_locked=False):
    data = _load()
    if not include_locked:
        data = [m for m in data if not m.get("locked")]
    return data[-limit:]
