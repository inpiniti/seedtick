"""AI 스윙 위원회 23개 API 라우트 통합 테스트 (ASGITransport, 네트워크 미사용)."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.api.deps import get_current_user, require_admin
from app.domains.report.datapack_builder import DataPackBuilder
from app.domains.screener.chart_service import ChartService
from app.domains.screener.clients.dataroma import DataromaClient
from app.domains.stock_tools.swing_service import SwingToolsService, clear_swing_cache
from app.infrastructure.supabase_repo import supabase_repo
from app.main import app


def _yahoo_chart_payload(ticker: str, days: int = 230, start: float = 100.0) -> dict:
    closes = [start + i * 0.4 for i in range(days)]
    base_ts = 1_750_000_000
    return {
        "chart": {
            "result": [
                {
                    "meta": {"symbol": ticker, "marketCap": 1_000_000_000_000},
                    "timestamp": [base_ts + i * 86_400 for i in range(days)],
                    "indicators": {
                        "quote": [
                            {
                                "open": [c - 0.3 for c in closes],
                                "high": [c + 1.0 for c in closes],
                                "low": [c - 0.8 for c in closes],
                                "close": closes,
                                "volume": [2_500_000 + (i % 5) * 100_000 for i in range(days)],
                            }
                        ]
                    },
                }
            ]
        }
    }


@pytest.fixture(autouse=True)
def _reset_cache():
    clear_swing_cache()
    yield
    clear_swing_cache()


@pytest.fixture
def admin_override():
    async def _fake_admin():
        return {"id": "admin-1", "email": "admin@example.com"}

    app.dependency_overrides[require_admin] = _fake_admin
    yield
    app.dependency_overrides.pop(require_admin, None)


@pytest.mark.asyncio
async def test_swing_manifest_lists_23_tools():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/tools/swing/manifest")
        assert res.status_code == 200
        data = res.json()
        assert len(data["tools"]) == 23
        names = {t["name"] for t in data["tools"]}
        assert {
            "get_index_stage",
            "get_distribution_and_ftd",
            "get_market_breadth",
            "get_macro_regime",
            "get_macro_calendar",
            "get_sentiment_volatility",
            "get_sector_rotation",
            "scan_swing_candidates",
            "get_chart_patterns",
            "get_ma_and_candles",
            "get_swing_levels",
            "get_volume_supply",
            "get_fundamental_growth",
            "get_guru_consensus",
            "get_event_catalysts",
            "calc_trade_risk_reward",
            "get_portfolio_state",
            "calc_position_sizing",
            "get_holding_health",
            "get_recent_decisions",
            "get_performance_metrics",
            "get_trade_journal",
            "get_agent_accuracy_report",
        } == names


@pytest.mark.asyncio
async def test_swing_desk_a_and_b_routes(monkeypatch):
    async def fake_chart(self, ticker, range_period="6mo", interval="1d"):
        return _yahoo_chart_payload(ticker, 230, 120.0)

    async def fake_news(self, client, ticker, yahoo_symbol=None, company_name=None):
        return [{"title": "Fed signals steady policy", "published_at": "2026-12-04", "link": "https://n/1"}]

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_chart)
    monkeypatch.setattr(DataPackBuilder, "_fetch_news", fake_news)
    monkeypatch.setattr(supabase_repo, "get_latest_swing_market_snapshot", lambda m="US": None)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        stage = await ac.get("/api/tools/swing/market/stage", params={"market": "US"})
        assert stage.status_code == 200
        assert stage.json()["available"] is True
        assert stage.json()["indices"][0]["stage_hint"] == 2

        dist = await ac.get("/api/tools/swing/market/distribution", params={"market": "US"})
        assert dist.status_code == 200
        assert dist.json()["available"] is True

        breadth = await ac.get("/api/tools/swing/market/breadth", params={"market": "US"})
        assert breadth.status_code == 200
        assert breadth.json()["above_ma50_pct"] == 100.0

        macro = await ac.get("/api/tools/swing/market/macro")
        assert macro.status_code == 200
        assert macro.json()["available"] is True

        cal = await ac.get("/api/tools/swing/market/calendar", params={"days": 14})
        assert cal.status_code == 200
        assert cal.json()["days"] == 14

        sent = await ac.get("/api/tools/swing/market/sentiment", params={"market": "US"})
        assert sent.status_code == 200
        assert sent.json()["available"] is True

        sectors = await ac.get("/api/tools/swing/sectors", params={"market": "US"})
        assert sectors.status_code == 200
        assert len(sectors.json()["sectors"]) == 11

        scan = await ac.get(
            "/api/tools/swing/scan",
            params={"market": "US", "season": "BOOM", "focus_sectors": "Semi,Tech", "limit": 5},
        )
        assert scan.status_code == 200
        assert scan.json()["available"] is True
        assert len(scan.json()["candidates"]) <= 5


@pytest.mark.asyncio
async def test_swing_desk_c_d_e_routes(monkeypatch):
    async def fake_chart(self, ticker, range_period="6mo", interval="1d"):
        return _yahoo_chart_payload(ticker, 230, 100.0)

    async def fake_news(self, client, ticker, yahoo_symbol=None, company_name=None):
        return [{"title": "NVDA unveils new chip", "published_at": "2026-12-04", "link": "https://n/2"}]

    async def fake_dataroma(self, min_holders=1):
        return [{"ticker": "NVDA", "holders": 18}]

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_chart)
    monkeypatch.setattr(DataPackBuilder, "_fetch_news", fake_news)
    monkeypatch.setattr(DataromaClient, "fetch_grand_portfolio", fake_dataroma)
    monkeypatch.setattr(
        "app.domains.stock_tools.swing_service.extract_yfinance_earnings_and_fundamentals",
        lambda sym: {
            "next_earnings_date": "2026-12-06",
            "roe_pct": 85.0,
            "operating_margin_pct": 52.0,
            "debt_to_equity": 40.0,
            "market_cap": 3_000_000_000_000.0,
            "pe_forward": 32.0,
            "quarterly_eps_yoy": [45.0, 58.0],
            "quarterly_rev_yoy": [38.0, 42.0],
            "last_surprise_pct": 12.5,
        },
    )
    monkeypatch.setattr(
        supabase_repo,
        "get_latest_guru_consensus",
        lambda t: {
            "report": {"d": "2026-12-03", "votes_buy": 9, "votes_hold": 3, "votes_sell": 1, "conclusion": "우수"},
            "votes": {"screeners": ["공통", "roma"]},
        },
    )
    monkeypatch.setattr(
        supabase_repo,
        "get_latest_swing_portfolio_snapshot",
        lambda acc="default": {
            "account_id": acc,
            "mode": "SHADOW",
            "synced_at": "2026-12-04T00:00:00Z",
            "total_equity_usd": 10000.0,
            "total_equity_krw": 13500000.0,
            "cash_usd": 7000.0,
            "cash_krw": 9450000.0,
            "fx_rate": 1350.0,
            "exposure_pct": 30.0,
            "holdings_json": [],
        },
    )
    monkeypatch.setattr(
        supabase_repo,
        "get_recent_swing_plans",
        lambda days=10: [
            {
                "plan_id": "2026-12-04-us-01",
                "us_date": "2026-12-04",
                "season": "THAW",
                "confidence": 0.78,
                "target_exposure_pct": 30.0,
                "plan_json": {"orders": [{"symbol": "NVDA"}]},
                "status": "CONSUMED",
            }
        ],
    )
    monkeypatch.setattr(
        supabase_repo,
        "get_swing_executions",
        lambda days=30: [
            {
                "symbol": "NVDA",
                "side": "SELL",
                "action": "SELL_ALL",
                "filled_price": 150.0,
                "filled_qty": 10.0,
                "us_date": "2026-12-04",
                "plan_id": "2026-12-04-us-01",
                "reason": "목표가 도달",
            },
            {
                "symbol": "NVDA",
                "side": "BUY",
                "action": "NEW_BUY",
                "filled_price": 130.0,
                "filled_qty": 10.0,
                "us_date": "2026-11-28",
                "plan_id": "2026-12-04-us-01",
            },
        ],
    )
    monkeypatch.setattr(
        supabase_repo,
        "get_swing_deliberation_logs",
        lambda days=30: [{"agent_id": "owl", "verdict": "우호"}],
    )

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        for ep in ("patterns", "ma-candles", "levels", "volume", "fundamentals", "guru", "events"):
            res = await ac.get(f"/api/tools/swing/stock/NVDA/{ep}")
            assert res.status_code == 200
            assert res.json()["available"] is True

        rr = await ac.post(
            "/api/tools/swing/calc/risk-reward",
            json={"symbol": "NVDA", "entry_price": 140.0, "pivot_price": 138.0, "supports": [132.0], "resistances": [165.0]},
        )
        assert rr.status_code == 200
        assert rr.json()["passed"] is True

        sizing = await ac.post(
            "/api/tools/swing/calc/sizing",
            json={
                "equity_usd": 10000,
                "season": "THAW",
                "target_exposure_pct": 80,
                "candidates": [{"symbol": "NVDA", "sector": "Semi", "stop_loss_pct": -7.0, "natr_14": 0.025}],
                "holdings": [],
            },
        )
        assert sizing.status_code == 200
        assert sizing.json()["clamped_exposure_pct"] == 40.0

        pf = await ac.get("/api/tools/swing/portfolio/state")
        assert pf.status_code == 200
        assert pf.json()["total_equity_usd"] == 10000.0

        health = await ac.get(
            "/api/tools/swing/holding/NVDA/health",
            params={"entry_price": 150.0, "entry_date": "2026-11-01"},
        )
        assert health.status_code == 200
        assert health.json()["available"] is True

        dec = await ac.get("/api/tools/swing/history/decisions")
        assert dec.status_code == 200
        assert len(dec.json()["decisions"]) == 1

        perf = await ac.get("/api/tools/swing/history/performance")
        assert perf.status_code == 200
        assert perf.json()["win_rate_pct"] == 100.0

        journal = await ac.get("/api/tools/swing/journal/trades")
        assert journal.status_code == 200
        assert len(journal.json()["closed_trades"]) == 1

        acc = await ac.get("/api/tools/swing/journal/agent-accuracy")
        assert acc.status_code == 200
        assert acc.json()["agents"][0]["agent_id"] == "owl"


@pytest.mark.asyncio
async def test_swing_batch_snapshot_requires_admin_and_runs(monkeypatch, admin_override):
    async def fake_chart(self, ticker, range_period="6mo", interval="1d"):
        return _yahoo_chart_payload(ticker, 230, 100.0)

    async def fake_news(self, client, ticker, yahoo_symbol=None, company_name=None):
        return []

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_chart)
    monkeypatch.setattr(DataPackBuilder, "_fetch_news", fake_news)
    monkeypatch.setattr(supabase_repo, "get_latest_swing_market_snapshot", lambda m="US": None)
    monkeypatch.setattr(supabase_repo, "upsert_swing_market_snapshot", lambda row: True)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post("/api/tools/swing/batch/snapshot", params={"market": "US", "max_symbols": 5})
        assert res.status_code == 200
        data = res.json()
        assert data["saved_to_supabase"] is True
        assert data["universe_size"] == 5

    # 관리자 override 제거 후 미인증 요청 거부 확인
    app.dependency_overrides.pop(require_admin, None)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        unauth = await ac.post("/api/tools/swing/batch/snapshot")
        assert unauth.status_code in (401, 503)


@pytest.mark.asyncio
async def test_swing_batch_snapshot_accepts_local_broker_service_token(monkeypatch):
    """로컬 toss-broker가 서비스 토큰으로 배치 스냅샷을 호출할 수 있다."""
    from app.config.settings import settings

    monkeypatch.setattr(settings, "SWING_BATCH_TOKEN", "local-batch-secret")

    async def fake_chart(self, ticker, range_period="6mo", interval="1d"):
        return _yahoo_chart_payload(ticker, 230, 100.0)

    async def fake_news(self, client, ticker, yahoo_symbol=None, company_name=None):
        return []

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_chart)
    monkeypatch.setattr(DataPackBuilder, "_fetch_news", fake_news)
    monkeypatch.setattr(supabase_repo, "get_latest_swing_market_snapshot", lambda m="US": None)
    monkeypatch.setattr(supabase_repo, "upsert_swing_market_snapshot", lambda row: True)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.post(
            "/api/tools/swing/batch/snapshot",
            params={"market": "US", "max_symbols": 5},
            headers={"Authorization": "Bearer local-batch-secret"},
        )
        assert res.status_code == 200
        assert res.json()["saved_to_supabase"] is True

    service_user = await get_current_user(authorization="Bearer local-batch-secret")
    assert service_user["service"] is True
    assert await require_admin(service_user) is service_user


@pytest.mark.asyncio
async def test_service_get_macro_calendar_returns_upcoming():
    cal = await SwingToolsService().get_macro_calendar(days=30)
    assert cal.available is True
    assert cal.days == 30
