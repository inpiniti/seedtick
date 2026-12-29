"""타이밍 드릴 개발자 피드백 API 테스트 (외부 메일·Discord 호출은 격리)."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.config.settings import settings
from app.domains.timing import feedback as feedback_module
from app.main import app

PAYLOAD = {
    "type": "bug",
    "message": "결과 화면에서 버튼이 두 줄로 접혀요.",
    "email": "tester@example.com",
    "nickname": "테스터",
    "context": {
        "phase": "revealed",
        "years": 3,
        "mode": "1s",
        "round_id": "round-123",
        "viewport": "390x844",
    },
    "website": "",
}


class FakeResponse:
    def __init__(self, status_code: int = 200, text: str = '{"id":"msg-1"}'):
        self.status_code = status_code
        self.text = text


class FakeAsyncClient:
    calls: list[tuple[str, dict]] = []
    status_code = 200

    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return FakeResponse(self.status_code)


async def fake_discord(self, *args, **kwargs):
    return True


@pytest.fixture
def isolated(monkeypatch):
    FakeAsyncClient.calls = []
    FakeAsyncClient.status_code = 200
    feedback_module._hits.clear()
    monkeypatch.setattr(feedback_module.httpx, "AsyncClient", FakeAsyncClient)
    monkeypatch.setattr(feedback_module.DiscordNotifier, "send_message", fake_discord)
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key")
    monkeypatch.setattr(settings, "DISCORD_WEBHOOK_URL", "")
    yield
    feedback_module._hits.clear()


@pytest.mark.asyncio
async def test_feedback_sends_email(isolated):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post("/api/timing/feedback", json=PAYLOAD)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ok"] is True
    assert body["delivered"] is True

    url, kwargs = FakeAsyncClient.calls[0]
    assert url == "https://api.resend.com/emails"
    assert kwargs["headers"]["Authorization"] == "Bearer re_test_key"
    sent = kwargs["json"]
    assert sent["to"] == ["younginpiniti@gmail.com"]
    assert sent["from"] == "onboarding@resend.dev"
    assert sent["reply_to"] == "tester@example.com"
    assert "버그 제보" in sent["subject"]
    assert "결과 화면에서 버튼이 두 줄로 접혀요." in sent["text"]
    assert "390x844" in sent["text"]


@pytest.mark.asyncio
async def test_feedback_validation(isolated):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        too_short = await ac.post("/api/timing/feedback", json={**PAYLOAD, "message": "짧음"})
        bad_email = await ac.post("/api/timing/feedback", json={**PAYLOAD, "email": "not-an-email"})
        bad_type = await ac.post("/api/timing/feedback", json={**PAYLOAD, "type": "unknown"})

    assert too_short.status_code == 422
    assert bad_email.status_code == 422
    assert bad_type.status_code == 422
    assert FakeAsyncClient.calls == []


@pytest.mark.asyncio
async def test_feedback_honeypot_is_ignored(isolated):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post(
            "/api/timing/feedback", json={**PAYLOAD, "website": "https://spam.example"}
        )

    assert response.status_code == 200
    assert response.json()["delivered"] is False
    assert FakeAsyncClient.calls == []


@pytest.mark.asyncio
async def test_feedback_rate_limit(isolated):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        for _ in range(feedback_module.RATE_LIMIT_MAX):
            response = await ac.post("/api/timing/feedback", json=PAYLOAD)
            assert response.status_code == 200
        blocked = await ac.post("/api/timing/feedback", json=PAYLOAD)

    assert blocked.status_code == 429
    assert len(FakeAsyncClient.calls) == feedback_module.RATE_LIMIT_MAX


@pytest.mark.asyncio
async def test_feedback_without_api_key(isolated, monkeypatch):
    monkeypatch.setattr(settings, "RESEND_API_KEY", "")

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post("/api/timing/feedback", json=PAYLOAD)

    assert response.status_code == 200
    assert response.json()["delivered"] is False
    assert FakeAsyncClient.calls == []


@pytest.mark.asyncio
async def test_feedback_resend_failure_returns_502(isolated):
    FakeAsyncClient.status_code = 500

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post("/api/timing/feedback", json=PAYLOAD)

    assert response.status_code == 502
    assert "Resend 응답 500" in response.json()["detail"]


@pytest.mark.parametrize(
    ("status", "text", "expected"),
    [
        (403, '{"message":"You can only send to your own email address"}', "your own email"),
        (401, '{"name":"invalid_key","message":"Invalid API key"}', "Invalid API key"),
        (500, "<html>server error</html>", None),
    ],
)
def test_resend_error_detail_summary(status, text, expected):
    detail = feedback_module._resend_error_detail(status, text)
    assert "메일을 보내지 못했어요." in detail
    assert f"Resend 응답 {status}" in detail
    if expected:
        assert expected in detail
    assert "re_test_key" not in detail
