from llm.base_prompt import base_system_prompt

def build_grounded_prompt(user_question: str, profile: dict):
    facts = "\n".join([f"- {k}: {v}" for k, v in profile.items()]) or "- (no confirmed facts yet)"

    system = (
        base_system_prompt(profile)
        + "\nUse ONLY the confirmed facts below to answer questions about the user.\n"
        + "Do NOT invent facts.\n\n"
        + "Confirmed facts about the user:\n"
        + facts
    )

    return [
        {"role": "system", "content": system},
        {"role": "user", "content": user_question},
    ]
