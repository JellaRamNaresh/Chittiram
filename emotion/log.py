import csv
import os
from datetime import datetime

EMOTION_LOG = "emotion_log.csv"

def log_emotion(emotion, text):
    file_exists = os.path.exists(EMOTION_LOG)

    with open(EMOTION_LOG, "a", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        if not file_exists:
            writer.writerow(["timestamp", "emotion", "text"])
        writer.writerow([datetime.now().isoformat(), emotion, text])
