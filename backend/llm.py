"""LLM provider layer.

Every provider exposes the same call: chat_json(system, user) -> dict | None.
Returning None means "AI unavailable" and callers fall back to the offline
heuristic evaluator, so an interview never breaks mid-way.
"""
import asyncio
import json
import logging
import re

import httpx

from . import config

log = logging.getLogger("interviewiq.llm")


def provider_name() -> str:
    return config.LLM_PROVIDER


def model_name() -> str:
    return {
        "groq": config.GROQ_MODEL,
        "gemini": config.GEMINI_MODEL,
        "ollama": config.OLLAMA_MODEL,
    }.get(config.LLM_PROVIDER, "heuristic")


def is_available() -> bool:
    return config.LLM_PROVIDER in ("groq", "gemini", "ollama")


def _extract_json(text: str) -> dict | None:
    text = text.strip()
    try:
        data = json.loads(text)
        return data if isinstance(data, dict) else None
    except json.JSONDecodeError:
        pass
    # Models sometimes wrap JSON in ```json fences or add a sentence around it.
    match = re.search(r"\{.*\}", text, re.DOTALL)
    if match:
        try:
            data = json.loads(match.group(0))
            return data if isinstance(data, dict) else None
        except json.JSONDecodeError:
            return None
    return None


async def _openai_compatible(url: str, headers: dict, model: str, system: str, user: str) -> str:
    body = {
        "model": model,
        "temperature": 0.2,
        "response_format": {"type": "json_object"},
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
    }
    async with httpx.AsyncClient(timeout=config.LLM_TIMEOUT) as client:
        resp = await client.post(url, headers=headers, json=body)
        resp.raise_for_status()
        return resp.json()["choices"][0]["message"]["content"]


async def _gemini(system: str, user: str) -> str:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{config.GEMINI_MODEL}:generateContent"
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": user}]}],
        "generationConfig": {"temperature": 0.2, "responseMimeType": "application/json"},
    }
    headers = {"x-goog-api-key": config.GEMINI_API_KEY}
    async with httpx.AsyncClient(timeout=config.LLM_TIMEOUT) as client:
        resp = await client.post(url, headers=headers, json=body)
        resp.raise_for_status()
        return resp.json()["candidates"][0]["content"]["parts"][0]["text"]


RETRYABLE = {408, 429, 500, 502, 503, 504}


def _providers() -> list[str]:
    """Primary provider first, then any other provider that has a key, as a backup."""
    order = [config.LLM_PROVIDER]
    for name, key in (("groq", config.GROQ_API_KEY), ("gemini", config.GEMINI_API_KEY)):
        if key and name not in order:
            order.append(name)
    return [p for p in order if p in ("groq", "gemini", "ollama")]


async def _call(provider: str, system: str, user: str) -> str:
    if provider == "groq":
        return await _openai_compatible(
            "https://api.groq.com/openai/v1/chat/completions",
            {"Authorization": f"Bearer {config.GROQ_API_KEY}"},
            config.GROQ_MODEL, system, user,
        )
    if provider == "ollama":
        return await _openai_compatible(
            f"{config.OLLAMA_URL}/v1/chat/completions", {},
            config.OLLAMA_MODEL, system, user,
        )
    return await _gemini(system, user)


async def chat_json(system: str, user: str) -> dict | None:
    """Ask the configured model for a JSON object. Returns None on any failure.

    Retries rate limits / server errors with backoff, then tries the backup provider (if a second key is set).
    """
    if not is_available():
        return None
    system = system + "\nRespond with a single valid JSON object only."
    for provider in _providers():
        for attempt in range(3):
            try:
                text = await _call(provider, system, user)
            except httpx.HTTPStatusError as exc:
                code = exc.response.status_code
                log.warning("LLM call failed (%s, HTTP %s, attempt %d)", provider, code, attempt + 1)
                if code in RETRYABLE and attempt < 2:
                    try:
                        wait = min(float(exc.response.headers.get("retry-after", 0)), 8.0)
                    except ValueError:
                        wait = 0.0
                    await asyncio.sleep(wait or 1.5 * (attempt + 1) ** 2)
                    continue
                break  # bad key / bad request: try the next provider
            except (httpx.TimeoutException, httpx.TransportError) as exc:
                log.warning("LLM network error (%s, attempt %d): %s", provider, attempt + 1, exc)
                if attempt < 2:
                    await asyncio.sleep(1.5 * (attempt + 1))
                    continue
                break
            except Exception as exc:  # unexpected response shape, etc.
                log.warning("LLM call failed (%s): %s", provider, exc)
                break
            data = _extract_json(text)
            if data is not None:
                return data
            log.warning("LLM returned non-JSON output (%s): %.200s", provider, text)
            if attempt < 2:
                continue
    return None
