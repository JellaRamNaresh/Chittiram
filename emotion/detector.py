EMOTION_KEYWORDS = {
    "sad": [
        "sad",
        "depressed",
        "unhappy",
        "down",
        "lonely",
    ],
    "happy": [
        "happy",
        "excited",
        "great",
        "awesome",
        "glad",
    ],
    "angry": [
        "angry",
        "mad",
        "furious",
        "annoyed",
    ],
    "stress": [
        "stress",
        "stressed",
        "anxious",
        "overwhelmed",
        "pressure",
    ],
}


def detect_emotion(text):
    lowered = str(text or "").lower()

    if any(word in lowered for word in EMOTION_KEYWORDS["stress"]):
        return "sad"

    if any(word in lowered for word in EMOTION_KEYWORDS["sad"]):
        return "sad"

    if any(word in lowered for word in EMOTION_KEYWORDS["happy"]):
        return "happy"

    if any(word in lowered for word in EMOTION_KEYWORDS["angry"]):
        return "angry"

    return "neutral"
