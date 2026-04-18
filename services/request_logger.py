def log_request(event_data: dict):
    data = event_data if isinstance(event_data, dict) else {}

    request_id = str(data.get("request_id", "unknown"))
    intent = str(data.get("intent", "unknown"))
    emotion = str(data.get("emotion", "unknown"))
    search_triggered = bool(data.get("search", False))
    llm_status = str(data.get("llm_status", "unknown"))
    fallback_used = bool(data.get("fallback", False))
    duration_ms = int(data.get("duration_ms", 0) or 0)

    print(
        "REQUEST_ID={request_id} INTENT={intent} EMOTION={emotion} "
        "SEARCH_TRIGGERED={search} LLM_STATUS={llm_status} "
        "FALLBACK_USED={fallback} DURATION_MS={duration_ms}".format(
            request_id=request_id,
            intent=intent,
            emotion=emotion,
            search=search_triggered,
            llm_status=llm_status,
            fallback=fallback_used,
            duration_ms=duration_ms,
        )
    )
