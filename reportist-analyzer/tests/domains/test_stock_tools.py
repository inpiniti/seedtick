"""StockToolsService 단위 테스트 — 모든 외부 네트워크는 monkeypatch로 대체."""

from datetime import datetime

import httpx
import pytest

from app.domains.report.datapack_builder import DataPackBuilder
from app.domains.screener.chart_service import ChartService
from app.domains.screener.models import CandleItem, StockChartResponse
from app.domains.stock_tools.service import StockToolsService


def _chart_payload(closes: list[float], symbol: str = "TEST") -> dict:
    return {
        "chart": {
            "result": [
                {
                    "meta": {"symbol": symbol, "currency": "KRW"},
                    "timestamp": list(range(len(closes))),
                    "indicators": {
                        "quote": [
                            {
                                "open": closes,
                                "high": [c + 2 for c in closes],
                                "low": [c - 2 for c in closes],
                                "close": closes,
                                "volume": [1000] * len(closes),
                            }
                        ]
                    },
                }
            ],
            "error": None,
        }
    }


@pytest.mark.asyncio
async def test_resolve_kr_code_with_mocked_naver_and_yahoo(monkeypatch):
    naver_data = {
        "stockName": "SK하이닉스",
        "stockExchangeType": {"code": "KS"},
        "totalInfos": [
            {"code": "currentPrice", "value": "850,000"},
            {"code": "fluctuationsRatio", "value": "+2.35"},
        ],
    }

    async def fake_naver(self, client, ticker):
        return naver_data

    async def fake_resolve_symbol(self, client, ticker, naver_data=None):
        return "000660.KS"

    monkeypatch.setattr(DataPackBuilder, "_fetch_naver_stock", fake_naver)
    monkeypatch.setattr(DataPackBuilder, "_resolve_symbol", fake_resolve_symbol)

    result = await StockToolsService().resolve("000660")
    assert result.query == "000660"
    assert result.symbol == "000660.KS"
    assert result.market == "KR"
    assert result.name == "SK하이닉스"
    assert result.current_price == 850000.0
    assert result.change_rate == 2.35
    assert result.available is True


@pytest.mark.asyncio
async def test_resolve_us_ticker_without_network():
    result = await StockToolsService().resolve("nvda")
    assert result.symbol == "NVDA"
    assert result.market == "US"
    assert result.name == "nvda"
    assert result.available is True


@pytest.mark.asyncio
async def test_resolve_korean_alias_hynix(monkeypatch):
    async def fake_naver(self, client, ticker):
        return None

    async def fake_resolve_symbol(self, client, ticker, naver_data=None):
        return "000660.KS"

    async def fail_chart(self, ticker, range_period="6mo", interval="1d"):
        raise ValueError("네트워크 차단")

    monkeypatch.setattr(DataPackBuilder, "_fetch_naver_stock", fake_naver)
    monkeypatch.setattr(DataPackBuilder, "_resolve_symbol", fake_resolve_symbol)
    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fail_chart)

    result = await StockToolsService().resolve("하이닉스")
    assert result.symbol == "000660.KS"
    assert result.market == "KR"
    assert result.name == "하이닉스"
    assert result.current_price is None
    assert result.available is True


@pytest.mark.asyncio
async def test_market_regime_mixed_tone(monkeypatch):
    async def fake_fetch(self, ticker, range_period="6mo", interval="1d"):
        closes = {"^KS11": [100.0, 100.8], "^KQ11": [100.0, 99.7]}[ticker]
        return _chart_payload(closes, ticker)

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_fetch)

    result = await StockToolsService().market_regime("KR")
    assert result.available is True
    assert result.tone == "보합"
    assert len(result.indices) == 2
    assert result.indices[0].change_rate == 0.8
    assert result.indices[1].change_rate == -0.3
    assert "혼조장" in result.summary


@pytest.mark.asyncio
async def test_market_regime_uptone_for_us(monkeypatch):
    async def fake_fetch(self, ticker, range_period="6mo", interval="1d"):
        return _chart_payload([100.0, 101.2], ticker)

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_fetch)

    result = await StockToolsService().market_regime("US")
    assert result.tone == "상승"
    assert result.market == "US"
    assert len(result.indices) == 3
    assert "상승장" in result.summary


@pytest.mark.asyncio
async def test_market_regime_unavailable_on_total_failure(monkeypatch):
    async def fail_fetch(self, ticker, range_period="6mo", interval="1d"):
        raise RuntimeError("오프라인")

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fail_fetch)

    result = await StockToolsService().market_regime("KR")
    assert result.available is False
    assert result.indices == []
    assert result.summary == "시황 데이터를 가져오지 못했습니다."


@pytest.mark.asyncio
async def test_catalysts_dedupe_top5_and_keywords(monkeypatch):
    today = datetime.now().strftime("%Y-%m-%d")
    raw_news = [
        {"title": "하이닉스, HBM4 양산 돌입", "link": "https://news/1", "published_at": f"{today} 09:00"},
        {"title": "하이닉스, HBM4 양산 돌입", "link": "https://news/1", "published_at": f"{today} 09:00"},
        {"title": "SK하이닉스 설비 투자 확대", "link": "https://news/2", "published_at": f"{today} 08:00"},
        {"title": "엔비디아와 HBM4 공급 계약", "link": "https://news/3"},
        {"title": "반도체 업황 회복 전망", "link": "https://news/4"},
        {"title": "목표주가 상향 리포트", "link": "https://news/5"},
        {"title": "6번째 기사", "link": "https://news/6"},
    ]

    async def fake_news(self, client, ticker, yahoo_symbol=None, company_name=None):
        return raw_news

    monkeypatch.setattr(DataPackBuilder, "_fetch_news", fake_news)

    result = await StockToolsService().catalysts("NVDA")
    assert len(result.news) == 5
    assert len({item.link for item in result.news}) == 5
    assert result.news[0].title == "하이닉스, HBM4 양산 돌입"
    assert result.freshness == "당일"
    assert "하이닉스" in result.keywords or "HBM4" in result.keywords
    assert result.available is True


@pytest.mark.asyncio
async def test_intraday_gap_orb_rvol_and_upper_wick(monkeypatch):
    bars = []
    for i in range(20):
        if i < 12:
            bars.append((102.0, 105.0, 101.0, 103.0, 1000))
        elif i == 12:
            bars.append((103.0, 108.0, 102.0, 104.0, 2000))
        elif i == 13:
            bars.append((103.0, 106.0, 99.5, 104.0, 2000))
        else:
            bars.append((103.0, 106.0, 102.0, 104.0, 2000))

    payload = {
        "chart": {
            "result": [
                {
                    "meta": {"symbol": "NVDA", "chartPreviousClose": 100.0},
                    "timestamp": list(range(len(bars))),
                    "indicators": {
                        "quote": [
                            {
                                "open": [b[0] for b in bars],
                                "high": [b[1] for b in bars],
                                "low": [b[2] for b in bars],
                                "close": [b[3] for b in bars],
                                "volume": [b[4] for b in bars],
                            }
                        ]
                    },
                }
            ]
        }
    }

    async def fake_fetch(self, ticker, range_period="6mo", interval="1d"):
        return payload

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_fetch)

    result = await StockToolsService().intraday("NVDA")
    assert result.available is True
    assert result.gap_pct == 2.0
    assert result.orb["high"] == 105.0
    assert result.orb["low"] == 101.0
    assert result.orb["broken_high"] is True
    assert result.orb["broken_low"] is True
    assert result.rvol == 1.43
    assert result.turnover > 0
    assert 0 < result.upper_wick_ratio < 1
    assert len(result.candles) == 20
    assert result.flow["note"] == "해외 종목은 외인/기관 수급 미제공"


@pytest.mark.asyncio
async def test_technicals_ma_alignment_and_rr(monkeypatch):
    candles = []
    for i in range(70):
        close = 100.0 + i
        candles.append(
            CandleItem(
                time=f"2026-01-{i + 1:02d}",
                open=close - 0.5,
                high=close + 1.0,
                low=close - 1.0,
                close=close,
                volume=1000 + i,
            )
        )
    chart = StockChartResponse(ticker="NVDA", period="3mo", interval="1d", candles=candles)

    async def fake_get_stock_chart(self, ticker, range_period="6mo", interval="1d"):
        return chart

    monkeypatch.setattr(ChartService, "get_stock_chart", fake_get_stock_chart)

    result = await StockToolsService().technicals("NVDA")
    assert result.available is True
    assert result.ma_alignment == "정배열"
    assert result.last_close == 169.0
    assert result.supports == [159.5, 149.0, 139.5]
    assert result.resistances == [170.0]
    assert result.rr == 0.11


@pytest.mark.asyncio
async def test_risks_warnings_and_naver_fundamentals(monkeypatch):
    naver_data = {
        "stockName": "SK하이닉스",
        "totalInfos": [
            {"code": "marketValue", "value": "100조"},
            {"code": "operatingIncome", "value": "10조"},
            {"code": "totalDebt", "value": "1조"},
            {"code": "cash", "value": "5,000억"},
        ],
    }

    async def fake_naver(self, client, ticker):
        return naver_data

    async def fake_resolve_symbol(self, client, ticker, naver_data=None):
        return "000660.KS"

    async def fake_news(self, client, ticker, yahoo_symbol=None, company_name=None):
        return [
            {"title": "하이닉스 유상증자 결정", "link": "https://n/1"},
            {"title": "전환사채(CB) 발행 소식", "link": "https://n/2"},
            {"title": "분기 실적 shock 발생", "link": "https://n/3"},
        ]

    async def fail_chart(self, ticker, range_period="6mo", interval="1d"):
        raise ValueError("네트워크 차단")

    monkeypatch.setattr(DataPackBuilder, "_fetch_naver_stock", fake_naver)
    monkeypatch.setattr(DataPackBuilder, "_resolve_symbol", fake_resolve_symbol)
    monkeypatch.setattr(DataPackBuilder, "_fetch_news", fake_news)
    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fail_chart)

    result = await StockToolsService().risks("000660")
    assert result.symbol == "000660.KS"
    assert result.market_cap == 100_000_000_000_000
    assert result.operating_income == "10조"
    assert result.debt == 1_000_000_000_000
    assert result.cash == 500_000_000_000
    assert "유상증자" in result.warnings
    assert "CB" in result.warnings
    assert "실적 shock" in result.warnings
    assert result.available is True


@pytest.mark.asyncio
async def test_service_returns_unavailable_instead_of_raising(monkeypatch):
    async def fail_news(self, client, ticker, yahoo_symbol=None, company_name=None):
        raise RuntimeError("HTTP 500")

    monkeypatch.setattr(DataPackBuilder, "_fetch_news", fail_news)

    service = StockToolsService()
    empty = await service.resolve("   ")
    assert empty.available is False
    assert empty.note

    catalysts = await service.catalysts("NVDA")
    assert catalysts.news == []
    assert catalysts.freshness == "재료 없음"


@pytest.mark.asyncio
async def test_hot_movers_us_screener_ranks_by_score(monkeypatch):
    rows = [
        {
            "symbol": "AAA",
            "shortName": "Alpha",
            "percentchange": 1.2,
            "regularMarketVolume": 10_000_000,
            "regularMarketPrice": 10.0,
        },
        {
            "symbol": "BBB",
            "shortName": "Beta",
            "percentchange": 3.5,
            "regularMarketVolume": 5_000_000,
            "regularMarketPrice": 20.0,
        },
        {
            "symbol": "CCC",
            "shortName": "Gamma",
            "percentchange": 2.0,
            "regularMarketVolume": 20_000_000,
            "regularMarketPrice": 30.0,
        },
    ]

    class _FakeResponse:
        status_code = 200

        @staticmethod
        def json():
            return {"finance": {"result": [{"rows": rows}]}}

    async def fake_get(self, url, **kwargs):
        return _FakeResponse()

    async def fake_news(self, client, query):
        return [{"title": f"{query} 급등"}] if query == "BBB" else []

    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)
    monkeypatch.setattr(DataPackBuilder, "_fetch_yahoo_news", fake_news)

    result = await StockToolsService().hot_movers("US")
    assert result.available is True
    assert result.market == "US"
    assert [item.symbol for item in result.candidates] == ["BBB", "CCC", "AAA"]
    scores = [item.score for item in result.candidates]
    assert scores == sorted(scores, reverse=True)
    assert result.topPick is not None
    assert result.topPick.symbol == "BBB"
    assert result.topPick.name == "Beta"
    assert result.topPick.market == "US"
    assert result.candidates[0].has_news is True
    assert result.candidates[1].has_news is False
    assert "뉴스 재료" in result.topPick.reason
    assert "Beta" in result.summary


@pytest.mark.asyncio
async def test_hot_movers_kr_uses_builtin_universe(monkeypatch):
    async def fake_fetch(self, ticker, range_period="6mo", interval="1d"):
        code = int(ticker)
        prev = 100.0 + (code % 7)
        last = prev * (1.0 + (code % 5) * 0.005)
        return _chart_payload([prev, last], ticker)

    async def fake_news(self, client, query):
        return []

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fake_fetch)
    monkeypatch.setattr(DataPackBuilder, "_fetch_yahoo_news", fake_news)

    result = await StockToolsService().hot_movers("kr")
    assert result.available is True
    assert result.market == "KR"
    assert len(result.candidates) == 6
    assert all(
        item.symbol.endswith(".KS") and len(item.symbol[:-3]) == 6 and item.symbol[:-3].isdigit()
        for item in result.candidates
    )
    assert result.topPick is not None
    assert result.topPick.market == "KR"
    assert result.topPick.change_rate is not None

    unknown = await StockToolsService().hot_movers("JP")
    assert unknown.market == "KR"
    assert unknown.available is True


@pytest.mark.asyncio
async def test_hot_movers_unavailable_when_all_fetches_fail(monkeypatch):
    async def fail_fetch(self, ticker, range_period="6mo", interval="1d"):
        raise RuntimeError("오프라인")

    async def fail_get(self, url, **kwargs):
        raise RuntimeError("오프라인")

    monkeypatch.setattr(ChartService, "fetch_raw_yahoo_chart", fail_fetch)
    monkeypatch.setattr(httpx.AsyncClient, "get", fail_get)

    for market in ("KR", "US"):
        result = await StockToolsService().hot_movers(market)
        assert result.available is False
        assert result.candidates == []
        assert result.topPick is None
        assert result.summary == "주도주 데이터를 가져오지 못했습니다."
