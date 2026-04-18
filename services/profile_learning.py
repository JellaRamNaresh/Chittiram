import re


PROFILE_PATTERNS = {
    "name": [
        r"my name is (.+)",
        r"i am (.+)",
    ],
    "education": [
        r"i study (.+)",
        r"i am studying (.+)",
        r"i am a (.+) student",
    ],
    "goal": [
        r"i want to (.+)",
        r"my goal is (.+)",
        r"i plan to (.+)",
    ],
    "interest": [
        r"i like (.+)",
        r"i love (.+)",
    ],
}


def extract_profile_info(message):
    message = str(message or "").lower()

    profile_updates = {}

    for field, patterns in PROFILE_PATTERNS.items():
        for pattern in patterns:
            match = re.search(pattern, message)
            if match:
                value = match.group(1).strip()
                profile_updates[field] = value

    return profile_updates
