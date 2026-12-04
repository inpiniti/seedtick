"""전 시장 랜덤 유니버스 테스트: 스크리너 기반 균등 선택·캐시·폴백."""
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
async def test_market_any_chooses_both_markets(monkeypatch):
    async def fake_screen(query, offset, size):
        market = "KR" if query is universe.market_query("KR") else "US"
        return {"total": 1000, "quotes": [{"symbol": f"{market}-{offset}"}]}

    monkeypatch.setattr(universe, "_screen", fake_screen)

    rng = random.Random(11)
    markets = [
        (await universe.pick_symbol(market="ANY", rng=rng))[2] for _ in range(60)
    ]

    assert set(markets) == {"KR", "US"}
    assert 20 <= markets.count("KR") <= 40
