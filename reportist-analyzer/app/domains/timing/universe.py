"""타이밍 연습용 종목 유니버스 — 실제 상장 종목 전체에서 랜덤 선택.

Yahoo Finance Screener로 시장 전체의 종목 수만 받아 캐시하고, 매 라운드는
랜덤 오프셋 한 페이지만 조회한다. 전체 목록을 내려받지 않아도 시장 전체에서
균등하게 뽑히며, 매번 다른 종목이 나온다.

- 미국: region=us + 주요 거래소(NMS/NYQ/ASE/NGM) 상장 주식 (약 5,700개)
- 한국: region=kr (KOSPI·KOSDAQ, 약 2,700개)

스크리너 자체가 실패할 때만 아래 소형 고정 풀로 폴백한다.
"""
from __future__ import annotations

import asyncio
import logging
import random
import time
from typing import Literal

from yfinance import screen
from yfinance.screener import EquityQuery

logger = logging.getLogger("timing.universe")

UNIVERSE_TTL_SECONDS = 6 * 60 * 60  # 종목 수 캐시 (6시간)

# 스크리너 응답 실패 시에만 사용하는 최후 수단 (정상 경로에서는 쓰지 않는다).
FALLBACK_US_SYMBOLS: tuple[str, ...] = (
    "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD",
    "NFLX", "AVGO", "CRM", "ORCL", "COIN", "PLTR", "HOOD", "SOFI",
    "RBLX", "UBER", "ABNB", "SHOP", "PYPL", "INTC", "MU", "QCOM",
    "TXN", "AMAT", "LRCX", "SMCI", "ARM", "TSM", "JPM", "V", "WMT", "COST",
)

FALLBACK_KR_SYMBOLS: tuple[tuple[str, str], ...] = (
    ("005930.KS", "삼성전자"),
    ("005935.KS", "삼성전자우"),
    ("000660.KS", "SK하이닉스"),
    ("035420.KS", "NAVER"),
    ("035720.KS", "카카오"),
    ("373220.KS", "LG에너지솔루션"),
    ("000270.KS", "기아"),
    ("012330.KS", "현대모비스"),
    ("068270.KS", "셀트리온"),
    ("051910.KS", "LG화학"),
    ("006400.KS", "삼성SDI"),
    ("105560.KS", "KB금융"),
)

_SIZE_CACHE: dict[str, tuple[float, int]] = {}
_QUERY_CACHE: dict[str, EquityQuery] = {}


def market_query(market: Literal["KR", "US"]) -> EquityQuery:
    """전 시장 종목 조회용 스크리너 쿼리."""
    cached = _QUERY_CACHE.get(market)
    if cached is not None:
        return cached
    if market == "KR":
        query = EquityQuery("eq", ["region", "kr"])
    else:
        # OTC/해외/ETF를 제외한 실제 미국 상장 주식만 대상으로 한다.
        query = EquityQuery(
            "and",
            [
                EquityQuery("eq", ["region", "us"]),
                EquityQuery("is-in", ["exchange", "NMS", "NYQ", "ASE", "NGM"]),
            ],
        )
    _QUERY_CACHE[market] = query
    return query


async def _screen(query: EquityQuery, offset: int, size: int) -> dict:
    """동기 yfinance 스크리너 호출을 스레드로 넘겨 이벤트 루프를 막지 않는다."""
    return await asyncio.to_thread(screen, query, offset=offset, size=size)


async def universe_size(market: Literal["KR", "US"]) -> int:
    """시장별 상장 종목 수 (TTL 캐시)."""
    cached = _SIZE_CACHE.get(market)
    now = time.monotonic()
    if cached is not None and now - cached[0] < UNIVERSE_TTL_SECONDS:
        return cached[1]

    result = await _screen(market_query(market), offset=0, size=1)
    total = int(result.get("total") or 0)
    if total <= 0:
        raise ValueError(f"[{market}] 스크리너가 종목 수를 반환하지 않았어요.")
    _SIZE_CACHE[market] = (now, total)
    return total


def _fallback_pick(
    market: Literal["KR", "US"],
    chooser: random.Random,
) -> tuple[str, str, Literal["KR", "US"]]:
    if market == "KR":
        symbol, name = chooser.choice(FALLBACK_KR_SYMBOLS)
        return symbol, name, "KR"
    symbol = chooser.choice(FALLBACK_US_SYMBOLS)
    return symbol, symbol, "US"


async def pick_symbol(
    market: Literal["KR", "US", "ANY"] = "ANY",
    rng: random.Random | None = None,
) -> tuple[str, str, Literal["KR", "US"]]:
    """시장 전체에서 (심볼, 이름, 시장)을 균등 랜덤으로 뽑는다."""
    chooser = rng or random
    selected: Literal["KR", "US"] = (
        chooser.choice(("KR", "US")) if market == "ANY" else market
    )

    try:
        total = await universe_size(selected)
        query = market_query(selected)
        for _ in range(3):
            offset = chooser.randrange(total)
            result = await _screen(query, offset=offset, size=1)
            quotes = result.get("quotes") or []
            if not quotes:
                continue
            quote = quotes[0]
            symbol = str(quote.get("symbol") or "").strip().upper()
            if not symbol:
                continue
            name = str(
                quote.get("shortName") or quote.get("longName") or symbol
            ).strip()
            return symbol, name, selected
        raise ValueError(f"[{selected}] 스크리너에서 종목을 가져오지 못했어요.")
    except Exception as exc:
        logger.warning("[timing] 전 시장 유니버스 조회 실패, 폴백 사용: %s", exc)
        return _fallback_pick(selected, chooser)
