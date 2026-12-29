"""타이밍 연습용 종목 유니버스 — 전 세계 상장 종목에서 랜덤 선택.

Yahoo Finance Screener로 시장별 종목 수만 받아 캐시하고, 매 라운드는
랜덤 오프셋 한 페이지만 조회한다. 전체 목록을 내려받지 않아도 시장 전체에서
균등하게 뽑히며, 매번 다른 종목이 나온다.

ANY 모드는 미국·한국뿐 아니라 아시아·유럽·아메리카·오세아니아 주요 증시를
균등하게 섞어 뽑는다. 스크리너 자체가 실패할 때만 아래 소형 고정 풀로 폴백한다.
"""
from __future__ import annotations

import asyncio
import logging
import random
import time
from typing import Literal

from yfinance import screen
from yfinance.screener import EquityQuery

from app.domains.timing.models import Market

logger = logging.getLogger("timing.universe")

UNIVERSE_TTL_SECONDS = 6 * 60 * 60  # 종목 수 캐시 (6시간)
MIN_AVG_VOLUME = 10_000  # 유동성이 없는 상장지표/워런트를 걸러낸다.

# (Yahoo region, 주요 거래소 코드). 거래소로 한 번 더 걸러 ETF·OTC를 줄인다.
MARKET_REGIONS: dict[Market, tuple[str, tuple[str, ...]]] = {
    "US": ("us", ("NMS", "NYQ", "ASE", "NGM")),
    "KR": ("kr", ("KSC", "KOE")),
    "JP": ("jp", ("JPX",)),
    "CN": ("cn", ("SHH", "SHZ")),
    "HK": ("hk", ("HKG",)),
    "TW": ("tw", ("TAI", "TWO")),
    "IN": ("in", ("NSI", "BSE")),
    "SG": ("sg", ("SES",)),
    "AU": ("au", ("ASX",)),
    "DE": ("de", ("GER", "EUX")),
    "GB": ("gb", ("LSE",)),
    "FR": ("fr", ("PAR", "ENX")),
    "CH": ("ch", ("EBS",)),
    "NL": ("nl", ("AMS",)),
    "IT": ("it", ("MIL",)),
    "ES": ("es", ("MAD", "MCE")),
    "SE": ("se", ("STO",)),
    "CA": ("ca", ("TOR",)),
    "BR": ("br", ("SAO",)),
    "MX": ("mx", ("MEX",)),
    "ZA": ("za", ("JNB",)),
    "ID": ("id", ("JKT",)),
    "TR": ("tr", ("IST",)),
    "NZ": ("nz", ("NZE",)),
}

MARKETS: tuple[Market, ...] = tuple(MARKET_REGIONS)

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

FALLBACK_SYMBOLS: dict[Market, tuple[tuple[str, str], ...]] = {
    "US": tuple((symbol, symbol) for symbol in FALLBACK_US_SYMBOLS),
    "KR": FALLBACK_KR_SYMBOLS,
    "JP": (("7203.T", "Toyota"), ("6758.T", "Sony"), ("9984.T", "SoftBank"), ("8306.T", "Mitsubishi UFJ")),
    "CN": (("600519.SS", "Kweichow Moutai"), ("000001.SZ", "Ping An Bank"), ("601318.SS", "Ping An Insurance")),
    "HK": (("0700.HK", "Tencent"), ("9988.HK", "Alibaba"), ("0005.HK", "HSBC")),
    "TW": (("2330.TW", "TSMC"), ("2317.TW", "Hon Hai"), ("2454.TW", "MediaTek")),
    "IN": (("RELIANCE.NS", "Reliance"), ("TCS.NS", "TCS"), ("INFY.NS", "Infosys")),
    "SG": (("D05.SI", "DBS"), ("O39.SI", "OCBC"), ("Z74.SI", "Singtel")),
    "AU": (("BHP.AX", "BHP"), ("CSL.AX", "CSL"), ("CBA.AX", "Commonwealth Bank")),
    "DE": (("SAP.DE", "SAP"), ("SIE.DE", "Siemens"), ("VOW3.DE", "Volkswagen")),
    "GB": (("VOD.L", "Vodafone"), ("HSBA.L", "HSBC"), ("BP.L", "BP")),
    "FR": (("MC.PA", "LVMH"), ("TTE.PA", "TotalEnergies"), ("SAN.PA", "Sanofi")),
    "CH": (("NESN.SW", "Nestle"), ("NOVN.SW", "Novartis"), ("UBSG.SW", "UBS")),
    "NL": (("ASML.AS", "ASML"), ("PHIA.AS", "Philips"), ("INGA.AS", "ING")),
    "IT": (("ENI.MI", "Eni"), ("UCG.MI", "UniCredit"), ("ISP.MI", "Intesa Sanpaolo")),
    "ES": (("SAN.MC", "Banco Santander"), ("ITX.MC", "Inditex"), ("IBE.MC", "Iberdrola")),
    "SE": (("VOLV-B.ST", "Volvo"), ("HM-B.ST", "H&M"), ("INVE-B.ST", "Investor")),
    "CA": (("SHOP.TO", "Shopify"), ("RY.TO", "Royal Bank of Canada"), ("TD.TO", "TD Bank")),
    "BR": (("VALE3.SA", "Vale"), ("PETR4.SA", "Petrobras"), ("ITUB4.SA", "Itau Unibanco")),
    "MX": (("AMX.MX", "America Movil"), ("WALMEX.MX", "Walmart de Mexico"), ("GFNORTEO.MX", "Banorte")),
    "ZA": (("SNV.JO", "Shoprite"), ("AGL.JO", "AngloGold Ashanti"), ("BID.JO", "Bidvest")),
    "ID": (("BBCA.JK", "Bank Central Asia"), ("TLKM.JK", "Telkom Indonesia"), ("ASII.JK", "Astra")),
    "TR": (("THYAO.IS", "Turkish Airlines"), ("ASELS.IS", "Aselsan"), ("BIMAS.IS", "BIM")),
    "NZ": (("FPH.NZ", "Fisher & Paykel"), ("A2M.NZ", "a2 Milk"), ("SPK.NZ", "Spark")),
}

_SIZE_CACHE: dict[Market, tuple[float, int]] = {}
_QUERY_CACHE: dict[Market, EquityQuery] = {}


def market_query(market: Market) -> EquityQuery:
    """전 시장 종목 조회용 스크리너 쿼리."""
    cached = _QUERY_CACHE.get(market)
    if cached is not None:
        return cached
    region, exchanges = MARKET_REGIONS[market]
    query = EquityQuery(
        "and",
        [
            EquityQuery("eq", ["region", region]),
            EquityQuery("is-in", ["exchange", *exchanges]),
            EquityQuery("gt", ["avgdailyvol3m", MIN_AVG_VOLUME]),
        ],
    )
    _QUERY_CACHE[market] = query
    return query


async def _screen(query: EquityQuery, offset: int, size: int) -> dict:
    """동기 yfinance 스크리너 호출을 스레드로 넘겨 이벤트 루프를 막지 않는다."""
    return await asyncio.to_thread(screen, query, offset=offset, size=size)


async def universe_size(market: Market) -> int:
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
    market: Market,
    chooser: random.Random,
) -> tuple[str, str, Market]:
    symbol, name = chooser.choice(FALLBACK_SYMBOLS[market])
    return symbol, name, market


async def pick_symbol(
    market: Market | Literal["ANY"] = "ANY",
    rng: random.Random | None = None,
) -> tuple[str, str, Market]:
    """시장 전체에서 (심볼, 이름, 시장)을 균등 랜덤으로 뽑는다.

    ANY는 등록된 모든 국가의 증시를 같은 확률로 섞는다. 특정 시장을 지정하면
    그 시장의 상장 종목 중에서만 뽑는다.
    """
    chooser = rng or random
    selected: Market = (
        chooser.choice(MARKETS) if market == "ANY" else market
    )

    try:
        total = await universe_size(selected)
        query = market_query(selected)
        for _ in range(5):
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
