from datetime import datetime, timedelta


def extract_time_event(message):
    message = str(message or "").lower()

    patterns = [
        ("day after tomorrow", 2),
        ("tomorrow", 1),
        ("next week", 7),
    ]

    for word, days in patterns:
        if word in message:
            date = datetime.now() + timedelta(days=days)
            return {
                "event_text": message,
                "event_date": date.strftime("%Y-%m-%d"),
            }

    return None
