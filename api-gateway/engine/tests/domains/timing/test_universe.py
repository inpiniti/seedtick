"""전 세계 랜덤 유니버스 테스트: 스크리너 기반 균등 선택·캐시·폴백."""
import random

import pytest

from app.domains.timing import universe


@pytest.fixture(autouse=True)
def clear_cache():
    universe._SIZE_CACHE.clear()
    universe._QUERY_CACHE.clear()
    yield
    universe._SIZE_CACHE.clear()
    universe._QUERY_CACHE.clear()


def flatten(query):
    """EquityQuery를 재귀적으로 펼쳐 (연산자, 필드, 값...) 튜플을 만든다."""
    if query.operator == "EQ":
        return [("EQ", *query.operands)]
    if query.operator in {"GT", "LT", "GTE", "LTE", "BTWN"}:
        return [(query.operator, *query.operands)]
    if query.operator == "IS-IN":
        return [("IS-IN", *query.operands)]
    flat = []
    for operand in query.operands:
        if hasattr(operand, "operands"):
            flat.extend(flatten(operand))
    return flat


@pytest.mark.asyncio
async def test_pick_symbol_uses_screener_quote(monkeypatch):
    """고정 리스트가 아니라 스크리너가 돌려준 종목을 사용한다."""
    async def fake_screen(query, offset, size):
        return {
            "total": 5000,
            "quotes": [{"symbol": f"S{offset}", "shortName": f"Name{offset}"}],
        }

    monkeypatch.setattr(universe, "_screen", fake_screen)

    symbol, name, market = await universe.pick_symbol(
        market="US", rng=random.Random(7)
    )

    assert market == "US"
    assert symbol.startswith("S")
    assert name.startswith("Name")
    assert symbol not in universe.FALLBACK_US_SYMBOLS


@pytest.mark.asyncio
async def test_pick_symbol_spreads_over_whole_market(monkeypatch):
    """같은 시드라도 서로 다른 오프셋에서 뽑혀 다양한 종목이 나온다."""
    total = 1000

    async def fake_screen(query, offset, size):
        return {"total": total, "quotes": [{"symbol": f"S{offset:04d}"}]}

    monkeypatch.setattr(universe, "_screen", fake_screen)

    rng = random.Random(42)
    picked = []
    for _ in range(200):
        symbol, _, market = await universe.pick_symbol(market="US", rng=rng)
        assert market == "US"
        picked.append(symbol)

    assert len(set(picked)) > 100
    assert all(0 <= int(symbol[1:]) < total for symbol in picked)


@pytest.mark.asyncio
async def test_universe_size_is_cached(monkeypatch):
    calls = []

    async def fake_screen(query, offset, size):
        calls.append(size)
        return {"total": 5678, "quotes": []}

    monkeypatch.setattr(universe, "_screen", fake_screen)

    assert await universe.universe_size("US") == 5678
    assert await universe.universe_size("US") == 5678
    assert calls == [1]


@pytest.mark.asyncio
async def test_falls_back_only_when_screener_fails(monkeypatch):
    async def broken_screen(query, offset, size):
        raise RuntimeError("screener down")

    monkeypatch.setattr(universe, "_screen", broken_screen)

    symbol, name, market = await universe.pick_symbol(
        market="US", rng=random.Random(3)
    )

    assert market == "US"
    assert symbol in universe.FALLBACK_US_SYMBOLS
    assert name == symbol


@pytest.mark.asyncio
async def test_market_any_chooses_all_over_the_world(monkeypatch):
    """ANY는 미국·한국뿐 아니라 전 세계 증시에서 골고루 뽑는다."""
    async def fake_screen(query, offset, size):
        market = next(
            (m for m in universe.MARKETS if query is universe.market_query(m)),
            "US",
        )
        return {"total": 1000, "quotes": [{"symbol": f"{market}-{offset}"}]}

    monkeypatch.setattr(universe, "_screen", fake_screen)

    rng = random.Random(11)
    markets = [
        (await universe.pick_symbol(market="ANY", rng=rng))[2] for _ in range(300)
    ]

    assert set(markets) <= set(universe.MARKETS)
    # 미국·한국만 나오지 않고 아시아·유럽·아메리카·오세아니아가 섞여야 한다.
    assert {"US", "KR", "JP", "DE", "BR", "AU"} <= set(markets)
    assert len(set(markets)) >= 18


@pytest.mark.asyncio
@pytest.mark.parametrize("market", ["JP", "CN", "DE", "GB", "IN", "BR", "SG", "NZ"])
async def test_fallback_pick_supports_global_markets(monkeypatch, market):
    """해외 시장도 스크리너 실패 시 자체 폴백 풀이 있다."""
    async def broken_screen(query, offset, size):
        raise RuntimeError("screener down")

    monkeypatch.setattr(universe, "_screen", broken_screen)

    symbol, name, selected = await universe.pick_symbol(
        market=market, rng=random.Random(3)
    )

    assert selected == market
    assert (symbol, name) in universe.FALLBACK_SYMBOLS[market]


def test_market_query_filters_region_exchange_and_liquidity():
    """거래소·거래량 필터가 모든 시장에 적용된다."""
    for market, (region, exchanges) in universe.MARKET_REGIONS.items():
        flat = flatten(universe.market_query(market))
        assert ("EQ", "region", region) in flat
        assert ("IS-IN", "exchange", *exchanges) in flat
        assert ("GT", "avgdailyvol3m", universe.MIN_AVG_VOLUME) in flat
