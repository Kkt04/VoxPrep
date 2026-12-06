"""Provider-agnostic LLM access for structured (JSON) tasks such as answer evaluation.

Every supported provider exposes an OpenAI-compatible `POST {base_url}/chat/completions`, so one client covers
them all; switching provider is configuration only (EVAL_PROVIDER / EVAL_MODEL / EVAL_API_KEY / EVAL_BASE_URL,
plus optional EVAL_FALLBACK_*). See app/config.py for defaults.

`chat_json_chain` tries the primary provider, then the fallback, each with bounded retries. Output is parsed
and validated against a Pydantic schema; an invalid response is retried once with the validation error fed
back ("repair"), and is never coerced into a default. If every provider fails, `LLMChainFailed` is raised and
the caller must surface a failed/pending state; it must not invent a result.
"""
from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass
from typing import Callable, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.config import Settings, get_settings
from app.services.llm.groq_service import GroqService

log = logging.getLogger("voxprep.llm")

T = TypeVar("T", bound=BaseModel)

# provider -> (default base URL, attribute on Settings holding its default API key)
KNOWN_PROVIDERS: dict[str, tuple[str, str]] = {
    "groq": ("https://api.groq.com/openai/v1", "groq_api_key"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "gemini_api_key"),
    "openrouter": ("https://openrouter.ai/api/v1", "openrouter_api_key"),
    "openai": ("https://api.openai.com/v1", "openai_api_key"),
    "openai_compatible": ("", "eval_api_key"),
}


class LLMChainFailed(RuntimeError):
    """No configured provider produced a valid structured response."""

    def __init__(self, message: str, attempts: list[str]):
        super().__init__(message)
        self.attempts = attempts


@dataclass(frozen=True)
class ProviderSpec:
    name: str
    base_url: str
    api_key: str
    model: str

    @property
    def label(self) -> str:
        return f"{self.name}:{self.model}"


def _spec(s: Settings, provider: str, model: str, api_key: str, base_url: str) -> ProviderSpec | None:
    provider = (provider or "").strip().lower()
    if not provider:
        return None
    if provider not in KNOWN_PROVIDERS:
        log.warning("unknown evaluation provider %r ignored", provider)
        return None
    default_url, key_attr = KNOWN_PROVIDERS[provider]
    if provider == "groq":
        default_url = s.groq_base_url or default_url
        model = model or s.groq_model
    key = api_key or getattr(s, key_attr, "")
    url = (base_url or default_url).rstrip("/")
    if not (key and model and url):
        return None
    return ProviderSpec(provider, url, key, model)


def evaluation_providers(s: Settings | None = None) -> list[ProviderSpec]:
    """Configured judge providers in priority order (primary, then fallback). Empty when nothing is configured."""
    s = s or get_settings()
    primary_name = s.eval_provider or ("groq" if s.groq_api_key else "")
    out: list[ProviderSpec] = []
    for spec in (
        _spec(s, primary_name, s.eval_model, s.eval_api_key, s.eval_base_url),
        _spec(s, s.eval_fallback_provider, s.eval_fallback_model, s.eval_fallback_api_key, s.eval_fallback_base_url),
    ):
        if spec and spec not in out:
            out.append(spec)
    return out


def supports_strict_schema(spec: ProviderSpec) -> bool:
    """Groq enforces `json_schema` with strict:true on gpt-oss and qwen3 models (constrained decoding)."""
    return spec.name == "groq" and any(m in spec.model for m in ("gpt-oss", "qwen3"))


def _payload(spec: ProviderSpec, system: str, user: str, json_schema: dict | None = None) -> dict:
    fmt: dict = {"type": "json_object"}
    if json_schema and supports_strict_schema(spec):
        fmt = {"type": "json_schema", "json_schema": {"name": "result", "strict": True, "schema": json_schema}}
    body: dict = {
        "model": spec.model,
        "temperature": 0,
        "response_format": fmt,
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
    }
    # Groq's gpt-oss reasoning models accept a reasoning effort; other providers may reject unknown fields.
    if spec.name == "groq" and "gpt-oss" in spec.model:
        body["reasoning_effort"] = get_settings().eval_reasoning_effort
    return body


def _extract_json(content: str) -> dict:
    content = (content or "").strip()
    if content.startswith("```"):
        content = content.strip("`")
        content = content[content.find("{"):]
    start, end = content.find("{"), content.rfind("}")
    if start < 0 or end < start:
        raise json.JSONDecodeError("no JSON object in response", content, 0)
    return json.loads(content[start : end + 1])


def chat_json_chain(
    system: str,
    user: str,
    schema: type[T],
    validate: Callable[[T], None] | None = None,
    providers: list[ProviderSpec] | None = None,
    json_schema: dict | None = None,
) -> tuple[T, ProviderSpec]:
    """Return (validated object, provider used). `validate` may raise ValueError for semantic checks
    (e.g. wrong rubric keys); that counts as an invalid response and triggers a repair retry."""
    s = get_settings()
    specs = providers if providers is not None else evaluation_providers(s)
    attempts: list[str] = []
    if not specs:
        raise LLMChainFailed("No evaluation provider is configured (set EVAL_PROVIDER/EVAL_MODEL or GROQ_API_KEY/GROQ_MODEL).", attempts)

    for spec in specs:
        repair_note = ""
        with httpx.Client(transport=GroqService.default_transport, timeout=s.eval_timeout_s) as client:
            for attempt in range(1, s.eval_max_retries + 2):  # retries + one repair round
                msg_user = user + (f"\n\nYOUR PREVIOUS RESPONSE WAS INVALID: {repair_note}\nReturn corrected JSON only." if repair_note else "")
                try:
                    r = client.post(
                        f"{spec.base_url}/chat/completions",
                        json=_payload(spec, system, msg_user, json_schema),
                        headers={"Authorization": f"Bearer {spec.api_key}"},
                    )
                except (httpx.TimeoutException, httpx.TransportError) as e:
                    attempts.append(f"{spec.label}: {type(e).__name__}")
                    time.sleep(min(0.25 * attempt, 1.5))
                    continue
                if r.status_code == 429 or r.status_code >= 500:
                    attempts.append(f"{spec.label}: HTTP {r.status_code}")
                    # Free tiers rate-limit per minute; honour the provider's retry-after hint (bounded).
                    try:
                        wait = float(r.headers.get("retry-after", "0"))
                    except ValueError:
                        wait = 0.0
                    time.sleep(min(max(wait, 0.5 * attempt), s.eval_max_wait_s))
                    continue
                if r.status_code >= 400:
                    attempts.append(f"{spec.label}: HTTP {r.status_code} (request rejected; check model/key)")
                    break  # configuration problem: retrying the same provider will not help
                try:
                    body = r.json()
                    content = body["choices"][0]["message"]["content"]
                    obj = schema.model_validate(_extract_json(content))
                    if validate:
                        validate(obj)
                    log.info("llm structured ok provider=%s usage=%s", spec.label, body.get("usage"))
                    return obj, spec
                except (ValidationError, ValueError, KeyError, IndexError, TypeError) as e:
                    repair_note = str(e)[:600]
                    attempts.append(f"{spec.label}: invalid output ({type(e).__name__})")
                    log.warning("llm invalid structured output provider=%s attempt=%d: %s", spec.label, attempt, repair_note[:200])
    raise LLMChainFailed("All evaluation providers failed: " + "; ".join(attempts[-6:]), attempts)
