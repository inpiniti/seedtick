"""Stock Tools API 라우트 테스트 (ASGITransport, 네트워크 미사용)."""

import pytest
from httpx import ASGITransport, AsyncClient

from app.domains.report.datapack_builder import DataPackBuilder
from app.domains.screener.chart_service import ChartService
from app.domains.screener.models import CandleItem, StockChartResponse
from app.domains.stock_tools.models import HotMoversResponse, MoverCandidate, TopPick
from app.domains.stock_tools.service import StockToolsService
from app.main import app


@pytest.mark.asyncio
async def test_manifest_route_lists_seven_tools():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/tools/manifest")
        assert res.status_code == 200
        data = res.json()
        assert data["version"] == "1.0"
        assert len(data["tools"]) == 7
        names = [tool["name"] for tool in data["tools"]]
        assert names == [
            "resolve_symbol",
            "get_market_regime",
            "get_hot_movers",
            "get_catalysts",
            "get_intraday_flow",
            "get_technical_levels",
            "get_fundamental_risks",
        ]
        assert all(tool["endpoint"] and tool["description"] for tool in data["tools"])


@pytest.mark.asyncio
async def test_resolve_route_us_ticker():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/tools/stock/resolve", params={"q": "NVDA"})
        assert res.status_code == 200
        data = res.json()
        assert data["symbol"] == "NVDA"
        assert data["market"] == "US"


@pytest.mark.asyncio
async def test_resolve_route_blank_query_returns_400():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/tools/stock/resolve", params={"q": "   "})
        assert res.status_code == 400


@pytest.mark.asyncio
async def test_technicals_route_kr_symbol(monkeypatch):
    async def fake_naver(self, client, ticker):
        return None

    async def fake_resolve_symbol(self, client, ticker, naver_data=None):
        return "000660.KS"

    async def fail_chart(self, ticker, range_period="6mo", interval="1d"):
        raise ValueError("네트워크 차단")

    candles = [
        CandleItem(
            time=f"2026-01-{i + 1:02d}",
            open=100.0 + i - 0.5,
            high=101.0 + i,
            low=99.0 + i,
            close=100.0 + i,
            volume=1000 + i,
        )
        for i in range(70)
    ]
    chart = StockChartResponse(ticker="000660.KS", period="3mo", interval="1d", candles=candles)

    async def fake_get_stock_chart(self, ticker, range_period="6mo", interval="1d"):
        return chart

    monkeypatch.setattr(DataPackBuilder, "_fetch_naver_stock", fake_naver)
    monkeypatch.setattr(DataPackBuilder, "_resolve_symbol", fake_resolve_symbol)
    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fail_chart)
    monkeypatch.setattr(ChartService, "get_stock_chart", fake_get_stock_chart)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/tools/stock/000660/technicals")
        assert res.status_code == 200
        data = res.json()
        assert data["symbol"] == "000660.KS"
        assert data["ma_alignment"] == "정배열"
        assert data["last_close"] == 169.0
        assert data["available"] is True


@pytest.mark.asyncio
async def test_market_regime_route(monkeypatch):
    async def fake_fetch(self, ticker, range_period="6mo", interval="1d"):
        closes = [100.0, 100.5]
        return {
            "chart": {
                "result": [
                    {
                        "meta": {"symbol": ticker},
                        "timestamp": [1704067200, 1704153600],
                        "indicators": {
                            "quote": [
                                {
                                    "open": closes,
                                    "high": [c + 1 for c in closes],
                                    "low": [c - 1 for c in closes],
                                    "close": closes,
                                    "volume": [1000, 1000],
                                }
                            ]
                        },
                    }
                ]
            }
        }

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_fetch)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/tools/market/regime", params={"market": "KR"})
        assert res.status_code == 200
        data = res.json()
        assert data["market"] == "KR"
        assert data["tone"] == "상승"
        assert len(data["indices"]) == 2


@pytest.mark.asyncio
async def test_hot_movers_route(monkeypatch):
    expected = HotMoversResponse(
        market="US",
        candidates=[MoverCandidate(symbol="NVDA", name="NVIDIA", change_rate=2.4, score=7.4)],
        topPick=TopPick(
            symbol="NVDA",
            name="NVIDIA",
            market="US",
            change_rate=2.4,
            reason="당일 +2.4% 상승, 거래대금도 활발해요.",
        ),
        summary="오늘 거래대금·등락·재료를 종합해 NVIDIA을 1순위로 뽑았어요.",
    )

    async def fake_hot_movers(self, market):
        assert market == "US"
        return expected

    monkeypatch.setattr(StockToolsService, "hot_movers", fake_hot_movers)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/tools/market/hot-movers", params={"market": "US"})
        assert res.status_code == 200
        data = res.json()
        assert data["market"] == "US"
        assert data["available"] is True
        assert data["topPick"]["symbol"] == "NVDA"
        assert data["candidates"][0]["name"] == "NVIDIA"
        assert "1순위" in data["summary"]

        invalid = await ac.get("/api/tools/market/hot-movers", params={"market": "JP"})
        assert invalid.status_code == 422
