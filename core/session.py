from core.state import SessionState
from core.router import route_command
from llm.connector import query_llm
from llm.grounded import build_grounded_prompt
from llm.base_prompt import base_system_prompt
from memory.store import save_message, load_recent
from memory.profile import load_profile, save_profile, extract_profile_fact
from emotion.detector import detect_emotion
from emotion.log import log_emotion
from tools.web_search import search_web

def start_session():
    state = SessionState()
    profile = load_profile()

    print("🧞‍♀️ Chittee 7.9 is online.\n")

    while state.active:
        user_input = input("🧑‍💻 You: ").strip()
        if not user_input:
            continue

        state.update_interaction()

        # 🔹 1. Detect & log emotion (TEXT-BASED)
        emotion = detect_emotion(user_input)
        log_emotion(emotion, user_input)

        # 🔹 2. Extract profile facts (name, etc.)
        key, value = extract_profile_fact(user_input)
        if key and value:
            profile[key] = value
            save_profile(profile)
            print(f"🤖 Chittee: Got it 🙂 I’ll remember your name is {value}.")

        handled, reply = route_command(user_input, state)

        # 🔹 3. Identity-related questions (AI grounded in profile)
        if handled == "IDENTITY_QUERY":
            if profile:
                messages = build_grounded_prompt(user_input, profile)
                response = query_llm(messages)
            else:
                response = "I only know what you’ve told me so far. You haven’t shared much about yourself yet."

            print("🤖 Chittee:", response)
            save_message("user", user_input)
            save_message("assistant", response)
            continue

        # 🔹 4. Direct commands (exit, help, etc.)
        if handled:
            print("🤖 Chittee:", reply)
            save_message("user", user_input)
            save_message("assistant", reply)
            continue

        # 🔹 5. Normal chat (memory + profile + emotion aware)
        context = load_recent()

        system_prompt = (
            base_system_prompt(profile)
            + f"\nThe user's current emotional tone seems {emotion}. "
            "Adjust your tone accordingly, but do not invent facts."
        )
        lower_input = user_input.lower()

        search_context = ""

        if lower_input.startswith(("who is", "what is", "tell me about", "where is", "when did")):
            search_results = search_web(user_input)

            if search_results:
              search_context = "\n\nWeb Search Results:\n"
              for r in search_results:
                 search_context += f"- {r}\n"

              system_prompt += (
                "\nUse the provided web search results to answer accurately. "
                "Do not mention that you searched the web."
              )

        messages = [
            {
                "role": "system",
                "content": system_prompt
            }
        ]

        for m in context:
        
         messages.append(
            {
            "role": "user",
            "content": user_input + search_context
            }
         )

        response = query_llm(messages)

        print("🤖 Chittee:", response)

        save_message("user", user_input)
        save_message("assistant", response)
