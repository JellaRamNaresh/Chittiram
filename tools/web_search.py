import requests

def search_web(query: str, max_results: int = 3):
    try:
        url = "https://api.duckduckgo.com/"
        params = {
            "q": query,
            "format": "json",
            "no_redirect": 1,
            "no_html": 1
        }

        response = requests.get(url, params=params, timeout=10)
        data = response.json()

        results = []

        # Abstract
        if data.get("AbstractText"):
            results.append(data["AbstractText"])

        # Related topics
        for topic in data.get("RelatedTopics", [])[:max_results]:
            if isinstance(topic, dict) and topic.get("Text"):
                results.append(topic["Text"])

        return results[:max_results]

    except Exception:
        return []