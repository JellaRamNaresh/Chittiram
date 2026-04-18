import re
import time
import xml.etree.ElementTree as ET
from html import unescape
from typing import Any

import requests

from config import GOOGLE_API_KEY, GOOGLE_CX

SEARCH_CACHE = {}
CACHE_TTL_SECONDS = 1200  # 20 minutes
REQUEST_TIMEOUT_SECONDS = 5


def _normalize_query(query: str) -> str:
    return str(query or "").strip().lower()


def get_cached_result(query: str):
    key = _normalize_query(query)
    entry = SEARCH_CACHE.get(key)
    if not entry:
        return None

    if time.time() - entry["timestamp"] < CACHE_TTL_SECONDS:
        return entry["data"]

    # Expired
    del SEARCH_CACHE[key]
    return None


def set_cache_result(query: str, data):
    if not data:
        return
    key = _normalize_query(query)
    SEARCH_CACHE[key] = {"data": data, "timestamp": time.time()}


def _format_results(items: list[dict[str, Any]]) -> list[dict[str, str]] | None:
    formatted: list[dict[str, str]] = []

    for item in items:
        title = str(item.get("title", "")).strip()
        snippet = str(item.get("snippet", "")).strip()
        link = str(item.get("link", "")).strip()

        if not (title or snippet or link):
            continue

        formatted.append(
            {
                "title": title,
                "snippet": snippet,
                "source": link,
            }
        )

    if not formatted:
        return None

    return formatted


def search_google_cse(query: str) -> list[dict[str, str]] | None:
    try:
        if not GOOGLE_API_KEY or not GOOGLE_CX:
            return None

        response = requests.get(
            "https://www.googleapis.com/customsearch/v1",
            params={
                "key": GOOGLE_API_KEY,
                "cx": GOOGLE_CX,
                "q": query,
                "num": 3,
            },
            timeout=REQUEST_TIMEOUT_SECONDS,
        )

        if response.status_code in (403, 429):
            return None
        if response.status_code != 200:
            return None

        data = response.json()
        raw_items = data.get("items")
        if not isinstance(raw_items, list) or not raw_items:
            return None

        items = [
            {
                "title": raw.get("title", ""),
                "snippet": raw.get("snippet", ""),
                "link": raw.get("link", ""),
            }
            for raw in raw_items[:3]
        ]
        return _format_results(items)
    except Exception:
        return None


def search_google_news_rss(query: str) -> list[dict[str, str]] | None:
    try:
        response = requests.get(
            "https://news.google.com/rss/search",
            params={
                "q": query,
                "hl": "en-IN",
                "gl": "IN",
                "ceid": "IN:en",
            },
            timeout=REQUEST_TIMEOUT_SECONDS,
        )

        if response.status_code in (403, 429):
            return None
        if response.status_code != 200:
            return None

        root = ET.fromstring(response.text)
        items = []

        for node in root.findall(".//item")[:3]:
            title = (node.findtext("title") or "").strip()
            link = (node.findtext("link") or "").strip()
            description = (node.findtext("description") or "").strip()
            snippet = re.sub(r"<[^>]+>", " ", description)
            snippet = unescape(re.sub(r"\s+", " ", snippet)).strip()

            items.append({"title": title, "snippet": snippet, "link": link})

        return _format_results(items)
    except Exception:
        return None


def _extract_ddg_items(data: dict) -> list[dict]:
    items = []

    abstract_text = str(data.get("AbstractText", "")).strip()
    abstract_url = str(data.get("AbstractURL", "")).strip()
    abstract_source = str(data.get("AbstractSource", "DuckDuckGo")).strip()
    if abstract_text:
        items.append(
            {
                "title": abstract_source or "DuckDuckGo",
                "snippet": abstract_text,
                "link": abstract_url,
            }
        )

    def add_topic(topic: dict):
        if len(items) >= 3:
            return
        text = str(topic.get("Text", "")).strip()
        link = str(topic.get("FirstURL", "")).strip()
        if text:
            items.append(
                {"title": "DuckDuckGo Related", "snippet": text, "link": link}
            )

    for topic in data.get("RelatedTopics", []):
        if len(items) >= 3:
            break
        if isinstance(topic, dict):
            if "Text" in topic:
                add_topic(topic)
            elif isinstance(topic.get("Topics"), list):
                for nested in topic["Topics"]:
                    if isinstance(nested, dict):
                        add_topic(nested)
                    if len(items) >= 3:
                        break

    return items[:3]


def search_duckduckgo(query: str) -> list[dict[str, str]] | None:
    try:
        response = requests.get(
            "https://api.duckduckgo.com/",
            params={
                "q": query,
                "format": "json",
                "no_redirect": 1,
                "no_html": 1,
            },
            timeout=REQUEST_TIMEOUT_SECONDS,
        )

        if response.status_code in (403, 429):
            return None
        if response.status_code not in (200, 202):
            return None

        data = response.json()
        items = _extract_ddg_items(data if isinstance(data, dict) else {})
        return _format_results(items)
    except Exception:
        return None


def google_search(query: str) -> list[dict[str, str]] | None:
    # Step 1: Check Cache
    cached = get_cached_result(query)
    if cached:
        return cached

    # Step 2: Google CSE
    result = search_google_cse(query)
    if result:
        set_cache_result(query, result)
        return result

    # Step 3: Google News RSS
    result = search_google_news_rss(query)
    if result:
        set_cache_result(query, result)
        return result

    # Step 4: DuckDuckGo
    result = search_duckduckgo(query)
    if result:
        set_cache_result(query, result)
        return result

    # Step 5: Nothing found
    return None
