import json
import time
import requests

from config import GEMINI_API_KEYS, GEMINI_MODEL

API_BASE = "https://generativelanguage.googleapis.com/v1beta"
REQUEST_TIMEOUT_SECONDS = 20
RETRYABLE_STATUS_CODES = {408, 500, 502, 503, 504}
KEY_COOLDOWN_SECONDS = 45
MAX_RETRIES = 2
RETRY_DELAY = 1

_key_block_until = {}

print("Gemini REST connector loaded")


def _normalize_model_name(model_name: str) -> str:
    if model_name.startswith("models/"):
        return model_name.split("/", 1)[1]
    return model_name


def _build_generate_url(model_name: str, api_key: str) -> str:
    normalized = _normalize_model_name(model_name)
    return f"{API_BASE}/models/{normalized}:generateContent?key={api_key}"


def _build_stream_url(model_name: str) -> str:
    normalized = _normalize_model_name(model_name)
    return f"{API_BASE}/models/{normalized}:streamGenerateContent?alt=sse"


def _request_headers(api_key: str) -> dict:
    return {
        "x-goog-api-key": api_key,
        "Content-Type": "application/json",
    }


def _active_api_keys():
    now = time.time()
    active_keys = [
        key
        for key in GEMINI_API_KEYS
        if _key_block_until.get(key, 0) <= now
    ]
    return active_keys


def _messages_to_prompt(messages):
    prompt_parts = []
    for message in messages:
        role = message.get("role", "")
        content = message.get("content", "")
        if role == "system":
            prompt_parts.append(str(content))
        elif role == "user":
            prompt_parts.append(f"User: {content}")
        elif role == "assistant":
            prompt_parts.append(f"Assistant: {content}")
    return "\n\n".join(prompt_parts)


def _extract_text_from_data(data):
    try:
        parts = data["candidates"][0]["content"]["parts"]
    except (KeyError, IndexError, TypeError):
        return ""

    text_parts = []
    for part in parts:
        text = str(part.get("text", "")).strip()
        if text:
            text_parts.append(text)
    return "".join(text_parts)


def _post_with_retry(url, payload, max_attempts=None):
    attempts = MAX_RETRIES if max_attempts is None else max(1, int(max_attempts))
    last_error = None

    for attempt in range(attempts):
        try:
            response = requests.post(
                url,
                json=payload,
                timeout=REQUEST_TIMEOUT_SECONDS,
            )
            if (
                response.status_code in RETRYABLE_STATUS_CODES
                and attempt < attempts - 1
            ):
                time.sleep(RETRY_DELAY)
                continue
            return response
        except Exception as exc:
            last_error = exc
            if attempt < attempts - 1:
                time.sleep(RETRY_DELAY)
                continue
            raise

    if last_error:
        raise last_error
    raise RuntimeError("Gemini request failed without response.")


def query_llm(messages):
    try:
        api_keys = _active_api_keys()
        if not api_keys:
            return None

        conversation = _messages_to_prompt(messages)
        payload = {"contents": [{"parts": [{"text": conversation}]}]}

        for key_index, api_key in enumerate(api_keys):
            url = _build_generate_url(GEMINI_MODEL, api_key)
            try:
                max_attempts = 2 if key_index == 0 else 1
                response = _post_with_retry(url, payload, max_attempts=max_attempts)
            except Exception:
                continue

            print(f"GEMINI_STATUS={response.status_code} KEY_USED")

            if response.status_code == 429:
                time.sleep(1)
                try:
                    retry_response = _post_with_retry(url, payload, max_attempts=1)
                except Exception:
                    _key_block_until[api_key] = time.time() + KEY_COOLDOWN_SECONDS
                    continue

                print(f"GEMINI_STATUS={retry_response.status_code} KEY_USED")

                if retry_response.status_code == 429:
                    _key_block_until[api_key] = time.time() + KEY_COOLDOWN_SECONDS
                    continue

                response = retry_response

            if response.status_code == 400:
                continue

            if response.status_code >= 400:
                continue

            try:
                data = response.json()
                text = _extract_text_from_data(data)
            except ValueError:
                continue

            if not text:
                continue

            _key_block_until[api_key] = 0.0
            return text

        return None

    except Exception:
        return None


def query_llm_stream(messages):
    try:
        api_keys = _active_api_keys()
        if not api_keys:
            return

        conversation = _messages_to_prompt(messages)
        payload = {"contents": [{"parts": [{"text": conversation}]}]}

        for api_key in api_keys:
            url = _build_stream_url(GEMINI_MODEL)
            try:
                response = requests.post(
                    url,
                    json=payload,
                    headers=_request_headers(api_key),
                    timeout=(REQUEST_TIMEOUT_SECONDS, 120),
                    stream=True,
                )
            except Exception:
                continue

            print(f"GEMINI_STREAM_STATUS={response.status_code} KEY_USED")

            if response.status_code == 429:
                _key_block_until[api_key] = time.time() + KEY_COOLDOWN_SECONDS
                response.close()
                continue

            if response.status_code >= 400:
                response.close()
                continue

            _key_block_until[api_key] = 0.0
            emitted_text = ""

            try:
                for raw_line in response.iter_lines(decode_unicode=True):
                    if not raw_line:
                        continue

                    line = str(raw_line).strip()
                    if line.startswith("data:"):
                        line = line[5:].strip()

                    if not line or line == "[DONE]":
                        continue

                    try:
                        data = json.loads(line)
                    except ValueError:
                        continue

                    text = _extract_text_from_data(data)
                    if not text:
                        continue

                    if text.startswith(emitted_text):
                        delta = text[len(emitted_text):]
                    elif emitted_text and emitted_text in text:
                        delta = text.split(emitted_text, 1)[1]
                    else:
                        delta = text

                    delta = str(delta or "")
                    if not delta:
                        continue

                    emitted_text += delta
                    yield delta
                return
            finally:
                response.close()
    except Exception:
        return
