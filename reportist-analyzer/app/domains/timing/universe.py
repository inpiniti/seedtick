"""타이밍 연습용 고정 종목 유니버스.

Yahoo 5분봉은 최근 60거래일만 제공하므로, 종목 풀은 네트워크 없이 결정적으로 뽑는다.
"""
from __future__ import annotations

import random
from typing import Literal

US_SYMBOLS: tuple[str, ...] = (
    "AAPL", "MSFT", "NVDA", "AMZN", "META", "GOOGL", "TSLA", "AMD",
    "NFLX", "AVGO", "CRM", "ORCL", "COIN", "PLTR", "HOOD", "SOFI",
    "RBLX", "UBER", "ABNB", "SHOP", "PYPL", "INTC", "MU", "QCOM",
    "TXN", "AMAT", "LRCX", "SMCI", "ARM", "TSM", "JPM", "V", "WMT", "COST",
)

KR_SYMBOLS: tuple[tuple[str, str], ...] = (
    ("005930", "삼성전자"),
    ("005935", "삼성전자우"),
    ("000660", "SK하이닉스"),
    ("035420", "NAVER"),
    ("035720", "카카오"),
    ("373220", "LG에너지솔루션"),
    ("000270", "기아"),
    ("012330", "현대모비스"),
    ("068270", "셀트리온"),
    ("051910", "LG화학"),
    ("006400", "삼성SDI"),
    ("105560", "KB금융"),
    ("055550", "신한지주"),
    ("032830", "삼성생명"),
    ("009150", "삼성전기"),
    ("247540", "에코프로비엠"),
    ("086520", "에코프로"),
    ("091990", "셀트리온헬스케어"),
    ("402340", "SK스퀘어"),
    ("034020", "두산에너빌리티"),
)


def pick_symbol(
    market: Literal["KR", "US", "ANY"] = "ANY",
    rng: random.Random | None = None,
) -> tuple[str, str, Literal["KR", "US"]]:
    """시장과 종목을 랜덤으로 고른다. (심볼, 이름, 시장) 반환."""
    chooser = rng or random
    selected_market: Literal["KR", "US"]
    if market == "ANY":
        selected_market = chooser.choice(("KR", "US"))
    else:
        selected_market = market

    if selected_market == "KR":
        code, name = chooser.choice(KR_SYMBOLS)
        return code, name, "KR"
    symbol = chooser.choice(US_SYMBOLS)
    return symbol, symbol, "US"
