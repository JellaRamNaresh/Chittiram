import json
import os
import re

PROFILE_FILE = "profile.json"

def load_profile():
    if not os.path.exists(PROFILE_FILE):
        return {}
    with open(PROFILE_FILE, "r", encoding="utf-8") as f:
        return json.load(f)

def save_profile(profile: dict):
    with open(PROFILE_FILE, "w", encoding="utf-8") as f:
        json.dump(profile, f, indent=2)

def extract_profile_fact(user_input: str):
    text = user_input.strip().lower()

    # Normalize spaces
    text = re.sub(r"\s+", " ", text)

    # Patterns for name
    patterns = [
        r"^i am ([a-zA-Z]+)$",
        r"^iam ([a-zA-Z]+)$",
        r"^my name is ([a-zA-Z]+)$",
        r"^my name's ([a-zA-Z]+)$"
    ]

    for pattern in patterns:
        match = re.match(pattern, text)
        if match:
            name = match.group(1).capitalize()
            return "name", name

    return None, None
