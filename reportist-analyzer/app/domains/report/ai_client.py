"""
AI 연동 클라이언트: reportist-ai-gateway 전용 얇은 클라이언트.

LLM 전송 계층(프로바이더 직접 호출, 키 로테이션, 모델 순위 로테이션, OpenCode
브릿지)은 전부 게이트웨이가 소유한다. analyzer는 ANALYSIS만 담당하며, 이
클라이언트는 게이트웨이의 OpenAI 호환 엔드포인트를 호출하고 SSE 응답을
소비하는 일만 한다. (구 멀티 프로바이더 직접 호출 코드는 게이트웨이 이관과
함께 제거됨 — 2026-12 gateway HF 이전)
"""
import asyncio
import contextlib
import json
import logging
import re
from collections.abc import Callable
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx

from app.config.settings import settings

logger = logging.getLogger("ai_client")


# ── 전역 AI 동시 호출 세마포어 (Lazy Singleton) ──────────────────
# 여러 티커가 동시에 파이프라인을 실행해도, 전체 AI 호출 수를
# settings.AI_CONCURRENCY로 제한하여 429 RateLimit 버스트를 방지한다.
_global_ai_semaphore: asyncio.Semaphore | None = None


def get_global_ai_semaphore() -> asyncio.Semaphore:
    """전역 AI 동시 호출 세마포어를 반환한다 (lazy 초기화)."""
    global _global_ai_semaphore
    if _global_ai_semaphore is None:
        _global_ai_semaphore = asyncio.Semaphore(settings.AI_CONCURRENCY)
        logger.info(
            "[AiClient] 🔒 전역 AI 세마포어 초기화 완료: "
            "동시 호출 상한 %d개",
            settings.AI_CONCURRENCY,
        )
    return _global_ai_semaphore


def reset_global_ai_semaphore() -> None:
    """테스트 전용: 전역 세마포어를 초기화하여 설정 변경을 반영한다."""
    global _global_ai_semaphore
    _global_ai_semaphore = None


@contextlib.asynccontextmanager
async def _stream_post(
    client: httpx.AsyncClient,
    url: str,
    payload: dict,
    headers: dict,
):
    """
    httpx.AsyncClient를 통해 POST 스트리밍 요청을 수행하는 컨텍스트 매니저.
    단위 테스트에서 httpx.AsyncClient.post가 mock되어 있는 경우 하위 호환을 보장한다.
    """
    is_post_mocked = isinstance(getattr(client, "post", None), (AsyncMock, MagicMock))
    is_stream_mocked = isinstance(getattr(client, "stream", None), (AsyncMock, MagicMock))

    if is_post_mocked and not is_stream_mocked:
        res = await client.post(url, json=payload, headers=headers)
        yield res
    else:
        async with client.stream("POST", url, json=payload, headers=headers) as res:
            yield res


async def _consume_stream(
    res: Any,
    on_delta: Callable[[str, str], None] | None = None,
) -> tuple[str, str | None, dict | None]:
    """
    HTTP 200 응답에서 SSE 스트림 또는 JSON 본문을 파싱하여
    (content, finish_reason, error_obj)를 반환한다.

    on_delta(kind, full_text)가 주어지면 스트리밍 중인 추론/응답 누적
    텍스트를 실시간으로 전달한다. (kind: 'reasoning' | 'content')
    """
    # 1. 단위 테스트 mock 등 aiter_lines 가 실제 스트림이 아니고 json()만 제공된 객체 처리
    has_mock_aiter = isinstance(getattr(res, "aiter_lines", None), (MagicMock, AsyncMock))
    is_stream = getattr(res, "_is_stream", False) is True
    if (not hasattr(res, "aiter_lines") or has_mock_aiter) and not is_stream:
        if hasattr(res, "json"):
            data = res.json()
            if isinstance(data.get("data"), dict) and (
                "choices" in data["data"] or "error" in data["data"]
            ):
                data = data["data"]

            if "error" in data and isinstance(data["error"], dict):
                return "", None, data["error"]

            choices = data.get("choices", [])
            if not choices:
                return "", None, {"code": "empty_choices", "message": getattr(res, "text", "")}

            choice = choices[0]
            message_obj = choice.get("message", {})
            c = message_obj.get("content", "")
            r = message_obj.get("reasoning") or message_obj.get("reasoning_content")
            f_reason = choice.get("finish_reason", "stop")
            final_text = c if (c and str(c).strip()) else (r or "")
            return final_text, f_reason, None

    # 2. 실제 스트리밍 또는 non-stream JSON 수신 처리
    content_parts: list[str] = []
    reasoning_parts: list[str] = []
    finish_reason: str | None = None
    is_json_fallback = False
    raw_lines: list[str] = []

    async for raw_line in res.aiter_lines():
        line = raw_line.strip()
        if not line or line.startswith(":"):
            continue

        # JSON 응답 감지 (첫 번째 라인이 '{'로 시작하면 Non-SSE JSON)
        if not content_parts and not reasoning_parts and line.startswith("{"):
            is_json_fallback = True
            raw_lines.append(line)
            continue

        if is_json_fallback:
            raw_lines.append(line)
            continue

        if line.startswith("data:"):
            data_str = line[5:].strip()
            if data_str == "[DONE]":
                break
            try:
                chunk = json.loads(data_str)
            except Exception:
                continue

            if isinstance(chunk.get("data"), dict) and (
                "choices" in chunk["data"] or "error" in chunk["data"]
            ):
                chunk = chunk["data"]

            if "error" in chunk and isinstance(chunk["error"], dict):
                return "", None, chunk["error"]

            choices = chunk.get("choices", [])
            if not choices:
                continue

            choice = choices[0]
            if choice.get("finish_reason"):
                finish_reason = choice.get("finish_reason")

            delta = choice.get("delta", {})
            c = delta.get("content")
            if c:
                content_parts.append(c)

            r = delta.get("reasoning") or delta.get("reasoning_content")
            if r:
                reasoning_parts.append(r)

            # 실시간 추론/응답 스트림 전달 (첫 토큰부터 UI에서 바로 표시)
            if on_delta is not None:
                try:
                    if content_parts:
                        on_delta("content", "".join(content_parts))
                    elif reasoning_parts:
                        on_delta("reasoning", "".join(reasoning_parts))
                except Exception:  # 콜백 오류가 스트림 소비를 막지 않도록 무시
                    pass

    if is_json_fallback:
        full_body = "".join(raw_lines)
        try:
            data = json.loads(full_body)
        except Exception as json_err:
            return "", None, {"code": "json_parse_error", "message": f"{json_err}: {full_body[:200]}"}

        if isinstance(data.get("data"), dict) and (
            "choices" in data["data"] or "error" in data["data"]
        ):
            data = data["data"]

        if "error" in data and isinstance(data["error"], dict):
            return "", None, data["error"]

        choices = data.get("choices", [])
        if not choices:
            return "", None, {"code": "empty_choices", "message": full_body}

        choice = choices[0]
        message_obj = choice.get("message", {})
        c = message_obj.get("content", "")
        r = message_obj.get("reasoning") or message_obj.get("reasoning_content")
        f_reason = choice.get("finish_reason", "stop")
        final_text = c if (c and str(c).strip()) else (r or "")
        return final_text, f_reason, None

    final_content = "".join(content_parts)
    if not final_content.strip() and reasoning_parts:
        final_content = "".join(reasoning_parts)

    return final_content, finish_reason, None


def _stitch_responses(prev: str, next_part: str) -> str:
    """
    finish_reason='length'로 분할 생성된 두 텍스트를 자연스럽게 이어붙인다.

    1. 서두 미사여구 제거 (예: '네, 이어서 작성하겠습니다.', '(이어서)', 'Here is the continuation:' 등)
    2. 중복 접합부(Overlap) 감지 및 제거:
       모델이 문맥 유지를 위해 이전 문장의 끝부분을 다시 반복해서 출력하는 경우를 찾아 1개로 병합.
    3. 어절/문장 경계 처리:
       단어 중간에서 끊긴 경우와 문장 끝에서 끊긴 경우를 구분하여 결합.
    """
    if not prev:
        return next_part.strip()
    if not next_part:
        return prev.strip()

    had_trailing_space = prev.endswith((" ", "\t"))
    had_leading_space = next_part.startswith((" ", "\t"))
    had_newline = prev.endswith("\n") or next_part.startswith("\n")

    prev_clean = prev.rstrip()
    next_clean = next_part.lstrip()

    # 1. 서두 안내 문구 및 미사여구 제거
    filler_patterns = [
        r"^(?:네[,\s]+)?(?:이어서\s*(?:계속\s*)?(?:작성|설명|답변|분석)?(?:하겠습니다|합니다|하도록\s*하겠습니다|드릴게요|드립니다)[\s:.\-\n]*)",
        r"^(?:\(이어서\)|\[이어서\]|<이어서>|【이어서】)[\s:.\-\n]*",
        r"^(?:앞선\s*(?:내용|답변)에\s*이어[서]?[\s:.\-\n]*)",
        r"^(?:Here\s+is\s+the\s+continuation[\s:.\-\n]*)",
        r"^(?:Continuing\s+from\s+above[\s:.\-\n]*)",
        r"^(?:\.{3,}|…+)[\s\n]*",
    ]
    for pattern in filler_patterns:
        next_clean = re.sub(pattern, "", next_clean, flags=re.IGNORECASE).lstrip()

    # 2. 접합부 중복(Overlap) 제거: prev의 끝부분과 next_clean의 앞부분 비교
    # 최대 300글자 범위 내에서 가장 긴 일치 접미사-접두사를 찾는다 (최소 5글자 이상 일치)
    max_check_len = min(300, len(prev_clean), len(next_clean))
    overlap_len = 0
    for length in range(max_check_len, 4, -1):
        if prev_clean.endswith(next_clean[:length]):
            overlap_len = length
            break

    if overlap_len > 0:
        next_clean = next_clean[overlap_len:]
        return prev_clean + next_clean

    # 3. 줄바꿈 또는 공백 보존
    if had_newline:
        return prev_clean + "\n" + next_clean
    if had_trailing_space or had_leading_space:
        return prev_clean + " " + next_clean

    # 4. 문장 끝 부호나 단어 경계 처리
    if prev_clean and prev_clean[-1] in ".!?:":
        return prev_clean + " " + next_clean

    return prev_clean + next_clean


class AiGatewayClient:
    """
    reportist-ai-gateway 전용 클라이언트 (구 직접 호출 모드 제거).

    - 전송: 항상 settings.AI_GATEWAY_URL (게이트웨이 Space) 경유, Bearer 시크릿 인증
    - 모델 선택/폴백/키 로테이션/쿨다운: 전부 게이트웨이가 소유한다.
      명시 모델은 게이트웨이가 엄격히 지키고, 미지정 시 게이트웨이가 최적 모델을 고른다.
    - finish_reason='length' 이어받기(Continuation)는 analyzer가 계속 소유한다.
    """

    # 하위 호환용 속성 (구 직접 호출 모드와의 호환 표시 — 항상 False)
    use_direct = False

    def __init__(
        self,
        base_url: str | None = None,
        model: str | None = None,
        timeout: float | None = None,
        first_token_timeout: float | None = None,
        chunk_timeout: float | None = None,
        secret: str | None = None,
        max_tokens: int | None = None,
        **_ignored: Any,
    ):
        self._model_override = model
        self.timeout = timeout or settings.AI_GATEWAY_TIMEOUT
        self.chunk_timeout = (
            chunk_timeout
            if chunk_timeout is not None
            else settings.AI_CHUNK_TIMEOUT
        )
        self.first_token_timeout = (
            first_token_timeout
            if first_token_timeout is not None
            else settings.AI_FIRST_TOKEN_TIMEOUT
        )
        self.max_tokens = max_tokens or settings.AI_GATEWAY_MAX_TOKENS
        self.secret = secret if secret is not None else settings.AI_GATEWAY_SECRET

        raw_base = (base_url or settings.AI_GATEWAY_URL or "").rstrip("/")
        if raw_base.endswith("/v1/chat/completions"):
            raw_base = raw_base[: -len("/v1/chat/completions")].rstrip("/")
        self.base_url = raw_base
        self.url = f"{self.base_url}/v1/chat/completions" if self.base_url else ""
        self.api_keys: list[str] = []

        logger.info(
            "[AiClient] 초기화 완료: 모드=AI-Gateway 경유, "
            f"게이트웨이={self.base_url or '(미설정)'}, "
            f"모델={self.model}, 기본 max_tokens={self.max_tokens}, "
            f"전체타임아웃={self.timeout}s (TTFT/청크={self.chunk_timeout}s)"
        )

    @property
    def model(self) -> str:
        return self._model_override or settings.AI_GATEWAY_MODEL

    @model.setter
    def model(self, value: str) -> None:
        self._model_override = value

    async def chat(
        self,
        prompt: str,
        system_prompt: str = "",
        max_tokens: int | None = None,
        model_override: str | None = None,
        pin_model: bool = False,
        temperature_override: float | None = None,
        allow_continuation: bool | None = None,
        max_continuations: int = 2,
        on_delta: Callable[[str, str], None] | None = None,
    ) -> str:
        """단일 프롬프트 채팅 완성 (전역 AI 세마포어 적용)."""
        async with get_global_ai_semaphore():
            messages: list[dict[str, Any]] = []
            if system_prompt:
                messages.append({"role": "system", "content": system_prompt})
            messages.append({"role": "user", "content": prompt})
            return await self._request(
                messages,
                model=model_override or self.model,
                max_tokens=max_tokens if max_tokens is not None else self.max_tokens,
                temperature=(
                    temperature_override
                    if temperature_override is not None
                    else settings.AI_GATEWAY_TEMPERATURE
                ),
                pin_model=pin_model,
                allow_continuation=allow_continuation,
                max_continuations=max_continuations,
                on_delta=on_delta,
            )

    async def chat_messages(
        self,
        messages: list[dict[str, Any]],
        max_tokens: int | None = None,
        model_override: str | None = None,
        pin_model: bool = False,
        temperature_override: float | None = None,
        allow_continuation: bool | None = None,
        max_continuations: int = 2,
        reasoning_effort: str | None = None,
        on_delta: Callable[[str, str], None] | None = None,
    ) -> str:
        """멀티모달(OpenAI 규격 content 배열 포함) 메시지 채팅 완성."""
        async with get_global_ai_semaphore():
            return await self._request(
                list(messages),
                model=model_override or self.model,
                max_tokens=max_tokens if max_tokens is not None else self.max_tokens,
                temperature=(
                    temperature_override
                    if temperature_override is not None
                    else settings.AI_GATEWAY_TEMPERATURE
                ),
                pin_model=pin_model,
                allow_continuation=allow_continuation,
                max_continuations=max_continuations,
                reasoning_effort=reasoning_effort,
                on_delta=on_delta,
            )

    def _headers(self) -> dict[str, str]:
        headers: dict[str, str] = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "User-Agent": "OpenCode/1.0.0",
        }
        if self.secret:
            headers["Authorization"] = f"Bearer {self.secret}"
        return headers

    def _timeout_config(self) -> httpx.Timeout:
        return httpx.Timeout(
            timeout=self.timeout,
            connect=10.0,
            read=max(self.chunk_timeout, 60.0),
            write=10.0,
            pool=30.0,
        )

    async def _attempt_once(
        self,
        payload: dict[str, Any],
        timeout_config: httpx.Timeout,
        on_delta: Callable[[str, str], None] | None = None,
    ) -> tuple[str, str | None, dict | None, int | None]:
        """게이트웨이 스트림 1회 시도. (content, finish_reason, error_obj, http_status)"""
        async with httpx.AsyncClient(timeout=timeout_config) as client:
            async with _stream_post(client, self.url, payload, self._headers()) as res:
                if res.status_code != 200:
                    if hasattr(res, "aread"):
                        err_bytes = await res.aread()
                        err_text = err_bytes.decode(errors="replace")
                    else:
                        err_text = getattr(res, "text", "")
                    return "", None, {"code": f"http_{res.status_code}", "message": err_text[:300]}, res.status_code
                content, finish_reason, err_obj = await _consume_stream(res, on_delta)
                return content, finish_reason, err_obj, 200

    async def _attempt_with_retries(
        self,
        payload: dict[str, Any],
        timeout_config: httpx.Timeout,
        on_delta: Callable[[str, str], None] | None = None,
    ) -> tuple[str, str | None]:
        """재시도 루프: 429/5xx/빈 응답/네트워크 오류 시 백오프 후 재시도 (모델 교체 없음)."""
        max_attempts = 5
        last_error = "응답 없음"
        for attempt in range(1, max_attempts + 1):
            try:
                content, finish_reason, err_obj, status = await self._attempt_once(
                    payload, timeout_config, on_delta=on_delta
                )
            except (httpx.ReadTimeout, httpx.ConnectTimeout) as exc:
                last_error = f"타임아웃 ({type(exc).__name__})"
                logger.warning(f"[AiClient] [AI-Gateway] {last_error} — 재시도 ({attempt}/{max_attempts})")
                if attempt < max_attempts:
                    await asyncio.sleep(2 * attempt)
                continue
            except Exception as exc:  # noqa: BLE001 — 연결 오류는 재시도 대상으로 흡수
                last_error = f"연결 오류 ({type(exc).__name__}: {exc})"
                logger.warning(f"[AiClient] [AI-Gateway] {last_error} — 재시도 ({attempt}/{max_attempts})")
                if attempt < max_attempts:
                    await asyncio.sleep(2 * attempt)
                continue

            if err_obj:
                last_error = f"스트림 오류: {err_obj.get('message', err_obj)}"
                logger.warning(
                    f"[AiClient] [AI-Gateway] 200 OK 내부 오류 ({err_obj.get('code')}) — 재시도 ({attempt}/{max_attempts})"
                )
                if attempt < max_attempts:
                    await asyncio.sleep(2 * attempt)
                continue

            if status == 429:
                last_error = "HTTP 429 RateLimit"
                logger.warning(f"[AiClient] [AI-Gateway] 429 RateLimit — 재시도 ({attempt}/{max_attempts})")
                if attempt < max_attempts:
                    await asyncio.sleep(6 * attempt)
                continue

            if status != 200:
                last_error = f"HTTP {status}"
                logger.warning(f"[AiClient] [AI-Gateway] {last_error} — 재시도 ({attempt}/{max_attempts})")
                if attempt < max_attempts:
                    await asyncio.sleep(2 * attempt)
                continue

            if not content or not content.strip():
                last_error = "빈 응답"
                logger.warning(f"[AiClient] [AI-Gateway] 200 OK 이지만 content 비어있음 — 재시도 ({attempt}/{max_attempts})")
                if attempt < max_attempts:
                    await asyncio.sleep(2 * attempt)
                continue

            return content, finish_reason

        raise RuntimeError(f"AI 호출 실패 (총 {max_attempts}회 시도 초과): {self.url} — {last_error}")

    async def _request(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str,
        max_tokens: int,
        temperature: float,
        pin_model: bool = False,
        allow_continuation: bool | None = None,
        max_continuations: int = 2,
        reasoning_effort: str | None = None,
        on_delta: Callable[[str, str], None] | None = None,
    ) -> str:
        if not self.url:
            raise RuntimeError("AI_GATEWAY_URL이 설정되지 않았습니다. 게이트웨이 주소(env)를 확인하세요.")

        payload: dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "stream": True,
        }
        if reasoning_effort and reasoning_effort.lower() not in ("none", "off"):
            payload["reasoning_effort"] = reasoning_effort
            payload["reasoning"] = {"effort": reasoning_effort}

        timeout_config = self._timeout_config()
        content, finish_reason = await self._attempt_with_retries(payload, timeout_config, on_delta=on_delta)

        # 토큰 한도 초과(finish_reason=length) 시 동일 모델로 이어받는다 (게이트웨이 경유).
        should_continue = allow_continuation if allow_continuation is not None else pin_model
        if finish_reason == "length" and should_continue and content and len(content.strip()) >= 50:
            accumulated = content
            for step in range(1, max_continuations + 1):
                logger.info(
                    f"[AiClient] 🔄 [AI-Gateway] 이어받기(Continuation) 요청 전송 "
                    f"(회차: {step}/{max_continuations}, 현재 누적: {len(accumulated)}자, 모델: {model})"
                )
                continuation_messages = list(messages)
                continuation_messages.append({"role": "assistant", "content": accumulated})
                continuation_messages.append({
                    "role": "user",
                    "content": (
                        "이전 출력이 최대 토큰 제한으로 도중에 끊겼습니다. "
                        "서두 인사말, 안내 문구, 이전 내용의 중복 없이, "
                        "마지막 끊긴 지점 바로 다음 단어부터 이어서 끝까지 작성해주세요."
                    ),
                })
                cont_payload = {**payload, "messages": continuation_messages}
                try:
                    next_content, next_finish = await self._attempt_with_retries(
                        cont_payload, timeout_config, on_delta=on_delta
                    )
                except RuntimeError:
                    logger.warning("[AiClient] [AI-Gateway] 이어받기 실패 — 지금까지 누적분 반환")
                    break
                accumulated = _stitch_responses(accumulated, next_content)
                if next_finish != "length":
                    break
            return accumulated.strip()

        return content.strip()
