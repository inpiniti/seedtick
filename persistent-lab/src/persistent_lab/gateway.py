"""reportist-ai-gateway 클라이언트.

- `/v1/models`: 공개 카탈로그에서 최고 모델을 고른다 (`select_best_model`).
- `/v1/chat/completions`: OpenAI 호환 요청. `Authorization: Bearer <secret>`.
  * 호출 인자/설정에 모델이 명시되면 그 모델로 고정한다(다른 모델로 대체하지 않음).
  * 모델이 비어 있으면 `/v1/models`에서 최고 모델을 자동 선택하고,
    카탈로그 조회가 실패하면 `model`을 생략해 게이트웨이 자동 라우팅에 맡긴다.
  * 자동 선택 모델 호출이 실패하면 `model`을 생략한 게이트웨이 자동 호출을 한 번 더 시도한다.
"""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable, Mapping, Sequence
from typing import Any

import httpx

from persistent_lab.config import LabConfig
from persistent_lab.types import ChatResult, PersistentLabError

logger = logging.getLogger(__name__)

EXCLUDED_MODEL_TOKENS = (
    "toolcall",
    "tool-call",
    "guardrail",
    "content-safety",
    "tts",
    "transcribe",
    "whisper",
)
_RPD_QUOTA_RE = re.compile(r"([\d,]+)\s*RPD", re.IGNORECASE)
_RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504}
_ALLOWED_INPUT_MODALITIES = {"text", "image", "video", "application/pdf"}
_SNIPPET_LIMIT = 400


class GatewayError(PersistentLabError):
    """게이트웨이 호출/응답 오류."""


class GatewayResponseError(GatewayError):
    """응답은 받았으나 JSON 본문을 해석하지 못함."""


def normalize_gateway_url(raw: str | None) -> str:
    value = str(raw or "").strip().rstrip("/")
    if value.endswith("/v1/chat/completions"):
        value = value[: -len("/v1/chat/completions")].rstrip("/")
    elif value.endswith("/v1/models"):
        value = value[: -len("/v1/models")].rstrip("/")
    elif value.endswith("/v1"):
        value = value[: -len("/v1")].rstrip("/")
    return value


def daily_quota(description: object) -> int | None:
    if not isinstance(description, str):
        return None
    match = _RPD_QUOTA_RE.search(description)
    if not match:
        return None
    try:
        return int(match.group(1).replace(",", ""))
    except ValueError:
        return None


def is_chat_candidate(model: object) -> bool:
    """텍스트 채팅/연구에 쓸 수 있는 모델인가 (reportist-analyzer 감사 후보와 동일 규칙)."""
    if not isinstance(model, dict):
        return False
    model_id = model.get("id")
    if not isinstance(model_id, str) or not model_id.strip():
        return False
    if (
        model.get("isSpeechGenerationModel")
        or model.get("isTranscriptionModel")
        or model.get("isImageGenerationModel")
    ):
        return False
    outputs = model.get("outputModalities") or []
    if outputs and "text" not in outputs:
        return False
    inputs = model.get("inputModalities") or ["text"]
    if any(str(item).lower() not in _ALLOWED_INPUT_MODALITIES for item in inputs):
        return False
    lowered = model_id.lower()
    if any(token in lowered for token in EXCLUDED_MODEL_TOKENS):
        return False
    quota = daily_quota(model.get("description"))
    if quota is not None and quota < 1000:
        return False
    context = model.get("contextLength") or 0
    return not (0 < context < 8192)


def select_best_model(models: Sequence[Mapping[str, Any]] | None) -> str | None:
    """모델 목록에서 최고 성능 모델 id를 고른다.

    우선순위: 지능지수 → 구조화 출력 지원 → 컨텍스트 크기 → 최신성.
    지능지수가 있는 모델이 하나도 없으면 전체 후보에서 같은 기준으로 고르고,
    구조화 출력 지원 모델이 있으면 그 안에서만 고른다.
    """
    candidates = [dict(model) for model in (models or []) if is_chat_candidate(model)]
    if not candidates:
        return None
    indexed = [model for model in candidates if model.get("intelligenceIndex") is not None]
    pool = indexed or candidates
    structured = [model for model in pool if model.get("supportsStructuredOutput") is True]
    if structured:
        pool = structured

    def rank(model: Mapping[str, Any]) -> tuple:
        return (
            model.get("intelligenceIndex") or -1,
            model.get("supportsStructuredOutput") is True,
            model.get("contextLength") or 0,
            model.get("created") or 0,
        )

    return str(max(pool, key=rank)["id"])


def extract_json_object(text: str) -> dict[str, Any]:
    """LLM 응답 텍스트에서 첫 JSON 객체를 꺼낸다 (코드펜스/앞뒤 설명 허용)."""
    raw = str(text or "").strip().lstrip("\ufeff")
    if not raw:
        raise GatewayResponseError("빈 응답에서 JSON을 찾지 못했습니다")
    if raw.startswith("```"):
        lines = raw.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        raw = "\n".join(lines).strip()
    try:
        loaded = json.loads(raw)
        if isinstance(loaded, dict):
            return loaded
        raise GatewayResponseError("JSON 최상위 값이 객체가 아닙니다")
    except GatewayResponseError:
        raise
    except ValueError:
        pass
    decoder = json.JSONDecoder()
    for index, char in enumerate(raw):
        if char != "{":
            continue
        try:
            obj, _end = decoder.raw_decode(raw[index:])
        except ValueError:
            continue
        if isinstance(obj, dict):
            return obj
    raise GatewayResponseError("응답에서 JSON 객체를 파싱하지 못했습니다")


class GatewayClient:
    """reportist-ai-gateway 동기 클라이언트."""

    def __init__(
        self,
        config: LabConfig,
        *,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.config = config
        self.base_url = normalize_gateway_url(config.gateway_url)
        self.secret = config.gateway_secret
        self.pinned_model = config.gateway_model.strip() if config.gateway_model else None
        self._sleep = sleep
        self._clock = clock
        self._selected_model: str | None = None
        self._selected_at: float = 0.0
        self._client = httpx.Client(
            timeout=config.gateway_timeout_s,
            transport=transport,
            follow_redirects=True,
        )

    def close(self) -> None:
        self._client.close()

    def __enter__(self) -> GatewayClient:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def _require_base_url(self) -> str:
        if not self.base_url:
            raise GatewayError("AI_GATEWAY_URL/PERSISTENT_LAB_GATEWAY_URL이 비어 있습니다")
        return self.base_url

    def _headers(self) -> dict[str, str]:
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "X-Output-Language": self.config.output_language,
            "X-Text-Only-Models": "1",
        }
        if self.secret:
            headers["Authorization"] = f"Bearer {self.secret}"
        return headers

    def list_models(self) -> list[dict[str, Any]]:
        """`/v1/models` 모델 목록. 실패 시 GatewayError."""
        base = self._require_base_url()
        try:
            response = self._client.get(f"{base}/v1/models", headers=self._headers())
            response.raise_for_status()
            data = response.json()
        except httpx.HTTPError as exc:
            raise GatewayError(f"모델 목록 조회 실패: {exc}") from exc
        except ValueError as exc:
            raise GatewayError(f"모델 목록 JSON 파싱 실패: {exc}") from exc
        if isinstance(data, dict):
            items = data.get("data") or []
            return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []
        if isinstance(data, list):
            return [item for item in data if isinstance(item, dict)]
        return []

    def select_best_model(self, *, force_refresh: bool = False) -> str | None:
        """고정 모델이 있으면 그것, 없으면 `/v1/models` 최고 모델 (캐시 사용)."""
        if self.pinned_model:
            return self.pinned_model
        now = self._clock()
        if (
            not force_refresh
            and self._selected_model
            and now - self._selected_at < self.config.model_cache_ttl_s
        ):
            return self._selected_model
        chosen = select_best_model(self.list_models())
        self._selected_at = now
        if chosen:
            self._selected_model = chosen
        return chosen

    def _post_with_retries(self, payload: dict[str, Any]) -> ChatResult:
        base = self._require_base_url()
        url = f"{base}/v1/chat/completions"
        headers = self._headers()
        attempts = max(int(self.config.gateway_retries), 0) + 1
        last_error: Exception | None = None
        for attempt in range(attempts):
            try:
                response = self._client.post(url, json=payload, headers=headers)
            except httpx.HTTPError as exc:
                last_error = GatewayError(f"게이트웨이 요청 실패: {exc}")
                if attempt + 1 < attempts:
                    self._sleep(self.config.gateway_retry_backoff_s * (2**attempt))
                    continue
                raise last_error from exc
            status = response.status_code
            if status in _RETRYABLE_STATUS:
                snippet = response.text[:_SNIPPET_LIMIT]
                last_error = GatewayError(f"게이트웨이 {status} 오류: {snippet}")
                if attempt + 1 < attempts:
                    self._sleep(self.config.gateway_retry_backoff_s * (2**attempt))
                    continue
                raise last_error
            if status >= 400:
                snippet = response.text[:_SNIPPET_LIMIT]
                raise GatewayError(f"게이트웨이 {status} 오류: {snippet}")
            try:
                data = response.json()
            except ValueError as exc:
                raise GatewayResponseError(f"채팅 응답 JSON 파싱 실패: {exc}") from exc
            if not isinstance(data, dict):
                raise GatewayResponseError("채팅 응답 최상위가 객체가 아닙니다")
            choices = data.get("choices")
            if not isinstance(choices, list) or not choices:
                error_obj = data.get("error")
                raise GatewayError(f"게이트웨이 응답에 choices가 없습니다: {error_obj or data}")
            first = choices[0] if isinstance(choices[0], dict) else {}
            message = first.get("message") if isinstance(first.get("message"), dict) else {}
            content = message.get("content")
            if isinstance(content, list):
                content = "".join(
                    str(part.get("text", "")) if isinstance(part, dict) else str(part)
                    for part in content
                )
            if not isinstance(content, str) or not content.strip():
                raise GatewayResponseError("게이트웨이 응답 content가 비어 있습니다")
            response_model = response.headers.get("x-gateway-model") or data.get("model")
            return ChatResult(
                content=content,
                requested_model=payload.get("model"),
                response_model=str(response_model) if response_model else None,
                auto_selected="model" not in payload,
                fallback_used=False,
                usage=data.get("usage") if isinstance(data.get("usage"), dict) else {},
            )
        raise last_error or GatewayError("게이트웨이 요청 실패")

    def chat_completion(
        self,
        messages: Sequence[Mapping[str, Any]],
        *,
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 2048,
        response_format: dict[str, Any] | None = None,
    ) -> ChatResult:
        """채팅 완성 호출.

        - `model` 인자나 config의 고정 모델이 있으면 그 모델을 payload에 넣어 고정한다.
        - 없으면 `/v1/models` 최고 모델을 자동 선택한다. 카탈로그 조회 실패 시
          `model`을 생략해 게이트웨이 자동 라우팅으로 보낸다.
        - 자동 선택 모델이 실패하면 `model` 생략(게이트웨이 자동)으로 한 번 폴백한다.
        - 명시 고정 모델 실패 시 다른 모델로 바꾸지 않는다.
        """
        explicit = model.strip() if isinstance(model, str) and model.strip() else None
        requested: str | None = None
        auto_mode = False
        if explicit:
            requested = explicit
        elif self.pinned_model:
            requested = self.pinned_model
        else:
            auto_mode = True
            try:
                requested = self.select_best_model()
            except GatewayError as exc:
                logger.warning("모델 카탈로그 조회 실패, 게이트웨이 자동 라우팅으로 진행: %s", exc)
                requested = None
        payload: dict[str, Any] = {
            "messages": [dict(message) for message in messages],
            "temperature": float(temperature),
            "max_tokens": int(max_tokens),
            "stream": False,
        }
        if response_format is not None:
            payload["response_format"] = response_format
        if requested:
            payload["model"] = requested

        try:
            result = self._post_with_retries(payload)
            if auto_mode:
                result.auto_selected = True
            return result
        except GatewayResponseError:
            raise
        except GatewayError:
            if not auto_mode or not requested:
                raise
            logger.warning("자동 선택 모델(%s) 호출 실패, 게이트웨이 자동 라우팅으로 폴백", requested)
            fallback_payload = {key: value for key, value in payload.items() if key != "model"}
            fallback = self._post_with_retries(fallback_payload)
            fallback.requested_model = None
            fallback.auto_selected = True
            fallback.fallback_used = True
            return fallback

    def chat_json(
        self,
        messages: Sequence[Mapping[str, Any]],
        *,
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 2048,
    ) -> tuple[dict[str, Any], ChatResult]:
        result = self.chat_completion(
            messages,
            model=model,
            temperature=temperature,
            max_tokens=max_tokens,
            response_format={"type": "json_object"},
        )
        return extract_json_object(result.content), result
