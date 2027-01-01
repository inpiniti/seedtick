"""seedtick-auth v1 토큰 기반 관리자 인증 의존성 단위 테스트."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time

import pytest
from fastapi import HTTPException

from app.api.deps import get_current_user, require_admin, verify_seedtick_auth_token
from app.config.settings import settings

TEST_SECRET = "shared-seedtick-auth-secret"


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _sign_token(
    sub: str = "admin",
    secret: str = TEST_SECRET,
    exp: int | None = None,
    iat: int | None = None,
) -> str:
    now = int(time.time())
    payload = {
        "iss": "seedtick-auth",
        "sub": sub,
        "iat": now - 10 if iat is None else iat,
        "exp": now + 3600 if exp is None else exp,
        "ver": 1,
    }
    payload_part = _b64url(json.dumps(payload, separators=(",", ":")).encode())
    sig = hmac.new(
        secret.encode(),
        f"v1.{payload_part}".encode(),
        hashlib.sha256,
    ).digest()
    return f"v1.{payload_part}.{_b64url(sig)}"


def test_verify_seedtick_auth_token_valid_and_invalid():
    token = _sign_token(sub="owner", iat=1000, exp=2000)
    verified = verify_seedtick_auth_token(token, TEST_SECRET, now_sec=1500)
    assert verified is not None
    assert verified["sub"] == "owner"

    assert verify_seedtick_auth_token(token, TEST_SECRET, now_sec=2000) is None
    assert verify_seedtick_auth_token(token, "wrong-secret", now_sec=1500) is None
    assert verify_seedtick_auth_token("v1.forged.sig", TEST_SECRET, now_sec=1500) is None


@pytest.mark.asyncio
async def test_require_admin_accepts_seedtick_auth_without_supabase(monkeypatch):
    monkeypatch.setattr(settings, "AUTH_TOKEN_SECRET", TEST_SECRET)
    monkeypatch.setattr(settings, "SUPABASE_URL", "")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "")
    monkeypatch.setattr(settings, "SUPABASE_ANON_KEY", "")

    token = _sign_token(sub="owner")
    user = await get_current_user(authorization=f"Bearer {token}")
    admin = await require_admin(user)
    assert admin["sub"] == "owner"
    assert admin["service"] == "seedtick-auth"
    assert admin["is_admin"] is True


@pytest.mark.asyncio
async def test_get_current_user_rejects_expired_or_tampered_seedtick_token(monkeypatch):
    monkeypatch.setattr(settings, "AUTH_TOKEN_SECRET", TEST_SECRET)
    monkeypatch.setattr(settings, "SUPABASE_URL", "")
    monkeypatch.setattr(settings, "SUPABASE_SERVICE_ROLE_KEY", "")

    expired = _sign_token(sub="owner", iat=1000, exp=1010)
    with pytest.raises(HTTPException) as exc_info:
        await get_current_user(authorization=f"Bearer {expired}")
    assert exc_info.value.status_code == 401

    wrong_sig = _sign_token(sub="owner", secret="other-secret")
    with pytest.raises(HTTPException) as exc_info2:
        await get_current_user(authorization=f"Bearer {wrong_sig}")
    assert exc_info2.value.status_code == 401
