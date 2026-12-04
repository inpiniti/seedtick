"""순수 결정론적 스윙 퀀트 계산 모듈 (외부 네트워크/브로커 I/O 없음).

`laya-fine-tuning/swing_factors.py`의 고유 모멘텀(idio_ir_120/60)·유동성·국면 로직과
24권 스윙 전략서(VCP·분배일·FTD·포켓 피봇·역변동성 사이징·리스크 헌법)를 순수 파이썬으로 구현한다.
"""

from __future__ import annotations

import statistics
from typing import Any

from app.domains.stock_tools.swing_models import (
    AllocationItem,
    BaseCandleInfo,
    BoxRange,
    ChartPatternsResponse,
    DistributionFtdResponse,
    IndexStageItem,
    MaAndCandlesResponse,
    MaDistanceItem,
    MarketBreadthResponse,
    PositionSizingRequest,
    PositionSizingResponse,
    SwingCandidateItem,
    SwingLevelsResponse,
    TradeRiskRewardRequest,
    TradeRiskRewardResponse,
    VolumeSupplyResponse,
)

# 11개 SPDR 미국 섹터 ETF
SECTOR_ETFS: list[tuple[str, str]] = [
    ("XLK", "Tech"),
    ("XLF", "Fin"),
    ("XLE", "Energy"),
    ("XLV", "Health"),
    ("XLI", "Ind"),
    ("XLY", "ConsDisc"),
    ("XLP", "ConsStpl"),
    ("XLU", "Utilities"),
    ("XLB", "Materials"),
    ("XLRE", "RealEstate"),
    ("XLC", "Comm"),
]

# laya-fine-tuning 기본 유니버스 + S&P500/나스닥100 핵심 대표 대형주 (오프라인 폴백 겸용)
DEFAULT_US_UNIVERSE: list[tuple[str, str, str]] = [
    ("AAPL", "Apple", "Tech"),
    ("MSFT", "Microsoft", "Tech"),
    ("NVDA", "NVIDIA", "Semi"),
    ("AVGO", "Broadcom", "Semi"),
    ("AMD", "AMD", "Semi"),
    ("AMAT", "Applied Materials", "Semi"),
    ("LRCX", "Lam Research", "Semi"),
    ("MU", "Micron", "Semi"),
    ("ARM", "Arm Holdings", "Semi"),
    ("ADI", "Analog Devices", "Semi"),
    ("TXN", "Texas Instruments", "Semi"),
    ("TSM", "TSMC", "Semi"),
    ("QCOM", "Qualcomm", "Semi"),
    ("KLAC", "KLA", "Semi"),
    ("MRVL", "Marvell", "Semi"),
    ("ORCL", "Oracle", "Tech"),
    ("CRM", "Salesforce", "Tech"),
    ("ADBE", "Adobe", "Tech"),
    ("ACN", "Accenture", "Tech"),
    ("PLTR", "Palantir", "Tech"),
    ("NOW", "ServiceNow", "Tech"),
    ("PANW", "Palo Alto Networks", "Tech"),
    ("CRWD", "CrowdStrike", "Tech"),
    ("INTU", "Intuit", "Tech"),
    ("SNPS", "Synopsys", "Tech"),
    ("CDNS", "Cadence", "Tech"),
    ("META", "Meta Platforms", "Comm"),
    ("GOOGL", "Alphabet", "Comm"),
    ("NFLX", "Netflix", "Comm"),
    ("DIS", "Disney", "Comm"),
    ("TMUS", "T-Mobile US", "Comm"),
    ("CMCSA", "Comcast", "Comm"),
    ("AMZN", "Amazon", "ConsDisc"),
    ("TSLA", "Tesla", "ConsDisc"),
    ("HD", "Home Depot", "ConsDisc"),
    ("LOW", "Lowe's", "ConsDisc"),
    ("BKNG", "Booking Holdings", "ConsDisc"),
    ("MCD", "McDonald's", "ConsDisc"),
    ("COST", "Costco", "ConsStpl"),
    ("WMT", "Walmart", "ConsStpl"),
    ("PG", "Procter & Gamble", "ConsStpl"),
    ("KO", "Coca-Cola", "ConsStpl"),
    ("PEP", "PepsiCo", "ConsStpl"),
    ("PM", "Philip Morris", "ConsStpl"),
    ("JPM", "JPMorgan Chase", "Fin"),
    ("BAC", "Bank of America", "Fin"),
    ("WFC", "Wells Fargo", "Fin"),
    ("GS", "Goldman Sachs", "Fin"),
    ("MS", "Morgan Stanley", "Fin"),
    ("V", "Visa", "Fin"),
    ("MA", "Mastercard", "Fin"),
    ("AXP", "American Express", "Fin"),
    ("SCHW", "Charles Schwab", "Fin"),
    ("SPGI", "S&P Global", "Fin"),
    ("MCO", "Moody's", "Fin"),
    ("BLK", "BlackRock", "Fin"),
    ("COF", "Capital One", "Fin"),
    ("LLY", "Eli Lilly", "Health"),
    ("UNH", "UnitedHealth", "Health"),
    ("JNJ", "Johnson & Johnson", "Health"),
    ("ABBV", "AbbVie", "Health"),
    ("MRK", "Merck", "Health"),
    ("TMO", "Thermo Fisher", "Health"),
    ("DHR", "Danaher", "Health"),
    ("ISRG", "Intuitive Surgical", "Health"),
    ("BSX", "Boston Scientific", "Health"),
    ("PFE", "Pfizer", "Health"),
    ("GE", "GE Aerospace", "Ind"),
    ("GEV", "GE Vernova", "Ind"),
    ("CAT", "Caterpillar", "Ind"),
    ("ETN", "Eaton", "Ind"),
    ("HON", "Honeywell", "Ind"),
    ("UNP", "Union Pacific", "Ind"),
    ("UBER", "Uber", "Ind"),
    ("RTX", "RTX Corp", "Ind"),
    ("LMT", "Lockheed Martin", "Ind"),
    ("DE", "Deere & Co", "Ind"),
    ("XOM", "Exxon Mobil", "Energy"),
    ("CVX", "Chevron", "Energy"),
    ("COP", "ConocoPhillips", "Energy"),
    ("SLB", "SLB", "Energy"),
    ("LIN", "Linde", "Materials"),
    ("NEM", "Newmont", "Materials"),
    ("FCX", "Freeport-McMoRan", "Materials"),
    ("NEE", "NextEra Energy", "Utilities"),
    ("CEG", "Constellation Energy", "Utilities"),
    ("VST", "Vistra", "Utilities"),
    ("PLD", "Prologis", "RealEstate"),
    ("AMT", "American Tower", "RealEstate"),
]

SECTOR_BY_SYMBOL: dict[str, str] = {sym: sec for sym, _, sec in DEFAULT_US_UNIVERSE}
NAME_BY_SYMBOL: dict[str, str] = {sym: name for sym, name, _ in DEFAULT_US_UNIVERSE}

SEASON_EXPOSURE_BANDS: dict[str, tuple[float, float]] = {
    "ICE_AGE": (0.0, 10.0),
    "THAW": (10.0, 40.0),
    "BOOM": (60.0, 100.0),
    "PULLBACK": (20.0, 50.0),
}


def sma(values: list[float], period: int) -> float | None:
    if len(values) < period or period <= 0:
        return None
    return sum(values[-period:]) / period


def slope_pct(values: list[float], period: int, lookback: int = 20) -> float | None:
    if len(values) < period + lookback:
        return None
    now_ma = sum(values[-period:]) / period
    prev_slice = values[-(period + lookback) : -lookback]
    if len(prev_slice) < period:
        return None
    prev_ma = sum(prev_slice) / period
    if prev_ma <= 0:
        return None
    return round((now_ma / prev_ma - 1.0) * 100.0, 2)


def rsi_14(closes: list[float], period: int = 14) -> float | None:
    if len(closes) <= period:
        return None
    gains: list[float] = []
    losses: list[float] = []
    for i in range(len(closes) - period, len(closes)):
        diff = closes[i] - closes[i - 1]
        gains.append(max(diff, 0.0))
        losses.append(max(-diff, 0.0))
    avg_gain = sum(gains) / period
    avg_loss = sum(losses) / period
    if avg_loss == 0:
        return 100.0
    rs = avg_gain / avg_loss
    return round(100.0 - (100.0 / (1.0 + rs)), 2)


def atr_14(candles: list[dict[str, Any]], period: int = 14) -> tuple[float | None, float | None]:
    if len(candles) < period + 1:
        return None, None
    trs: list[float] = []
    start = len(candles) - period
    for i in range(start, len(candles)):
        h = float(candles[i]["high"])
        low = float(candles[i]["low"])
        prev_c = float(candles[i - 1]["close"])
        tr = max(h - low, abs(h - prev_c), abs(low - prev_c))
        trs.append(tr)
    atr_val = sum(trs) / period
    last_close = float(candles[-1]["close"])
    natr_val = (atr_val / last_close) if last_close > 0 else None
    return round(atr_val, 4), (round(natr_val, 4) if natr_val is not None else None)


def classify_index_stage(symbol: str, name: str, candles: list[dict[str, Any]]) -> IndexStageItem:
    if not candles:
        return IndexStageItem(symbol=symbol, name=name)
    closes = [float(c["close"]) for c in candles]
    highs = [float(c["high"]) for c in candles]
    last_close = closes[-1]

    ma20 = sma(closes, 20)
    ma50 = sma(closes, 50)
    ma150 = sma(closes, 150)
    ma200 = sma(closes, 200)
    sl50 = slope_pct(closes, 50, 20)
    sl200 = slope_pct(closes, 200, 20)

    high_52w = max(highs[-252:]) if highs else last_close
    dd_52w = round((last_close / high_52w - 1.0) * 100.0, 2) if high_52w > 0 else None

    if ma20 and ma50 and ma150 and ma200:
        if ma20 > ma50 > ma150 > ma200:
            alignment = "정배열"
        elif ma20 < ma50 < ma150 < ma200:
            alignment = "역배열"
        else:
            alignment = "혼재"
    else:
        alignment = "혼재"

    # 주가 4단계 휴리스틱 (1: 바닥/수렴, 2: 상승, 3: 천정/과열둔화, 4: 하락)
    stage_hint = 1
    if ma200 is not None and ma50 is not None:
        if last_close > ma200 and last_close > ma50 and (sl200 or 0.0) >= 0:
            stage_hint = 2
        elif last_close < ma200 and (sl200 or 0.0) < 0:
            stage_hint = 4
        elif last_close > ma200 and last_close < ma50:
            stage_hint = 3
        else:
            stage_hint = 1

    weekly_trend = "보합"
    if len(closes) >= 20:
        ret_4w = closes[-1] / closes[-20] - 1.0
        if ret_4w > 0.015:
            weekly_trend = "상승"
        elif ret_4w < -0.015:
            weekly_trend = "하락"

    return IndexStageItem(
        symbol=symbol,
        name=name,
        close=round(last_close, 2),
        sma20=round(ma20, 2) if ma20 is not None else None,
        sma50=round(ma50, 2) if ma50 is not None else None,
        sma150=round(ma150, 2) if ma150 is not None else None,
        sma200=round(ma200, 2) if ma200 is not None else None,
        slope_50d=sl50,
        slope_200d=sl200,
        stage_hint=stage_hint,
        ma_alignment=alignment,
        drawdown_52w_pct=dd_52w,
        weekly_trend=weekly_trend,
    )


def detect_distribution_and_ftd(
    market: str, index_symbol: str, candles: list[dict[str, Any]]
) -> DistributionFtdResponse:
    """윌리엄 오닐 분배일(25거래일 롤링) 및 팔로스루 데이(FTD) 탐지기."""
    if len(candles) < 10:
        return DistributionFtdResponse(
            market=market, index_symbol=index_symbol, available=False, note="일봉 데이터가 부족합니다."
        )

    window = candles[-26:]  # 최근 25거래일 변화 측정을 위해 26개 사용
    dist_dates: list[str] = []
    for i in range(1, len(window)):
        prev_c = float(window[i - 1]["close"])
        prev_v = int(window[i - 1]["volume"])
        curr_c = float(window[i]["close"])
        curr_v = int(window[i]["volume"])
        if prev_c > 0 and curr_c <= prev_c * 0.998 and curr_v > prev_v:
            dist_dates.append(str(window[i]["time"])[:10])

    # 최근 20봉 최저점 이후 랠리 시도 일수 & FTD 탐색
    recent = candles[-20:]
    low_idx = min(range(len(recent)), key=lambda idx: float(recent[idx]["low"]))
    rally_attempt_day = max(0, len(recent) - 1 - low_idx)
    ftd_detected = False
    ftd_date: str | None = None
    ftd_gain_pct: float | None = None
    ftd_vol_vs_prev_pct: float | None = None

    for offset in range(low_idx + 4, len(recent)):
        prev_c = float(recent[offset - 1]["close"])
        curr_c = float(recent[offset]["close"])
        prev_v = int(recent[offset - 1]["volume"])
        curr_v = int(recent[offset]["volume"])
        if prev_c <= 0 or prev_v <= 0:
            continue
        gain_pct = (curr_c / prev_c - 1.0) * 100.0
        vol_chg_pct = (curr_v / prev_v - 1.0) * 100.0
        if gain_pct >= 1.25 and curr_v > prev_v:
            ftd_detected = True
            ftd_date = str(recent[offset]["time"])[:10]
            ftd_gain_pct = round(gain_pct, 2)
            ftd_vol_vs_prev_pct = round(vol_chg_pct, 1)

    dist_count = len(dist_dates)
    if dist_count >= 6:
        status_hint = "조정"
    elif dist_count >= 4:
        status_hint = "압박받는 상승"
    elif ftd_detected:
        status_hint = "확인된 상승"
    elif rally_attempt_day >= 1:
        status_hint = "랠리 시도"
    else:
        status_hint = "조정"

    return DistributionFtdResponse(
        market=market,
        index_symbol=index_symbol,
        distribution_days_25d=dist_count,
        distribution_dates=dist_dates,
        rally_attempt_day=rally_attempt_day,
        ftd_detected=ftd_detected,
        ftd_date=ftd_date,
        ftd_gain_pct=ftd_gain_pct,
        ftd_vol_vs_prev_pct=ftd_vol_vs_prev_pct,
        status_hint=status_hint,
        available=True,
    )


def compute_breadth_from_universe(
    market: str,
    us_date: str,
    candles_by_symbol: dict[str, list[dict[str, Any]]],
    spy_candles: list[dict[str, Any]],
    source: str = "ondemand",
) -> MarketBreadthResponse:
    total = 0
    above20 = 0
    above50 = 0
    above200 = 0
    above50_5d_ago = 0
    cnt_5d_ago = 0
    new_high = 0
    new_low = 0
    adv_20d = 0
    dec_20d = 0

    for candles in candles_by_symbol.values():
        if len(candles) < 55:
            continue
        closes = [float(c["close"]) for c in candles]
        highs = [float(c["high"]) for c in candles]
        lows = [float(c["low"]) for c in candles]
        total += 1
        c_now = closes[-1]

        ma20 = sma(closes, 20)
        ma50 = sma(closes, 50)
        ma200 = sma(closes, 200)
        if ma20 is not None and c_now > ma20:
            above20 += 1
        if ma50 is not None and c_now > ma50:
            above50 += 1
        if ma200 is not None and c_now > ma200:
            above200 += 1

        if len(closes) >= 56:
            ma50_prev = sum(closes[-55:-5]) / 50.0
            cnt_5d_ago += 1
            if closes[-6] > ma50_prev:
                above50_5d_ago += 1

        look_252_h = highs[-252:]
        look_252_l = lows[-252:]
        if look_252_h and c_now >= max(look_252_h) * 0.99:
            new_high += 1
        if look_252_l and c_now <= min(look_252_l) * 1.01:
            new_low += 1

        if len(closes) >= 21 and closes[-21] > 0:
            if c_now > closes[-21]:
                adv_20d += 1
            else:
                dec_20d += 1

    if total == 0:
        return MarketBreadthResponse(
            market=market, us_date=us_date, available=False, note="시장폭 계산 대상 종목이 없습니다."
        )

    pct20 = round(above20 / total * 100.0, 1)
    pct50 = round(above50 / total * 100.0, 1)
    pct200 = round(above200 / total * 100.0, 1)
    pct50_prev = round(above50_5d_ago / cnt_5d_ago * 100.0, 1) if cnt_5d_ago > 0 else pct50
    ad_ratio = round(adv_20d / max(1, dec_20d), 2)

    divergence: str = "없음"
    if len(spy_candles) >= 21:
        spy_c = [float(c["close"]) for c in spy_candles]
        spy_ret_20d = (spy_c[-1] / spy_c[-21] - 1.0) * 100.0 if spy_c[-21] > 0 else 0.0
        if spy_ret_20d > 1.0 and (pct50 - pct50_prev) < -5.0:
            divergence = "약세"
        elif spy_ret_20d < -1.0 and (pct50 - pct50_prev) > 5.0:
            divergence = "강세"

    return MarketBreadthResponse(
        market=market,
        us_date=us_date,
        universe_size=total,
        above_ma20_pct=pct20,
        above_ma50_pct=pct50,
        above_ma200_pct=pct200,
        above_ma50_5d_ago_pct=pct50_prev,
        new_high_52w_count=new_high,
        new_low_52w_count=new_low,
        ad_ratio_20d=ad_ratio,
        index_vs_breadth_divergence=divergence,  # type: ignore[arg-type]
        source=source,
        available=True,
    )


def compute_swing_candidates_from_bars(
    candles_by_symbol: dict[str, list[dict[str, Any]]],
    spy_candles: list[dict[str, Any]],
    season: str = "THAW",
    focus_sectors: list[str] | None = None,
    limit: int = 12,
) -> tuple[int, int, list[SwingCandidateItem]]:
    """laya-fine-tuning/swing_factors.py + 미너비니 트렌드 템플릿(0~8점) 결합 스캐너."""
    spy_closes = [float(c["close"]) for c in spy_candles]
    spy_rets = [
        (spy_closes[i] / spy_closes[i - 1] - 1.0)
        for i in range(1, len(spy_closes))
        if spy_closes[i - 1] > 0
    ]

    raw_rows: list[dict[str, Any]] = []
    scanned = 0
    for sym, candles in candles_by_symbol.items():
        if sym in {"SPY", "BRK.A", "GOOG", "BTC"} or len(candles) < 130:
            continue
        scanned += 1
        closes = [float(c["close"]) for c in candles]
        highs = [float(c["high"]) for c in candles]
        lows = [float(c["low"]) for c in candles]
        vols = [int(c["volume"]) for c in candles]

        close = closes[-1]
        dvols = [closes[i] * vols[i] for i in range(-20, 0)]
        med_dvol = statistics.median(dvols) if dvols else 0.0
        if close < 5.0 or med_dvol < 20_000_000.0:
            continue

        ma50 = sma(closes, 50) or 0.0
        ma150 = sma(closes, 150) or (sma(closes, 120) or 0.0)
        ma200 = sma(closes, 200) or ma150
        sl200 = slope_pct(closes, 200, 20) or 0.0
        high_52w = max(highs[-252:])
        low_52w = min(lows[-252:])
        dist_high_pct = (close / high_52w - 1.0) * 100.0 if high_52w > 0 else 0.0
        dist_low_pct = (close / low_52w - 1.0) * 100.0 if low_52w > 0 else 0.0

        # 미너비니 트렌드 템플릿 8조건 채점
        tt_checks = [
            close > ma150 and close > ma200,
            ma150 > ma200,
            sl200 > 0,
            ma50 > ma150 and ma50 > ma200,
            close > ma50,
            dist_low_pct >= 30.0,
            dist_high_pct >= -25.0,
            med_dvol >= 50_000_000.0,
        ]
        tt_score = sum(1 for ok in tt_checks if ok)

        # 고유 모멘텀 (idio_ir_120, idio_ir_60)
        rets = [(closes[i] / closes[i - 1] - 1.0) for i in range(1, len(closes)) if closes[i - 1] > 0]
        n_overlap = min(len(rets), len(spy_rets))
        idio_60 = 0.0
        idio_120 = 0.0
        if n_overlap >= 60:
            r_sub = rets[-n_overlap:]
            s_sub = spy_rets[-n_overlap:]
            r60 = r_sub[-60:]
            s60 = s_sub[-60:]
            mean_r = sum(r60) / 60.0
            mean_s = sum(s60) / 60.0
            var_s = sum((x - mean_s) ** 2 for x in s60) / 60.0
            cov = sum((r60[i] - mean_r) * (s60[i] - mean_s) for i in range(60)) / 60.0
            beta = (cov / var_s) if var_s > 1e-9 else 1.0
            idio_series = [r_sub[i] - beta * s_sub[i] for i in range(len(r_sub))]
            idio_vol_60 = max(0.08, statistics.pstdev(idio_series[-60:]))
            idio_60 = sum(idio_series[-60:]) / idio_vol_60
            if len(idio_series) >= 120:
                idio_120 = sum(idio_series[-120:]) / idio_vol_60
            else:
                idio_120 = idio_60 * 1.5

        ret_5d = ((close / closes[-6]) - 1.0) * 100.0 if len(closes) >= 6 and closes[-6] > 0 else 0.0
        _, natr = atr_14(candles, 14)
        natr_val = natr if natr is not None else 0.025
        sector = SECTOR_BY_SYMBOL.get(sym, "Other")

        raw_rows.append(
            {
                "symbol": sym,
                "name": NAME_BY_SYMBOL.get(sym, sym),
                "sector": sector,
                "close": round(close, 2),
                "med_dvol_20m": round(med_dvol / 1_000_000.0, 1),
                "idio_120": idio_120,
                "idio_60": idio_60,
                "ret_5d": round(ret_5d, 2),
                "natr_14": round(natr_val, 4),
                "tt_score": tt_score,
                "dist_high_pct": round(dist_high_pct, 2),
                "dist_low_pct": round(dist_low_pct, 2),
            }
        )

    if not raw_rows:
        return scanned, 0, []

    # 횡단면 순위 계산 (1~99 백분위 및 laya v3 factor_score)
    def _pct_ranks(key: str, higher_better: bool = True) -> dict[str, float]:
        ordered = sorted(raw_rows, key=lambda r: float(r[key]), reverse=not higher_better)
        n = max(1, len(ordered) - 1)
        return {r["symbol"]: idx / n for idx, r in enumerate(ordered)}

    r120 = _pct_ranks("idio_120", True)
    r60 = _pct_ranks("idio_60", True)
    r5 = _pct_ranks("ret_5d", True)
    rnatr = _pct_ranks("natr_14", True)

    focus_set = {s.strip().lower() for s in (focus_sectors or []) if s.strip()}
    candidates: list[SwingCandidateItem] = []
    for row in raw_rows:
        sym = row["symbol"]
        cs120 = r120[sym] - 0.5
        cs60 = r60[sym] - 0.5
        cs5 = r5[sym] - 0.5
        cs_natr = rnatr[sym] - 0.5
        factor_score = 0.45 * cs120 + 0.25 * cs60 - 0.15 * cs5 - 0.15 * cs_natr
        if focus_set and row["sector"].lower() in focus_set:
            factor_score += 0.08

        setup_hint = "추세 눌림목" if row["ret_5d"] < 0 else "신고가 돌파권" if row["dist_high_pct"] >= -5.0 else "2단계 추세"
        if row["tt_score"] < 5:
            continue

        candidates.append(
            SwingCandidateItem(
                symbol=sym,
                name=row["name"],
                sector=row["sector"],
                close=row["close"],
                med_dvol_20m=row["med_dvol_20m"],
                rs_rank_120d=max(1, min(99, round(r120[sym] * 98 + 1))),
                rs_rank_60d=max(1, min(99, round(r60[sym] * 98 + 1))),
                trend_template_score=row["tt_score"],
                dist_52w_high_pct=row["dist_high_pct"],
                dist_52w_low_pct=row["dist_low_pct"],
                natr_14=row["natr_14"],
                ret_5d=row["ret_5d"],
                factor_score=round(factor_score, 4),
                setup_hint=setup_hint,
            )
        )

    candidates.sort(key=lambda item: item.factor_score, reverse=True)
    return scanned, len(candidates), candidates[: max(1, limit)]


def detect_chart_patterns(symbol: str, candles: list[dict[str, Any]]) -> ChartPatternsResponse:
    if len(candles) < 40:
        return ChartPatternsResponse(symbol=symbol, available=False, note="패턴 탐지용 일봉이 부족합니다.")

    recent = candles[-75:]  # 약 15주
    closes = [float(c["close"]) for c in recent]
    highs = [float(c["high"]) for c in recent]
    lows = [float(c["low"]) for c in recent]
    last_close = closes[-1]

    # 3구간 파동 폭(T1 -> T2 -> T3) 비교로 VCP 수축 여부 탐지
    seg_len = max(10, len(recent) // 3)
    segments = [recent[0:seg_len], recent[seg_len : 2 * seg_len], recent[2 * seg_len :]]
    contractions: list[float] = []
    for seg in segments:
        if not seg:
            continue
        sh = max(float(c["high"]) for c in seg)
        sl = min(float(c["low"]) for c in seg)
        depth = round((sh - sl) / sh * 100.0, 2) if sh > 0 else 0.0
        contractions.append(depth)

    base_high = max(highs)
    base_low = min(lows)
    base_depth = round((base_high - base_low) / base_high * 100.0, 2) if base_high > 0 else None
    is_vcp = (
        len(contractions) >= 3
        and contractions[0] > contractions[1] > contractions[2]
        and contractions[-1] <= 12.0
    )
    is_flat_base = base_depth is not None and base_depth <= 15.0
    # 컵위드핸들 휴리스틱: 중간 깊이 12~35% + 마지막 구간 타이트(<=10%) + 고점 근접
    is_cup_handle = (
        base_depth is not None
        and 12.0 <= base_depth <= 35.0
        and contractions[-1] <= 10.0
        and last_close >= base_high * 0.90
    )

    pivot = round(max(highs[-20:]), 2)
    pivot_dist_pct = round((last_close / pivot - 1.0) * 100.0, 2) if pivot > 0 else None

    recent_breakout_date: str | None = None
    if len(recent) >= 25:
        prior_20_high = max(highs[-25:-5])
        for bar in recent[-5:]:
            if float(bar["close"]) > prior_20_high:
                recent_breakout_date = str(bar["time"])[:10]

    if is_vcp:
        pattern_type = "VCP"
    elif is_cup_handle:
        pattern_type = "컵위드핸들"
    elif is_flat_base:
        pattern_type = "플랫베이스"
    elif recent_breakout_date:
        pattern_type = "박스돌파"
    else:
        pattern_type = "없음"

    if pattern_type in {"VCP", "컵위드핸들", "플랫베이스"} and (base_depth or 100) <= 25.0:
        quality: str = "A"
    elif pattern_type != "없음":
        quality = "B"
    elif (base_depth or 100) > 40.0:
        quality = "실패"
    else:
        quality = "C"

    return ChartPatternsResponse(
        symbol=symbol,
        base_weeks=max(1, len(recent) // 5),
        base_depth_pct=base_depth,
        contractions=contractions,
        is_vcp_candidate=is_vcp,
        is_cup_handle_candidate=is_cup_handle,
        is_flat_base=is_flat_base,
        pivot_price=pivot,
        pivot_distance_pct=pivot_dist_pct,
        recent_breakout_date=recent_breakout_date,
        pattern_type=pattern_type,
        base_quality=quality,  # type: ignore[arg-type]
        available=True,
    )


def analyze_ma_and_candles(symbol: str, candles: list[dict[str, Any]]) -> MaAndCandlesResponse:
    if len(candles) < 20:
        return MaAndCandlesResponse(symbol=symbol, available=False, note="일봉 데이터가 부족합니다.")

    closes = [float(c["close"]) for c in candles]
    last_close = closes[-1]

    daily_mas: list[MaDistanceItem] = []
    daily_map: dict[int, float | None] = {}
    for period in (5, 10, 20, 50, 150, 200):
        val = sma(closes, period)
        daily_map[period] = val
        dist = round((last_close / val - 1.0) * 100.0, 2) if (val and val > 0) else None
        daily_mas.append(
            MaDistanceItem(period=period, value=round(val, 2) if val else None, dist_pct=dist)
        )

    # 주봉 근사 (5거래일 단위 샘플링)
    weekly_closes = closes[::-5][::-1]
    weekly_mas: list[MaDistanceItem] = []
    weekly_map: dict[int, float | None] = {}
    for w_period in (10, 30, 40):
        val = sma(weekly_closes, w_period)
        weekly_map[w_period] = val
        dist = round((last_close / val - 1.0) * 100.0, 2) if (val and val > 0) else None
        weekly_mas.append(
            MaDistanceItem(period=w_period, value=round(val, 2) if val else None, dist_pct=dist)
        )

    ma20 = daily_map[20]
    ma50 = daily_map[50]
    ma150 = daily_map[150]
    ma200 = daily_map[200]
    if ma20 and ma50 and ma150 and ma200:
        if ma20 > ma50 > ma150 > ma200:
            ma_alignment = "정배열"
        elif ma20 < ma50 < ma150 < ma200:
            ma_alignment = "역배열"
        else:
            ma_alignment = "혼재"
    elif ma20 and ma50 and ma20 > ma50:
        ma_alignment = "단기 정배열"
    else:
        ma_alignment = "혼재"

    spread_vals = [v for v in (ma20, ma50, ma150) if v is not None and v > 0]
    convergence = 0.0
    if len(spread_vals) >= 2 and last_close > 0:
        spread_pct = (max(spread_vals) - min(spread_vals)) / last_close * 100.0
        convergence = round(max(0.0, 100.0 - spread_pct * 4.0), 1)

    w10 = weekly_map[10]
    w30 = weekly_map[30]
    mtf_aligned = bool(
        ma20 and ma50 and ma20 > ma50 and last_close > ma50 and (w10 is None or w30 is None or w10 > w30)
    )
    overextended = bool(ma50 and ma50 > 0 and (last_close / ma50 - 1.0) > 0.25)

    candle_tags: list[str] = []
    for bar in candles[-10:]:
        o = float(bar["open"])
        h = float(bar["high"])
        low = float(bar["low"])
        c = float(bar["close"])
        span = h - low
        if span <= 0:
            continue
        body = abs(c - o)
        upper_wick = h - max(o, c)
        lower_wick = min(o, c) - low
        d_str = str(bar["time"])[:10]
        if c > o and body / span >= 0.65 and (c / max(o, 1e-6) - 1.0) >= 0.03:
            candle_tags.append(f"{d_str}:장대양봉")
        elif lower_wick >= body * 2.0 and upper_wick <= body * 0.6:
            candle_tags.append(f"{d_str}:망치형")
        elif upper_wick >= body * 2.0 and upper_wick / span >= 0.4:
            candle_tags.append(f"{d_str}:긴위꼬리")
        elif body / span <= 0.15:
            candle_tags.append(f"{d_str}:도지")

    return MaAndCandlesResponse(
        symbol=symbol,
        close=round(last_close, 2),
        daily_mas=daily_mas,
        weekly_mas=weekly_mas,
        ma_alignment=ma_alignment,
        ma_convergence_score=convergence,
        mtf_aligned=mtf_aligned,
        recent_candles=candle_tags[-5:],
        overextended=overextended,
        available=True,
    )


def compute_swing_levels(symbol: str, candles: list[dict[str, Any]]) -> SwingLevelsResponse:
    if len(candles) < 20:
        return SwingLevelsResponse(symbol=symbol, available=False, note="스윙 지지/저항용 일봉이 부족합니다.")

    closes = [float(c["close"]) for c in candles]
    highs = [float(c["high"]) for c in candles]
    lows = [float(c["low"]) for c in candles]
    last_close = closes[-1]

    def _box(n: int) -> BoxRange:
        slice_h = highs[-n:]
        slice_l = lows[-n:]
        hi = max(slice_h)
        lo = min(slice_l)
        width = round((hi - lo) / lo * 100.0, 2) if lo > 0 else None
        return BoxRange(high=round(hi, 2), low=round(lo, 2), width_pct=width)

    atr_val, natr_val = atr_14(candles, 14)
    ma10 = sma(closes, 10)
    ma20 = sma(closes, 20)
    ma50 = sma(closes, 50)

    def _dist_atr(ma: float | None) -> float | None:
        if ma is None or atr_val is None or atr_val <= 0:
            return None
        return round((last_close - ma) / atr_val, 2)

    recent_40 = candles[-40:]
    avg_body = sum(abs(float(b["close"]) - float(b["open"])) for b in recent_40) / len(recent_40)
    avg_vol = sum(int(b["volume"]) for b in recent_40) / len(recent_40)
    base_candle: BaseCandleInfo | None = None
    for b in reversed(recent_40):
        o = float(b["open"])
        c = float(b["close"])
        v = int(b["volume"])
        if c > o and (c - o) >= 1.8 * avg_body and v >= 1.6 * avg_vol:
            base_candle = BaseCandleInfo(
                date=str(b["time"])[:10],
                midpoint=round((o + c) / 2.0, 2),
                gain_pct=round((c / o - 1.0) * 100.0, 2) if o > 0 else 0.0,
            )
            break

    supports = sorted(
        {
            round(val, 2)
            for val in (min(lows[-20:]), ma20, ma50, base_candle.midpoint if base_candle else None)
            if val is not None and val < last_close
        },
        reverse=True,
    )
    resistances = sorted(
        {
            round(val, 2)
            for val in (max(highs[-20:]), max(highs[-60:]))
            if val is not None and val > last_close
        }
    )

    prev_bar = candles[-2] if len(candles) >= 2 else candles[-1]
    prev_range = float(prev_bar["high"]) - float(prev_bar["low"])
    vb_level = round(float(candles[-1]["open"]) + 0.5 * prev_range, 2)

    return SwingLevelsResponse(
        symbol=symbol,
        last_close=round(last_close, 2),
        box_20d=_box(20),
        box_60d=_box(60),
        atr_14=atr_val,
        natr_14=natr_val,
        dist_ma10_atr=_dist_atr(ma10),
        dist_ma20_atr=_dist_atr(ma20),
        dist_ma50_atr=_dist_atr(ma50),
        base_candle=base_candle,
        supports=supports,
        resistances=resistances,
        volatility_breakout_level=vb_level,
        available=True,
    )


def analyze_volume_supply(
    symbol: str, candles: list[dict[str, Any]], kr_flow: dict[str, Any] | None = None
) -> VolumeSupplyResponse:
    if len(candles) < 51:
        return VolumeSupplyResponse(symbol=symbol, available=False, note="거래량 분석용 일봉이 부족합니다.")

    vols = [int(c["volume"]) for c in candles]
    vol_sma50 = sum(vols[-50:]) / 50.0
    today_rvol = round(vols[-1] / vol_sma50, 2) if vol_sma50 > 0 else None
    dryup_days = sum(1 for v in vols[-20:] if vol_sma50 > 0 and v <= vol_sma50 * 0.6)

    # 포켓 피봇: 최근 5일 내 양봉 중, 직전 10거래일 내 하락일 최대 거래량 돌파 여부
    pocket_pivot = False
    for idx in range(len(candles) - 5, len(candles)):
        if idx < 11:
            continue
        curr_c = float(candles[idx]["close"])
        prev_c = float(candles[idx - 1]["close"])
        curr_v = int(candles[idx]["volume"])
        if curr_c <= prev_c:
            continue
        down_vols = [
            int(candles[j]["volume"])
            for j in range(idx - 10, idx)
            if float(candles[j]["close"]) < float(candles[j - 1]["close"])
        ]
        if down_vols and curr_v > max(down_vols):
            pocket_pivot = True
            break

    up_vol = 0
    down_vol = 0
    acc_20 = 0
    dist_20 = 0
    for i in range(len(candles) - 50, len(candles)):
        c = float(candles[i]["close"])
        pc = float(candles[i - 1]["close"])
        v = int(candles[i]["volume"])
        pv = int(candles[i - 1]["volume"])
        if c >= pc:
            up_vol += v
        else:
            down_vol += v
        if i >= len(candles) - 20 and pc > 0:
            if c > pc and v > pv:
                acc_20 += 1
            elif c <= pc * 0.998 and v > pv:
                dist_20 += 1

    ud_ratio = round(up_vol / max(1, down_vol), 2)
    if pocket_pivot or (ud_ratio >= 1.25 and acc_20 >= dist_20):
        verdict: str = "매집"
    elif dist_20 >= 5 or ud_ratio < 0.85:
        verdict = "분배"
    else:
        verdict = "중립"

    return VolumeSupplyResponse(
        symbol=symbol,
        vol_sma50=round(vol_sma50, 0),
        today_rvol_50d=today_rvol,
        dryup_days_in_base=dryup_days,
        pocket_pivot_5d=pocket_pivot,
        up_down_vol_ratio_50d=ud_ratio,
        accumulation_days_20d=acc_20,
        distribution_days_20d=dist_20,
        kr_flow=kr_flow or {},
        supply_verdict=verdict,  # type: ignore[arg-type]
        available=True,
    )


def calc_trade_risk_reward_pure(req: TradeRiskRewardRequest) -> TradeRiskRewardResponse:
    """고슴도치(14번) 순수 계산: -8% 손절 상한, 피벗 +5% 추격 금지, 손익비 계산."""
    entry = float(req.entry_price)
    pivot = float(req.pivot_price) if req.pivot_price and req.pivot_price > 0 else entry
    hard_cap = round(entry * 0.92, 4)

    lower_supports = [s for s in req.supports if 0 < s < entry]
    if lower_supports:
        suggested = max(lower_supports) * 0.99
    elif req.atr_14 and req.atr_14 > 0:
        suggested = entry - 1.5 * req.atr_14
    else:
        suggested = entry * 0.93

    effective = max(suggested, hard_cap)
    stop_pct = round((effective / entry - 1.0) * 100.0, 2) if entry > 0 else -8.0

    chase_pct = round((entry / pivot - 1.0) * 100.0, 2) if pivot > 0 else 0.0
    within_chase = chase_pct <= 5.0

    higher_res = sorted(r for r in req.resistances if r > entry)
    risk = max(entry - effective, entry * 0.01)
    t1 = higher_res[0] if higher_res else round(entry + 2.0 * risk, 2)
    t2 = higher_res[1] if len(higher_res) > 1 else round(entry + 3.0 * risk, 2)
    rr = round((t1 - entry) / risk, 2) if risk > 0 else 0.0

    passed = within_chase and rr >= 1.5 and stop_pct >= -8.0
    return TradeRiskRewardResponse(
        symbol=req.symbol.upper(),
        suggested_stop_price=round(suggested, 2),
        stop_loss_pct=stop_pct,
        hard_cap_stop_price=round(hard_cap, 2),
        effective_stop_price=round(effective, 2),
        chase_pct_from_pivot=chase_pct,
        within_chase_limit=within_chase,
        target_1=round(t1, 2),
        target_2=round(t2, 2),
        rr_ratio=rr,
        max_60d_gap_down_pct=req.max_60d_gap_down_pct,
        passed=passed,
    )


def calc_position_sizing_pure(req: PositionSizingRequest) -> PositionSizingResponse:
    """거북이(15번) 순수 계산: 계절 밴드 클램핑·종목 20%·섹터 1종목·1회 리스크 1.5% 배분."""
    min_band, max_band = SEASON_EXPOSURE_BANDS[req.season]
    clamped = round(min(max_band, max(min_band, req.target_exposure_pct)), 2)

    current_exposure = sum(h.weight_pct for h in req.holdings)
    remaining_room = max(0.0, clamped - current_exposure)
    max_per_sector = 2 if req.season == "BOOM" else 1

    sector_counts: dict[str, int] = {}
    sector_weights: dict[str, float] = {}
    for h in req.holdings:
        sec = h.sector or "Other"
        sector_counts[sec] = sector_counts.get(sec, 0) + 1
        sector_weights[sec] = round(sector_weights.get(sec, 0.0) + h.weight_pct, 2)

    allocations: list[AllocationItem] = []
    violations: list[str] = []

    for cand in req.candidates:
        if remaining_room < 1.0:
            break
        sym = cand.symbol.upper()
        sec = cand.sector or "Other"

        if cand.is_existing_holding:
            if cand.existing_pnl_pct <= 0:
                violations.append(f"{sym}: 손실 중 물타기 금지 (PnL {cand.existing_pnl_pct:.1f}%)")
                continue
            action: str = "PYRAMID_ADD"
        else:
            if sector_counts.get(sec, 0) >= max_per_sector:
                violations.append(f"{sym}: 섹터 {sec} 한도({max_per_sector}) 초과")
                continue
            action = "NEW_BUY"

        stop_abs_pct = max(1.0, abs(cand.stop_loss_pct))
        # 1회 거래 최대 계좌 손실 1.5% 기준 상한 비중
        risk_cap_weight = min(20.0, (1.5 / stop_abs_pct) * 100.0)
        inv_vol_weight = min(20.0, (0.006 / max(cand.natr_14, 0.01)) * 100.0)
        desired_total = min(20.0, risk_cap_weight, inv_vol_weight)
        delta_weight = min(remaining_room, max(0.0, desired_total - cand.existing_weight_pct))
        if delta_weight < 1.0:
            continue

        order_usd = round(req.equity_usd * (delta_weight / 100.0), 2)
        risk_at_stop = round(delta_weight * (stop_abs_pct / 100.0), 2)

        allocations.append(
            AllocationItem(
                symbol=sym,
                sector=sec,
                action=action,  # type: ignore[arg-type]
                weight_pct=round(delta_weight, 2),
                order_usd=order_usd,
                risk_at_stop_pct=risk_at_stop,
            )
        )
        remaining_room -= delta_weight
        if not cand.is_existing_holding:
            sector_counts[sec] = sector_counts.get(sec, 0) + 1
        sector_weights[sec] = round(sector_weights.get(sec, 0.0) + delta_weight, 2)

    return PositionSizingResponse(
        clamped_exposure_pct=clamped,
        allocations=allocations,
        sector_weights=sector_weights,
        violations=violations,
    )


def compute_synthetic_fear_greed(
    vix: float | None, vix_term_ratio: float | None, rsi_spy: float | None
) -> tuple[float, str]:
    """VIX·기간구조·SPY RSI 기반 0~100 합성 공포·탐욕 대용 지수."""
    score = 50.0
    if vix is not None:
        # VIX 12 -> ~82, VIX 20 -> 50, VIX 35 -> ~10
        score = max(5.0, min(95.0, 100.0 - (vix - 10.0) * 3.0))
    if rsi_spy is not None:
        score = score * 0.65 + rsi_spy * 0.35
    if vix_term_ratio is not None and vix_term_ratio > 1.02:
        score = max(5.0, score - 12.0)

    score = round(max(0.0, min(100.0, score)), 1)
    if score <= 25:
        zone = "극단공포"
    elif score <= 45:
        zone = "공포"
    elif score <= 55:
        zone = "중립"
    elif score <= 75:
        zone = "탐욕"
    else:
        zone = "극단탐욕"
    return score, zone
