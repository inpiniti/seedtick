"""타이밍 드릴 개발자 피드백 발송 (Resend 이메일 + Discord 알림).

브라우저 번들에 메일 키를 넣지 않도록 analyzer가 발송을 대신한다.
외부 호출은 httpx 하나만 쓰고, 키가 없으면 조용히 건너뛴다.
"""

from __future__ import annotations

import json
import logging
import time
from collections import defaultdict, deque

import httpx
from fastapi import HTTPException

from app.config.settings import settings
from app.domains.error_log.notifiers.discord import DiscordNotifier
from app.domains.timing.models import FeedbackRequest

logger = logging.getLogger("timing_feedback")

RESEND_URL = "https://api.resend.com/emails"
RATE_LIMIT_WINDOW_SEC = 600
RATE_LIMIT_MAX = 5
_hits: dict[str, deque[float]] = defaultdict(deque)

TYPE_LABEL = {"bug": "버그 제보", "idea": "개선 제안", "other": "기타 의견"}


def check_rate_limit(client_ip: str) -> None:
    """IP당 10분에 5건까지만 받는다. 메일 발송 전에 호출한다."""

    now = time.monotonic()
    bucket = _hits[client_ip]
    while bucket and now - bucket[0] > RATE_LIMIT_WINDOW_SEC:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_MAX:
        raise HTTPException(
            status_code=429,
            detail="피드백을 많이 보내주셨어요. 10분 뒤에 다시 보내주세요.",
        )
    bucket.append(now)


def _context_lines(context: dict[str, str | int | float | bool | None]) -> str:
    keys = (
        ("phase", "화면"),
        ("years", "기간"),
        ("mode", "속도"),
        ("round_id", "라운드"),
        ("viewport", "화면 크기"),
    )
    lines = [
        f"{label}: {context[key]}"
        for key, label in keys
        if context.get(key) not in (None, "")
    ]
    return "\n".join(f"- {line}" for line in lines)


def _resend_error_detail(status_code: int, text: str) -> str:
    """Resend 거부 사유를 짧게 요약한다. 응답에 키나 헤더는 절대 포함하지 않는다."""

    reason = ""
    try:
        data = json.loads(text)
        if isinstance(data, dict):
            for key in ("message", "error", "detail"):
                value = data.get(key)
                if isinstance(value, str) and value:
                    reason = value[:120]
                    break
    except (ValueError, TypeError):
        pass
    parts = ["메일을 보내지 못했어요.", f"Resend 응답 {status_code}"]
    if reason:
        parts.append(reason)
    return " / ".join(parts)


def _build_body(payload: FeedbackRequest) -> str:
    parts = [
        f"유형: {TYPE_LABEL.get(payload.type, payload.type)}",
        f"닉네임: {payload.nickname or '미입력'}",
        f"답장 이메일: {payload.email or '미입력'}",
        "",
        payload.message.strip(),
    ]
    context = _context_lines(payload.context)
    if context:
        parts += ["", "[진단 정보]", context]
    return "\n".join(parts)


async def send_feedback(payload: FeedbackRequest) -> bool:
    """Resend로 메일을 보내고 Discord에도 알린다. 메일 전송 성공 여부를 돌려준다."""

    subject = f"[타이밍 드릴] {TYPE_LABEL.get(payload.type, payload.type)}"
    body = _build_body(payload)
    delivered = False

    if settings.RESEND_API_KEY:
        message: dict[str, object] = {
            "from": settings.TIMING_FEEDBACK_FROM_EMAIL,
            "to": [settings.TIMING_FEEDBACK_TO_EMAIL],
            "subject": subject,
            "text": body,
        }
        if payload.email:
            message["reply_to"] = payload.email
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.post(
                    RESEND_URL,
                    headers={"Authorization": f"Bearer {settings.RESEND_API_KEY}"},
                    json=message,
                )
            if response.status_code >= 400:
                logger.error(
                    "[TimingFeedback] Resend 응답 %s: %s",
                    response.status_code,
                    response.text[:300],
                )
                raise HTTPException(
                    status_code=502,
                    detail=_resend_error_detail(response.status_code, response.text),
                )
            delivered = True
        except HTTPException:
            raise
        except Exception as exc:
            logger.error("[TimingFeedback] Resend 전송 실패: %s", exc)
            raise HTTPException(
                status_code=502,
                detail="메일을 보내지 못했어요. 잠시 뒤에 다시 시도해 주세요.",
            ) from exc
    else:
        logger.warning("[TimingFeedback] RESEND_API_KEY가 없어 메일 발송을 건너뛰었어요: %s", subject)

    if settings.DISCORD_WEBHOOK_URL:
        try:
            await DiscordNotifier().send_message(f"**{subject}**\n{body[:1200]}")
        except Exception as exc:
            # 알림 실패는 피드백 접수 자체를 망치지 않는다.
            logger.warning("[TimingFeedback] Discord 알림 실패: %s", exc)

    return delivered
