"""
관리자 전용 엔드포인트 인증 의존성.

파이프라인(trigger/progress/cleanup-logs/outcomes)은 관리자 전용 기능이며,
1) 중앙 `seedtick-auth` v1 서명 토큰(`AUTH_TOKEN_SECRET`)을 우선 허용하고
2) 기존 Supabase JWT + `user_profiles.is_admin` 경로도 하위 호환으로 유지한다.

- 토큰 없음/무효 → 401
- 관리자 아님 → 403
- Auth 시크릿·Supabase 모두 미설정 → 503 (fail-closed, 우회 불가)
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import math
import time
from typing import Annotated

import httpx
from fastapi import Depends, Header, HTTPException, status
from supabase import create_client

from app.config.settings import settings

logger = logging.getLogger("admin_auth")

AUTH_TOKEN_ISSUER = "seedtick-auth"
AUTH_TOKEN_PREFIX = "v1"
AUTH_TOKEN_VERSION = 1


def _decode_base64url(value: str) -> bytes | None:
    if not value:
        return None
    try:
        padded = value + "=" * ((4 - len(value) % 4) % 4)
        return base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception:
        return None


def verify_seedtick_auth_token(
    token: str,
    secret: str,
    now_sec: float | None = None,
) -> dict | None:
    """seedtick-auth v1 서명 토큰을 검증해 유효하면 payload dict를, 아니면 None을 반환한다."""
    clean_secret = (secret or "").strip()
    if not clean_secret or not token:
        return None

    parts = token.strip().split(".")
    if len(parts) != 3:
        return None
    prefix, payload_part, sig_part = parts
    if prefix != AUTH_TOKEN_PREFIX or not payload_part or not sig_part:
        return None

    provided_sig = _decode_base64url(sig_part)
    if provided_sig is None:
        return None
    expected_sig = hmac.new(
        clean_secret.encode(),
        f"{AUTH_TOKEN_PREFIX}.{payload_part}".encode(),
        hashlib.sha256,
    ).digest()
    if not hmac.compare_digest(provided_sig, expected_sig):
        return None

    payload_bytes = _decode_base64url(payload_part)
    if payload_bytes is None:
        return None
    try:
        payload = json.loads(payload_bytes.decode())
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None

    iss = payload.get("iss")
    ver = payload.get("ver")
    sub = payload.get("sub")
    iat = payload.get("iat")
    exp = payload.get("exp")
    if (
        iss != AUTH_TOKEN_ISSUER
        or ver != AUTH_TOKEN_VERSION
        or not isinstance(sub, str)
        or not sub.strip()
        or not isinstance(iat, (int, float))
        or isinstance(iat, bool)
        or not math.isfinite(iat)
        or not isinstance(exp, (int, float))
        or isinstance(exp, bool)
        or not math.isfinite(exp)
    ):
        return None

    current = time.time() if now_sec is None else now_sec
    if exp <= current:
        return None

    return {
        "iss": iss,
        "sub": sub.strip(),
        "iat": iat,
        "exp": exp,
        "ver": ver,
    }


def _auth_api_key() -> str:
    """Supabase Auth 요청에 쓸 apikey 헤더 값.

    anon 키가 없으면 이미 필수로 설정된 service role 키로 대체한다.
    (같은 Supabase 프로젝트 키이므로 /auth/v1/user apikey 헤더로 유효하다.)
    """
    return settings.SUPABASE_ANON_KEY or settings.SUPABASE_SERVICE_ROLE_KEY


def _supabase_admin_auth_configured() -> bool:
    return bool(
        settings.SUPABASE_URL
        and _auth_api_key()
        and settings.SUPABASE_SERVICE_ROLE_KEY
    )


def _admin_auth_configured() -> bool:
    return bool(settings.AUTH_TOKEN_SECRET.strip()) or _supabase_admin_auth_configured()


async def get_current_user(
    authorization: str | None = Header(default=None),
) -> dict:
    """Bearer 토큰(seedtick-auth v1 또는 Supabase JWT)을 검증하고 사용자 정보를 반환한다."""
    if not _admin_auth_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="관리자 인증 설정이 되어 있지 않습니다. (AUTH_TOKEN_SECRET 또는 SUPABASE_URL/SERVICE_ROLE_KEY)",
        )
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="로그인이 필요합니다. (Authorization Bearer 토큰 없음)",
        )
    token = authorization.removeprefix("Bearer ").strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="유효하지 않은 토큰입니다.",
        )

    # 1) 중앙 seedtick-auth v1 토큰 우선 검증
    if token.startswith(f"{AUTH_TOKEN_PREFIX}.") and settings.AUTH_TOKEN_SECRET.strip():
        payload = verify_seedtick_auth_token(token, settings.AUTH_TOKEN_SECRET)
        if payload is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Seedtick Auth 로그인이 만료되었거나 유효하지 않습니다.",
            )
        return {
            "id": f"seedtick-auth:{payload['sub']}",
            "sub": payload["sub"],
            "service": AUTH_TOKEN_ISSUER,
            "is_admin": True,
        }

    # 2) 하위 호환: Supabase JWT 검증
    if not _supabase_admin_auth_configured():
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="유효한 Seedtick Auth 토큰이 필요합니다.",
        )

    url = settings.SUPABASE_URL.rstrip("/") + "/auth/v1/user"
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            res = await client.get(
                url,
                headers={
                    "apikey": _auth_api_key(),
                    "Authorization": f"Bearer {token}",
                },
            )
    except Exception as e:
        logger.warning(f"[admin_auth] Supabase Auth 호출 실패: {e}")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="인증 서버 확인 중 오류가 발생했습니다.",
        ) from e

    if res.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="로그인이 만료되었거나 유효하지 않습니다.",
        )
    try:
        user = res.json()
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="인증 응답을 확인할 수 없습니다.",
        ) from None
    if not user or not user.get("id"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="유저 인증 실패",
        )
    return user


async def require_admin(user: Annotated[dict, Depends(get_current_user)]) -> dict:
    """seedtick-auth 관리자 토큰 또는 user_profiles.is_admin 플래그를 확인한다."""
    if user.get("service") and user.get("is_admin"):
        return user
    try:
        client = create_client(
            settings.SUPABASE_URL, settings.SUPABASE_SERVICE_ROLE_KEY
        )
        row = (
            client.table("user_profiles")
            .select("is_admin")
            .eq("id", user["id"])
            .maybe_single()
            .execute()
        )
    except Exception as e:
        logger.warning(f"[admin_auth] is_admin 조회 실패: {e}")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="관리자 확인 중 오류가 발생했습니다.",
        ) from e

    data = getattr(row, "data", None)
    if isinstance(data, list):
        data = data[0] if data else None
    if not isinstance(data, dict) or data.get("is_admin") is not True:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="관리자 권한이 필요합니다.",
        )
    return user
