# 🤖 Chittee 7.9 – Hybrid Emotional AI Companion

## 🚀 Overview

Chittee 7.9 is a **multimodal AI companion system** that combines emotional intelligence, persistent memory, and hybrid AI routing (online + offline).

Unlike traditional chatbots, it integrates:

* text + voice + camera input
* avatar-based interaction
* long-term memory & session tracking
* real-time emotion awareness
* fallback offline intelligence

---

## 🧠 Core Idea

The system behaves like a **personal AI companion**, not just a chatbot.

It dynamically combines:

* user message
* conversation history
* long-term memory
* emotional context (text + camera)
* optional live search data
* voice/avatar interaction

---

## 🏗️ Architecture

```text
Frontend (Browser / Electron)
    ↓
Flask Backend (Orchestration Engine)
    ↓
Context Builder (Memory + Emotion + Intent)
    ↓
AI Engine
   ├── Online → Gemini API
   └── Offline → Ollama (Local LLM)
    ↓
Speech + Storage Layers
```

---

## ⚡ Key Features

### 🧠 Hybrid AI (Online + Offline)

* Automatically switches:

  * 🌐 Online → Gemini (full intelligence + search)
  * 📴 Offline → Ollama (local AI fallback)

---

### 🎭 Emotion-Aware Intelligence

* Text-based emotion detection
* Camera-based emotion via face-api.js
* Emotion influences AI tone and response behavior

---

### 💾 Advanced Memory System

* Long-term memory → `user_memory.json`
* Short-term memory → `memory.json`
* Chat sessions → `data/chats/`

Features:

* profile learning
* topic tracking
* time-based memory (events, reminders)

---

### 🎙 Voice Interaction

* STT → Whisper (local)
* TTS → Multi-provider fallback:

  * ElevenLabs
  * Edge TTS
  * Windows SAPI

---

### 🖥 Avatar Mode (Unique Feature)

* Built using Three.js
* Features:

  * lip sync
  * eye movement
  * idle motion
  * continuous listening (VAD)
  * interruption handling

---

### 🔍 Smart Routing System

* Intent classification:

  * system tools
  * emotional support
  * live search
  * conversation
* Search grounding using:

  * Google
  * News RSS
  * DuckDuckGo

---

## 📂 Project Structure (Simplified)

```text
app.py                  # Main Flask backend
config.py              # Configuration

core/                  # Core system state
services/              # AI + memory + routing logic
llm/                   # LLM connectors (Gemini)

emotion/               # Emotion detection + logging
memory/                # Memory handling

templates/             # UI pages
static/                # Frontend JS + avatar engine

electron/              # Desktop app wrapper

data/                  # User memory + chats
```

---

## 🔄 Execution Flow

1. User input (text / voice / camera)
2. Frontend → `/chat`
3. Backend:

   * intent detection
   * emotion detection
   * memory retrieval
   * search decision
4. AI routing:

   * online → Gemini
   * offline → Ollama
5. Response returned (streamed)
6. TTS + avatar sync (optional)
7. Memory + chat updated

---

## 📴 Offline Mode (Key Innovation)

When internet is unavailable:

* switches to **local LLM (Ollama)**
* uses:

  * recent context
  * memory
  * emotion
* disables:

  * live search
  * cloud caching

👉 Ensures system **never stops working**

---

## 🧪 Technologies Used

### Backend

* Flask
* Requests
* Whisper
* FFmpeg

### Frontend

* JavaScript
* Three.js
* face-api.js

### Desktop

* Electron

### AI / Services

* Gemini API
* Ollama (local LLM)
* ElevenLabs / Edge TTS

---

## 💪 Strengths

* Multimodal interaction (text + voice + vision)
* Hybrid AI fallback (online + offline)
* Emotion-aware responses
* Persistent memory system
* Real-time avatar interaction
* Desktop deployment ready

---

## ⚠️ Limitations

* JSON-based storage (not scalable)
* Basic emotion detection (rule-based)
* Flask dev server (not production-ready)
* Mixed legacy modules

---

## 🚧 Future Improvements

* Database integration (PostgreSQL / SQLite)
* Redis caching & rate limiting
* Advanced emotion ML models
* Production deployment (Gunicorn / Docker)
* Improved avatar realism

---

## 👨‍💻 Author

**Jella Ram Naresh (Nani)**
CSE Student | AI System Developer

---

## 📜 License

No License (All Rights Reserved)
