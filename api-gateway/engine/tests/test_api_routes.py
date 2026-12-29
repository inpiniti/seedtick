"""
API 엔드포인트 테스트 (Health, Screener, Scheduler)
"""
import pytest
from httpx import ASGITransport, AsyncClient

from app.api.deps import require_admin
from app.main import app


@pytest.fixture
def admin_override():
    """관리자 전용 엔드포인트 테스트용 인증 우회 (진짜 인가는 test_admin_deps에서 검증)."""
    async def _fake_admin():
        return {"id": "test-admin-id", "email": "admin@example.com"}

    app.dependency_overrides[require_admin] = _fake_admin
    yield
    app.dependency_overrides.pop(require_admin, None)


@pytest.mark.asyncio
async def test_health_route():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/health")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "healthy"
        assert "us_market_today" in data
        assert "kr_market_today" in data
        assert "is_open" in data["us_market_today"]
        assert "is_open" in data["kr_market_today"]


@pytest.mark.asyncio
async def test_screener_run_route():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/screener/run")
        assert res.status_code == 200
        data = res.json()
        assert "tickers" in data
        assert "items" in data
        assert "total_count" in data
        assert "count" in data
        assert len(data["tickers"]) == data["count"]
        # 중복 티커가 없는지 검증
        tickers = [item["ticker"] for item in data["tickers"]]
        assert len(tickers) == len(set(tickers))


@pytest.mark.asyncio
async def test_scheduler_cleanup_logs_route(monkeypatch, admin_override):
    from app.infrastructure.supabase_repo import supabase_repo

    monkeypatch.setattr(supabase_repo, "delete_old_info_logs", lambda hours: 15)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post("/api/scheduler/cleanup-logs?hours=24")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "success"
        assert data["deleted_count"] == 15
        assert data["hours"] == 24


@pytest.mark.asyncio
async def test_scheduler_outcomes_route(monkeypatch, admin_override):
    from app.domains.scheduler.service import scheduler_service

    async def mock_outcome_tracking(limit=200, dry_run=False):
        return {"reports_evaluated": 10, "report_outcomes": 20, "opinion_outcomes": 130}

    monkeypatch.setattr(scheduler_service, "trigger_outcome_tracking", mock_outcome_tracking)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post("/api/scheduler/outcomes?limit=50&dry_run=true")
        assert res.status_code == 200
        data = res.json()
        assert data["reports_evaluated"] == 10
        assert data["report_outcomes"] == 20


@pytest.mark.asyncio
async def test_scheduler_trigger_route(monkeypatch, admin_override):
    from unittest.mock import MagicMock

    from app.domains.scheduler.service import scheduler_service

    mock_trigger = MagicMock(
        return_value={
            "status": "started",
            "reason": None,
            "market": "all",
        }
    )
    monkeypatch.setattr(scheduler_service, "start_pipeline_background", mock_trigger)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post("/api/scheduler/trigger?force=true&skip_already_reported=true&market=us")
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "started"
        mock_trigger.assert_called_once_with(
            dry_run=None, force=True, market="us", max_count=None, skip_already_reported=True
        )



@pytest.mark.asyncio
async def test_scheduler_progress_route(admin_override):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/scheduler/progress")
        assert res.status_code == 200
        data = res.json()
        assert "status" in data
        assert "stages" in data
        assert "elapsed_seconds" in data


@pytest.mark.asyncio
async def test_roma_screener_route(monkeypatch):
    """두번째 스크리너(/api/screener/roma) 응답 검증 (외부 네트워크 mock)"""
    from app.domains.screener.models import ScreenCriteria, ScreenResult, TossStockItem
    from app.domains.screener.roma_service import RomaScreenerService

    async def mock_get_stock_list(self, min_holders=10, size=0):
        assert min_holders == 10
        items = [
            TossStockItem(
                ticker="MSFT",
                stock_code="MSFT",
                name="Microsoft Corp.",
                price=525.18,
                screeners=["roma"],
                holders=37,
                weight_pct=1.779,
                hold_price=373.02,
                week52_low=348.54,
                week52_high=549.20,
            )
        ]
        return ScreenResult(
            tickers=items,
            items=items,
            total_count=1,
            count=1,
            criteria=ScreenCriteria(preset="roma"),
            source="dataroma_grand_portfolio",
        )

    monkeypatch.setattr(RomaScreenerService, "get_stock_list", mock_get_stock_list)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/screener/roma?min_holders=10")
        assert res.status_code == 200
        data = res.json()
        assert data["source"] == "dataroma_grand_portfolio"
        assert data["count"] == 1
        assert data["total_count"] == 1
        item = data["tickers"][0]
        assert item["ticker"] == "MSFT"
        assert item["holders"] == 37
        assert item["weight_pct"] == 1.779
        assert item["price"] == 525.18
        assert item["screeners"] == ["roma"]
        assert data["criteria"]["preset"] == "roma"


@pytest.mark.asyncio
async def test_ticker_logo_route(monkeypatch):
    from app.domains.screener.logo_service import TickerLogoService

    async def mock_resolve_logo(self, ticker: str):
        assert ticker == "AAPL"
        return "https://static.tossinvest.com/aapl.png", "cached"

    monkeypatch.setattr(TickerLogoService, "resolve_logo", mock_resolve_logo)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/screener/logo/aapl")
        assert res.status_code == 200
        data = res.json()
        assert data["ticker"] == "AAPL"
        assert data["logo_image_url"] == "https://static.tossinvest.com/aapl.png"
        assert data["source"] == "cached"


@pytest.mark.asyncio
async def test_ticker_logos_route(monkeypatch):
    from app.domains.screener.logo_service import TickerLogoService

    async def mock_resolve_logos(self, tickers: list[str], max_count: int = 12):
        assert tickers == ["aapl", "msft"]
        assert max_count == 2
        return [
            ("AAPL", "https://static.tossinvest.com/aapl.png", "cached"),
            ("MSFT", None, "none"),
        ]

    monkeypatch.setattr(TickerLogoService, "resolve_logos", mock_resolve_logos)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post("/api/screener/logos", json={"tickers": ["aapl", "msft"], "max_count": 2})
        assert res.status_code == 200
        data = res.json()
        assert "items" in data
        assert len(data["items"]) == 2
        assert data["items"][0]["ticker"] == "AAPL"
        assert data["items"][0]["source"] == "cached"
        assert data["items"][1]["ticker"] == "MSFT"
        assert data["items"][1]["source"] == "none"


@pytest.mark.asyncio
async def test_ticker_name_route(monkeypatch):
    from app.domains.screener.logo_service import TickerLogoService

    async def mock_resolve_name(self, ticker: str):
        assert ticker == "BRK.B"
        return "버크셔 해서웨이 B", "cached"

    monkeypatch.setattr(TickerLogoService, "resolve_name", mock_resolve_name)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/screener/name/brk.b")
        assert res.status_code == 200
        data = res.json()
        assert data["ticker"] == "BRK.B"
        assert data["korean_name"] == "버크셔 해서웨이 B"
        assert data["source"] == "cached"


@pytest.mark.asyncio
async def test_ticker_names_route(monkeypatch):
    from app.domains.screener.logo_service import TickerLogoService

    async def mock_resolve_names(self, tickers: list[str], max_count: int = 30):
        assert tickers == ["brk.b", "007660"]
        assert max_count == 2
        return [
            ("BRK.B", "버크셔 해서웨이 B", "cached"),
            ("007660", "이수페타시스", "toss_lookup"),
        ]

    monkeypatch.setattr(TickerLogoService, "resolve_names", mock_resolve_names)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post("/api/screener/names", json={"tickers": ["brk.b", "007660"], "max_count": 2})
        assert res.status_code == 200
        data = res.json()
        assert len(data["items"]) == 2
        assert data["items"][0]["ticker"] == "BRK.B"
        assert data["items"][0]["korean_name"] == "버크셔 해서웨이 B"
        assert data["items"][1]["korean_name"] == "이수페타시스"
        assert data["items"][1]["source"] == "toss_lookup"


@pytest.mark.asyncio
async def test_scheduler_endpoints_reject_unauthenticated():
    """관리자 전용 엔드포인트는 인증 없이 200을 반환하면 안 된다 (401/403/503 중 하나)."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/scheduler/progress")
        assert res.status_code in (401, 403, 503)
        res = await ac.post("/api/scheduler/trigger?force=true&market=us")
        assert res.status_code in (401, 403, 503)
        res = await ac.post("/api/scheduler/cleanup-logs?hours=24")
        assert res.status_code in (401, 403, 503)


@pytest.mark.asyncio
async def test_require_admin_forbidden_for_non_admin(monkeypatch):
    """is_admin=false 유저는 403. (Supabase Auth + DB 조회 모킹)"""
    from fastapi import HTTPException

    import app.api.deps as deps

    monkeypatch.setattr(deps.settings, "SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setattr(deps.settings, "SUPABASE_ANON_KEY", "test-anon-key")
    monkeypatch.setattr(deps.settings, "SUPABASE_SERVICE_ROLE_KEY", "test-service-key")

    class _FakeGetUserResponse:
        status_code = 200

        def json(self):
            return {"id": "user-123", "email": "user@example.com"}

    class _FakeAuthClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, *args, **kwargs):
            return _FakeGetUserResponse()

    class _FakeQuery:
        def select(self, *args, **kwargs):
            return self

        def eq(self, *args, **kwargs):
            return self

        def maybe_single(self):
            return self

        def execute(self):
            class _R:
                data = {"is_admin": False}

            return _R()

    class _FakeDb:
        def table(self, *args, **kwargs):
            return _FakeQuery()

    monkeypatch.setattr(deps.httpx, "AsyncClient", lambda *a, **k: _FakeAuthClient())
    monkeypatch.setattr(deps, "create_client", lambda *a, **k: _FakeDb())

    user = await deps.get_current_user(authorization="Bearer valid-token")
    assert user["id"] == "user-123"

    with pytest.raises(HTTPException) as exc:
        await deps.require_admin(user=user)
    assert exc.value.status_code == 403


@pytest.mark.asyncio
async def test_require_admin_allows_admin(monkeypatch):
    """is_admin=true 유저는 통과."""
    import app.api.deps as deps

    monkeypatch.setattr(deps.settings, "SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setattr(deps.settings, "SUPABASE_ANON_KEY", "test-anon-key")
    monkeypatch.setattr(deps.settings, "SUPABASE_SERVICE_ROLE_KEY", "test-service-key")

    class _FakeQuery:
        def select(self, *args, **kwargs):
            return self

        def eq(self, *args, **kwargs):
            return self

        def maybe_single(self):
            return self

        def execute(self):
            class _R:
                data = {"is_admin": True}

            return _R()

    class _FakeDb:
        def table(self, *args, **kwargs):
            return _FakeQuery()

    monkeypatch.setattr(deps, "create_client", lambda *a, **k: _FakeDb())

    user = {"id": "admin-123", "email": "admin@example.com"}
    out = await deps.require_admin(user=user)
    assert out["id"] == "admin-123"


@pytest.mark.asyncio
async def test_get_current_user_missing_token(monkeypatch):
    """Bearer 토큰 없으면 401."""
    from fastapi import HTTPException

    import app.api.deps as deps

    monkeypatch.setattr(deps.settings, "SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setattr(deps.settings, "SUPABASE_ANON_KEY", "test-anon-key")
    monkeypatch.setattr(deps.settings, "SUPABASE_SERVICE_ROLE_KEY", "test-service-key")

    with pytest.raises(HTTPException) as exc:
        await deps.get_current_user(authorization=None)
    assert exc.value.status_code == 401


@pytest.mark.asyncio
async def test_get_current_user_falls_back_to_service_key_without_anon(monkeypatch):
    """SUPABASE_ANON_KEY 미설정 시 service role 키를 apikey 헤더로 대체한다."""
    import app.api.deps as deps

    monkeypatch.setattr(deps.settings, "SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setattr(deps.settings, "SUPABASE_ANON_KEY", "")
    monkeypatch.setattr(deps.settings, "SUPABASE_SERVICE_ROLE_KEY", "test-service-key")

    captured: dict = {}

    class _FakeResponse:
        status_code = 200

        def json(self):
            return {"id": "user-123", "email": "user@example.com"}

    class _FakeAuthClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, headers=None):
            captured["url"] = url
            captured["headers"] = headers or {}
            return _FakeResponse()

    monkeypatch.setattr(deps.httpx, "AsyncClient", lambda *a, **k: _FakeAuthClient())

    user = await deps.get_current_user(authorization="Bearer valid-token")
    assert user["id"] == "user-123"
    assert captured["url"] == "https://test.supabase.co/auth/v1/user"
    assert captured["headers"]["apikey"] == "test-service-key"


@pytest.mark.asyncio
async def test_get_current_user_service_unavailable_without_service_key(monkeypatch):
    """SUPABASE_SERVICE_ROLE_KEY까지 없으면 관리자 인증은 503(fail-closed)."""
    from fastapi import HTTPException

    import app.api.deps as deps

    monkeypatch.setattr(deps.settings, "SUPABASE_URL", "https://test.supabase.co")
    monkeypatch.setattr(deps.settings, "SUPABASE_ANON_KEY", "test-anon-key")
    monkeypatch.setattr(deps.settings, "SUPABASE_SERVICE_ROLE_KEY", "")

    with pytest.raises(HTTPException) as exc:
        await deps.get_current_user(authorization="Bearer valid-token")
    assert exc.value.status_code == 503



