"""무로그인 게임 세션 HMAC 서명 토큰.

서버가 게임 시작 시 상태를 서명해 클라이언트에 넘기고, 라운드 종료 때마다
갱신된 토큰을 돌려준다. 기록 등록 시 서명을 검증하므로 조작된 수익률은
저장되지 않고, game_id UNIQUE 제약과 함께 중복 등록도 막는다.

토큰은 서명만 하고 암호화하지 않는다(클라이언트가 상태를 읽어 화면에 쓴다).
비밀키는 TIMING_GAME_SECRET 환경변수로 교체할 수 있다.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import math
import time

from app.config.settings import settings

TOKEN_VERSION = 2
# v1 토큰으로 시작한 판도 배포 후 그대로 완주할 수 있도록 하위 호환한다.
SUPPORTED_TOKEN_VERSIONS = (1, 2)
TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60  # 30일
SIGNATURE_LENGTH = 32

# Level A 집계값. 서명되어 있으므로 클라이언트가 수익률·승률을 조작할 수 없다.
# v1 토큰에는 없을 수 있어 모두 선택 필드로 검증한다.
V2_INT_KEYS = (
    "min_capital", "peak_capital", "sum_win_hold_days", "sum_loss_hold_days",
    "pass_count", "pass_good_count", "pass_miss_count", "auto_close_count",
    "max_win_streak", "max_loss_streak", "cur_win_streak", "cur_loss_streak",
    "sum_wait_days", "pause_count", "play_duration_sec", "bet_streak",
)
V2_FLOAT_KEYS = ("sum_win_pct", "sum_loss_pct", "max_win_pct", "max_loss_pct", "mdd_pct")
V2_TEXT_KEYS = ("archetype", "client_id")


def _secret() -> bytes:
    return (settings.TIMING_GAME_SECRET or "timing-drill-game-token-v1").encode("utf-8")


def _encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode(text + padding)


def _signature(body: str) -> str:
    return hmac.new(_secret(), body.encode("ascii"), hashlib.sha256).hexdigest()[:SIGNATURE_LENGTH]


def issue_game_token(payload: dict) -> str:
    """상태 딕셔너리를 서명된 토큰 문자열로 만든다."""
    body = _encode(
        json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    )
    return f"{body}.{_signature(body)}"


def verify_game_token(token: str | None) -> dict | None:
    """서명·버전·만료·필수 필드를 검증하고 상태 딕셔너리를 돌려준다.

    실패하면 예외 대신 None을 반환해 API가 400으로 안내할 수 있게 한다.
    """
    if not token or not isinstance(token, str):
        return None
    try:
        body, signature = token.split(".", 1)
    except ValueError:
        return None
    if not hmac.compare_digest(signature, _signature(body)):
        return None
    try:
        payload = json.loads(_decode(body))
    except (ValueError, TypeError):
        return None
    if not isinstance(payload, dict):
        return None
    if payload.get("v") not in SUPPORTED_TOKEN_VERSIONS:
        return None
    expiry = payload.get("exp")
    if not isinstance(expiry, (int, float)) or expiry < time.time():
        return None
    if not isinstance(payload.get("gid"), str) or not payload["gid"]:
        return None
    if payload.get("years") not in (1, 3, 5, 10):
        return None
    if payload.get("mode") not in ("1s", "3s", "5s", "manual"):
        return None
    for key in ("initial", "capital", "target", "days", "rounds", "trades", "win_trades"):
        if not isinstance(payload.get(key), int) or payload[key] < 0:
            return None
    for key in V2_INT_KEYS:
        value = payload.get(key)
        if value is not None and (not isinstance(value, int) or isinstance(value, bool) or value < 0):
            return None
    for key in V2_FLOAT_KEYS:
        value = payload.get(key)
        if value is not None and (
            not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value)
        ):
            return None
    for key in V2_TEXT_KEYS:
        value = payload.get(key)
        if value is not None and (not isinstance(value, str) or len(value) > 64):
            return None
    return payload
