import asyncio
import base64
import os
import subprocess
import tempfile
import time

import edge_tts
import requests
from dotenv import load_dotenv


load_dotenv()


ELEVEN_TTS_DEFAULT_MODEL = "eleven_flash_v2_5"
ELEVEN_TTS_TIMEOUT = (10, 30)
DEFAULT_FALLBACK_VOICE_ID = "EXAVITQu4vr4xnSDxMaL"
FALLBACK_MODELS = (
    "eleven_flash_v2_5",
    "eleven_turbo_v2_5",
    "eleven_multilingual_v2",
)
EDGE_VOICE_MAP = {
    "female": "en-US-JennyNeural",
    "male": "en-US-GuyNeural",
    "robo": "en-US-AriaNeural",
}
DEFAULT_AVATAR_TYPE = "female"
CONNECTIVITY_CACHE_TTL_SECONDS = 5
_connectivity_cache = {"checked_at": 0.0, "online": True}


def _tts_request(
    api_key: str, voice_id: str, text: str, model_id: str
) -> requests.Response | None:
    payload = {
        "text": text,
        "model_id": model_id,
        "voice_settings": {
            "stability": 0.4,
            "similarity_boost": 0.8,
        },
    }

    headers = {
        "xi-api-key": api_key,
        "Content-Type": "application/json",
    }

    url = f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}"

    try:
        return requests.post(
            url, json=payload, headers=headers, timeout=ELEVEN_TTS_TIMEOUT
        )
    except requests.RequestException:
        return None


def _unique_non_empty(items: list[str]) -> list[str]:
    seen: set[str] = set()
    ordered: list[str] = []
    for item in items:
        value = str(item).strip()
        if not value or value in seen:
            continue
        seen.add(value)
        ordered.append(value)
    return ordered


def _normalize_avatar_type(avatar_type: str | None) -> str:
    value = str(avatar_type or "").strip().lower()
    return value if value in EDGE_VOICE_MAP else DEFAULT_AVATAR_TYPE


def _resolve_edge_voice(avatar_type: str | None) -> str:
    normalized = _normalize_avatar_type(avatar_type)
    return EDGE_VOICE_MAP.get(normalized, EDGE_VOICE_MAP[DEFAULT_AVATAR_TYPE])


def _resolve_eleven_voice_id(avatar_type: str | None, fallback_voice_id: str) -> str:
    normalized = _normalize_avatar_type(avatar_type)
    voice_env_map = {
        "female": os.getenv("ELEVEN_VOICE_ID_FEMALE", "").strip(),
        "male": os.getenv("ELEVEN_VOICE_ID_MALE", "").strip(),
        "robo": os.getenv("ELEVEN_VOICE_ID_ROBO", "").strip(),
    }
    return voice_env_map.get(normalized) or fallback_voice_id


def _tts_network_available() -> bool:
    now = time.time()
    cached_age = now - float(_connectivity_cache.get("checked_at", 0.0))
    if cached_age < CONNECTIVITY_CACHE_TTL_SECONDS:
        return bool(_connectivity_cache.get("online", True))

    online = True
    try:
        requests.get("https://www.google.com/generate_204", timeout=2)
    except requests.RequestException:
        online = False

    _connectivity_cache["checked_at"] = now
    _connectivity_cache["online"] = online
    return online


async def _edge_tts_stream_bytes(text: str, voice: str) -> bytes:
    communicator = edge_tts.Communicate(text=text, voice=voice)
    chunks: list[bytes] = []

    async for event in communicator.stream():
        if event.get("type") == "audio":
            chunk = event.get("data")
            if isinstance(chunk, (bytes, bytearray)):
                chunks.append(bytes(chunk))

    return b"".join(chunks)


def _run_async(coro):
    try:
        return asyncio.run(coro)
    except RuntimeError:
        # Fallback for environments with an already running loop.
        loop = asyncio.new_event_loop()
        try:
            return loop.run_until_complete(coro)
        finally:
            loop.close()


def _generate_edge_tts_fallback(text: str, avatar_type: str | None = None) -> bytes | None:
    voice = _resolve_edge_voice(avatar_type)
    try:
        audio_bytes = _run_async(_edge_tts_stream_bytes(text, voice))
    except Exception as exc:
        print(f"TTS ERROR: edge tts fallback failed ({exc})")
        return None

    if not audio_bytes:
        print("TTS ERROR: edge tts returned empty audio")
        return None

    print("TTS_PROVIDER=edge_tts_fallback")
    return audio_bytes


def _generate_windows_voice_fallback(
    text: str, avatar_type: str | None = None
) -> tuple[bytes, str] | None:
    clean_text = str(text or "").strip()
    if not clean_text:
        return None

    normalized_avatar = _normalize_avatar_type(avatar_type)
    desired_gender = {"female": "Female", "male": "Male", "robo": ""}.get(
        normalized_avatar,
        "Female",
    )

    temp_file = tempfile.NamedTemporaryFile(suffix=".wav", delete=False)
    temp_file.close()
    output_path = temp_file.name

    text_literal = clean_text.replace("'", "''")
    output_literal = output_path.replace("'", "''")
    gender_literal = desired_gender.replace("'", "''")

    script = f"""
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$outputPath = '{output_literal}'
$text = '{text_literal}'
$desiredGender = '{gender_literal}'
$selectedVoice = $null
if ($desiredGender) {{
    $selectedVoice = $speaker.GetInstalledVoices() |
        ForEach-Object {{ $_.VoiceInfo }} |
        Where-Object {{ $_.Gender.ToString() -eq $desiredGender }} |
        Select-Object -First 1
}}
if (-not $selectedVoice) {{
    $selectedVoice = $speaker.GetInstalledVoices() |
        ForEach-Object {{ $_.VoiceInfo }} |
        Select-Object -First 1
}}
if ($selectedVoice) {{
    $speaker.SelectVoice($selectedVoice.Name)
}}
$speaker.Rate = 0
$speaker.SetOutputToWaveFile($outputPath)
$speaker.Speak($text)
$speaker.Dispose()
"""

    encoded_script = base64.b64encode(script.encode("utf-16le")).decode("ascii")

    try:
        completed = subprocess.run(
            [
                "powershell",
                "-NoProfile",
                "-NonInteractive",
                "-EncodedCommand",
                encoded_script,
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )

        if completed.returncode != 0:
            stderr = (completed.stderr or "").strip()
            stdout = (completed.stdout or "").strip()
            detail = stderr or stdout or "unknown error"
            print(f"TTS ERROR: windows voice fallback failed ({detail})")
            return None

        with open(output_path, "rb") as audio_file:
            audio_bytes = audio_file.read()

        if not audio_bytes:
            print("TTS ERROR: windows voice fallback returned empty audio")
            return None

        print("TTS_PROVIDER=windows_sapi_fallback")
        return audio_bytes, "audio/wav"
    except Exception as exc:
        print(f"TTS ERROR: windows voice fallback failed ({exc})")
        return None
    finally:
        try:
            os.remove(output_path)
        except OSError:
            pass


def generate_speech(
    text: str, avatar_type: str | None = None
) -> tuple[bytes, str] | None:
    clean_text = str(text or "").strip()
    if not clean_text:
        return None

    if not _tts_network_available():
        return _generate_windows_voice_fallback(clean_text, avatar_type=avatar_type)

    api_key = os.getenv("ELEVEN_API_KEY", "").strip()
    voice_id = os.getenv("ELEVEN_VOICE_ID", "").strip()
    fallback_voice_id = os.getenv(
        "ELEVEN_FALLBACK_VOICE_ID", DEFAULT_FALLBACK_VOICE_ID
    ).strip()
    preferred_model = os.getenv("ELEVEN_MODEL", ELEVEN_TTS_DEFAULT_MODEL).strip()
    preferred_voice_id = _resolve_eleven_voice_id(
        avatar_type, voice_id or fallback_voice_id
    )

    if api_key and voice_id:
        voice_candidates = _unique_non_empty(
            [preferred_voice_id, voice_id, fallback_voice_id]
        )
        model_candidates = _unique_non_empty([preferred_model, *FALLBACK_MODELS])

        for candidate_voice in voice_candidates:
            for candidate_model in model_candidates:
                response = _tts_request(
                    api_key, candidate_voice, clean_text, candidate_model
                )
                if response is None:
                    continue

                if response.status_code == 200 and response.content:
                    print("TTS_PROVIDER=elevenlabs")
                    return response.content, "audio/mpeg"
    else:
        print("TTS ERROR: missing ElevenLabs configuration")

    # Primary provider failed (exception/non-200/missing config) -> fallback.
    edge_audio = _generate_edge_tts_fallback(clean_text, avatar_type=avatar_type)
    if edge_audio:
        return edge_audio, "audio/mpeg"

    return _generate_windows_voice_fallback(clean_text, avatar_type=avatar_type)
