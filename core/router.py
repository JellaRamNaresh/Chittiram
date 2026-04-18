import re

def normalize(text):
    return re.sub(r"[^\w\s]", "", text.lower()).strip()

def route_command(user_input, state):
    text = normalize(user_input)

    if text in ["exit", "quit", "bye"]:
        state.active = False
        return True, "Goodbye. Take care."

    if text == "lock memory":
        state.lock_memory()
        return True, "Memory locked."

    if text == "unlock memory":
        state.unlock_memory()
        return True, "Memory unlocked."

    if text == "help":
        return True, "Commands: help, lock memory, unlock memory, exit"

    if text in [
        "who am i",
        "who iam",
        "what is my name",
        "whats my name",
        "tell me about me",
        "about me",
        "me"
    ]:
        return "IDENTITY_QUERY", None

    return False, None