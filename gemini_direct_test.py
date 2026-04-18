import json
import os

import requests
from dotenv import load_dotenv


def main():
    load_dotenv()
    api_key = os.getenv("GEMINI_API_KEY")

    if not api_key:
        print("HTTP status code: N/A")
        print("Raw JSON response:")
        print(json.dumps({"error": "GEMINI_API_KEY not found in .env"}, indent=2))
        return

    url = f"https://generativelanguage.googleapis.com/v1beta/models?key={api_key}"

    response = requests.get(url, timeout=30)

    print(f"HTTP status code: {response.status_code}")
    print("Raw JSON response:")
    try:
        print(json.dumps(response.json(), indent=2, ensure_ascii=False))
    except ValueError:
        print(json.dumps({"raw_response": response.text}, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
