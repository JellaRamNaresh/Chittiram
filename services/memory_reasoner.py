from datetime import datetime


def generate_memory_prompt(memory):
    today = datetime.now().strftime("%Y-%m-%d")

    prompts = []

    # upcoming events
    events = memory.get("time_events", []) if isinstance(memory, dict) else []

    for event in events:
        if not isinstance(event, dict):
            continue

        if event.get("event_date") == today:
            prompts.append(
                f"Today the user has an event: {event.get('event_text', '')}. Ask how it is going."
            )

    # profile reasoning
    profile = memory.get("profile", {}) if isinstance(memory, dict) else {}

    if "goal" in profile:
        prompts.append(
            f"The user's goal is {profile['goal']}. Occasionally ask about progress."
        )

    if "education" in profile:
        prompts.append(
            f"The user studies {profile['education']}. Conversations can reference this."
        )

    if not prompts:
        return None

    return " ".join(prompts)
