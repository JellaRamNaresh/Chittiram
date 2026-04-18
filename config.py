# config.py
import os

from dotenv import load_dotenv

load_dotenv()

APP_NAME = "Chittee 7.9"
INACTIVITY_LOCK_MINUTES = 30

# Gemini Configuration
GEMINI_API_KEYS = [
    k.strip()
    for k in os.getenv("GEMINI_API_KEYS", "").split(",")
    if k.strip()
]
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash").strip()
MEMORY_FILE = "memory.json"

# Google Custom Search Configuration
GOOGLE_API_KEY = os.getenv("GOOGLE_API_KEY")
GOOGLE_CX = os.getenv("GOOGLE_CX")
