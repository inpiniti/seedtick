"""게임 세션 HMAC 토큰 테스트."""
import time

from app.domains.timing.token import issue_game_token, verify_game_token


def sample_payload(**changes):
    payload = {
        "v": 1,
        "gid": "abc123",
        "years": 3,
        "mode": "1s",
        "initial": 10_000_000,
        "capital": 11_000_000,
        "target": 750,
        "days": 750,
        "rounds": 12,
        "trades": 8,
        "win_trades": 5,
        "iat": int(time.time()),
        "exp": int(time.time()) + 3600,
    }
    payload.update(changes)
    return payload


def test_signed_token_roundtrip():
    payload = sample_payload()
    token = issue_game_token(payload)
    assert "." in token
    assert verify_game_token(token) == payload


def test_tampered_token_rejected():
    token = issue_game_token(sample_payload())
    body, signature = token.split(".")
    forged = body[:-2] + "xx"
    assert verify_game_token(f"{forged}.{signature}") is None
    assert verify_game_token(f"{body}.{'0' * len(signature)}") is None
    assert verify_game_token("not-a-token") is None
    assert verify_game_token(None) is None


def test_expired_and_bad_payload_rejected():
    assert verify_game_token(issue_game_token(sample_payload(exp=int(time.time()) - 1))) is None
    assert verify_game_token(issue_game_token(sample_payload(v=99))) is None
    assert verify_game_token(issue_game_token(sample_payload(years=7))) is None
    assert verify_game_token(issue_game_token(sample_payload(mode="9s"))) is None
    assert verify_game_token(issue_game_token(sample_payload(bet_streak=-1))) is None
