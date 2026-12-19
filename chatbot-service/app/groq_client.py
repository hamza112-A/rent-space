import json
from typing import AsyncIterator

import httpx

from app.config import settings


class GroqError(Exception):
    pass


def _build_payload(model: str, messages: list[dict], tools: list[dict] | None, stream: bool) -> dict:
    payload: dict = {
        "model": model,
        "messages": messages,
        "temperature": 0.4,
        "stream": stream,
    }
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"
    return payload


async def chat_completion(messages: list[dict], tools: list[dict] | None = None, model: str | None = None) -> dict:
    """Calls Groq's chat completions endpoint (OpenAI-compatible), non-streamed."""
    payload = _build_payload(model or settings.groq_model, messages, tools, stream=False)

    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.post(
            f"{settings.groq_api_base}/chat/completions",
            headers={
                "Authorization": f"Bearer {settings.groq_api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
        )

    if response.status_code != 200:
        raise GroqError(f"Groq API error {response.status_code}: {response.text}")

    return response.json()


async def stream_chat_completion(
    messages: list[dict], tools: list[dict] | None = None, model: str | None = None
) -> AsyncIterator[dict]:
    """Calls Groq's chat completions endpoint with stream=true, yielding each
    parsed SSE chunk's `choices[0]` dict (delta + finish_reason)."""
    payload = _build_payload(model or settings.groq_model, messages, tools, stream=True)

    async with httpx.AsyncClient(timeout=60.0) as client:
        async with client.stream(
            "POST",
            f"{settings.groq_api_base}/chat/completions",
            headers={
                "Authorization": f"Bearer {settings.groq_api_key}",
                "Content-Type": "application/json",
            },
            json=payload,
        ) as response:
            if response.status_code != 200:
                body = await response.aread()
                raise GroqError(f"Groq API error {response.status_code}: {body.decode(errors='replace')}")

            async for line in response.aiter_lines():
                if not line.startswith("data: "):
                    continue
                data = line[len("data: "):].strip()
                if data == "[DONE]":
                    break
                try:
                    chunk = json.loads(data)
                except json.JSONDecodeError:
                    continue
                choices = chunk.get("choices") or []
                if choices:
                    yield choices[0]
