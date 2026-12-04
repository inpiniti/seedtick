"""SwingToolsService: AI 스윙 위원회 23개 결정론적 도구 & 일일 배치 스냅샷 서비스."""

from __future__ import annotations

import asyncio
import logging
import re
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any

import httpx

from app.domains.report.datapack_builder import UA, DataPackBuilder, _parse_naver_num
from app.domains.screener.chart_service import ChartService
from app.domains.screener.clients.dataroma import DataromaClient
from app.domains.stock_tools.service import StockToolsService, _extract_keywords, _naver_totals
from app.domains.stock_tools.swing_macro import (
    extract_yfinance_earnings_and_fundamentals,
    get_upcoming_macro_events,
)
from app.domains.stock_tools.swing_models import (
    AgentAccuracyItem,
    AgentAccuracyResponse,
    BatchSnapshotResponse,
    ChartPatternsResponse,
    DistributionFtdResponse,
    EventCatalystsResponse,
    FundamentalGrowthResponse,
    GuruConsensusResponse,
    HoldingHealthResponse,
    IndexStageResponse,
    MaAndCandlesResponse,
    MacroCalendarResponse,
    MacroRegimeResponse,
    MarketBreadthResponse,
    PerformanceMetricsResponse,
    PortfolioHoldingItem,
    PortfolioStateResponse,
    PositionSizingRequest,
    PositionSizingResponse,
    RecentDecisionItem,
    RecentDecisionsResponse,
    SectorRotationItem,
    SectorRotationResponse,
    SentimentVolatilityResponse,
    SwingCandidateItem,
    SwingLevelsResponse,
    SwingNewsItem,
    SwingScanResponse,
    TradeJournalEntry,
    TradeJournalResponse,
    TradeRiskRewardRequest,
    TradeRiskRewardResponse,
    VolumeSupplyResponse,
)
from app.domains.stock_tools.swing_quant import (
    DEFAULT_US_UNIVERSE,
    SECTOR_ETFS,
    analyze_ma_and_candles,
    analyze_volume_supply,
    calc_position_sizing_pure,
    calc_trade_risk_reward_pure,
    classify_index_stage,
    compute_breadth_from_universe,
    compute_swing_candidates_from_bars,
    compute_swing_levels,
    compute_synthetic_fear_greed,
    detect_chart_patterns,
    detect_distribution_and_ftd,
    rsi_14,
    sma,
)
from app.infrastructure.supabase_repo import supabase_repo

logger = logging.getLogger("swing_tools")


def normalize_focus_sectors(values: list[str] | None) -> list[str]:
    """섹터 ETF 티커(XLP 등)를 유니버스 내부 섹터 라벨(ConsStpl 등)로 바꾼다."""
    etf_to_label = dict(SECTOR_ETFS)
    labels: list[str] = []
    for raw in values or []:
        token = str(raw).strip()
        if not token:
            continue
        label = etf_to_label.get(token.upper(), token)
        if label not in labels:
            labels.append(label)
    return labels


def balanced_universe_sample(
    focus_sectors: list[str] | None, size: int = 28
) -> list[tuple[str, str, str]]:
    """주도 섹터 우선 + 11개 섹터 균등 샘플 (Tech 편중 방지)."""
    by_sector: dict[str, list[tuple[str, str, str]]] = {}
    for row in DEFAULT_US_UNIVERSE:
        by_sector.setdefault(row[2].lower(), []).append(row)

    picked: list[tuple[str, str, str]] = []
    focus = normalize_focus_sectors(focus_sectors)
    focus_quota = max(2, size // max(1, len(focus))) if focus else 0
    for label in focus:
        for row in by_sector.get(label.lower(), [])[:focus_quota]:
            if row not in picked:
                picked.append(row)

    sectors = list(by_sector)
    cursors = {sector: 0 for sector in sectors}
    round_robin = list(sectors)
    while len(picked) < size and round_robin:
        progressed = False
        for sector in round_robin:
            rows = by_sector[sector]
            pos = cursors[sector]
            if pos >= len(rows):
                continue
            row = rows[pos]
            cursors[sector] = pos + 1
            if row not in picked:
                picked.append(row)
                progressed = True
            if len(picked) >= size:
                break
        if not progressed:
            break
    return picked[:size]


_SWING_CACHE: dict[str, tuple[float, Any]] = {}
_CACHE_TTL_SEC = 1800.0  # 당일 30분~수시간 온디맨드 캐시
_DATAROMA_CACHE: tuple[float, dict[str, int]] | None = None

_US_INDEX_LIST = [("SPY", "S&P500 ETF"), ("QQQ", "나스닥100 ETF"), ("IWM", "러셀2000 ETF")]
_KR_INDEX_LIST = [("^KS11", "코스피"), ("^KQ11", "코스닥")]

_MINEFIELD_KEYWORDS = (
    "유상증자",
    "전환사채",
    "관리종목",
    "감사",
    "횡령",
    "적자",
    "실적쇼크",
    "offering",
    "dilution",
    "sec investigation",
    "guidance cut",
    "downgrade",
    "lawsuit",
    "bankruptcy",
    "recall",
)


def clear_swing_cache() -> None:
    """테스트용 캐시 초기화."""
    global _DATAROMA_CACHE
    _SWING_CACHE.clear()
    _DATAROMA_CACHE = None


def _get_cached(key: str) -> Any | None:
    item = _SWING_CACHE.get(key)
    if not item:
        return None
    ts, value = item
    if time.time() - ts > _CACHE_TTL_SEC:
        _SWING_CACHE.pop(key, None)
        return None
    return value


def _set_cached(key: str, value: Any) -> None:
    _SWING_CACHE[key] = (time.time(), value)
    if len(_SWING_CACHE) > 500:
        for k in list(_SWING_CACHE.keys())[:100]:
            _SWING_CACHE.pop(k, None)


def _extract_minefields(titles: list[str]) -> list[str]:
    joined = " ".join(titles)
    lowered = joined.lower()
    found: list[str] = []
    for kw in _MINEFIELD_KEYWORDS:
        if kw in lowered or kw in joined:
            if kw not in found:
                found.append(kw)
    return found


class SwingToolsService:
    """스윙 위원회 23개 도구 서비스 (네트워크/DB 실패 시 안전 기본값 반환)."""

    def __init__(self) -> None:
        self._stock_tools = StockToolsService()
        self._chart_service = ChartService(timeout=8.0)

    async def _fetch_daily_candles(
        self, symbol: str, range_period: str = "1y"
    ) -> list[dict[str, Any]]:
        cache_key = f"candles:{symbol}:{range_period}"
        cached = _get_cached(cache_key)
        if cached is not None:
            return cached
        try:
            raw = await self._chart_service.fetch_raw_yahoo_chart(symbol, range_period, "1d")
            candles, _ = self._stock_tools._parse_chart(raw)
            if candles:
                _set_cached(cache_key, candles)
            return candles
        except Exception as exc:
            logger.warning(f"[swing] 일봉 조회 실패({symbol}, {range_period}): {exc}")
            return []

    async def _resolve_target(self, symbol: str) -> tuple[str, bool]:
        resolved = await self._stock_tools.resolve(symbol)
        target = resolved.symbol or symbol.strip().upper()
        return target, resolved.available

    # ── Desk A (1~6) ────────────────────────────────────────────────
    async def get_index_stage(self, market: str = "US") -> IndexStageResponse:
        mkt = "KR" if (market or "US").upper() == "KR" else "US"
        cache_key = f"stage:{mkt}:{date.today().isoformat()}"
        if (cached := _get_cached(cache_key)) is not None:
            return cached

        pairs = _KR_INDEX_LIST if mkt == "KR" else _US_INDEX_LIST
        bars_list = await asyncio.gather(
            *(self._fetch_daily_candles(sym, "1y") for sym, _ in pairs)
        )
        items = [
            classify_index_stage(sym, name, bars)
            for (sym, name), bars in zip(pairs, bars_list, strict=True)
        ]
        available = any(item.close is not None for item in items)
        res = IndexStageResponse(
            market=mkt,
            indices=items,
            available=available,
            note="" if available else "지수 일봉 데이터를 가져오지 못했습니다.",
        )
        if available:
            _set_cached(cache_key, res)
        return res

    async def get_distribution_and_ftd(self, market: str = "US") -> DistributionFtdResponse:
        mkt = "KR" if (market or "US").upper() == "KR" else "US"
        index_symbol = "^KS11" if mkt == "KR" else "SPY"
        cache_key = f"dist:{mkt}:{date.today().isoformat()}"
        if (cached := _get_cached(cache_key)) is not None:
            return cached

        candles = await self._fetch_daily_candles(index_symbol, "3mo")
        res = detect_distribution_and_ftd(mkt, index_symbol, candles)
        if res.available:
            _set_cached(cache_key, res)
        return res

    async def get_market_breadth(self, market: str = "US") -> MarketBreadthResponse:
        mkt = "KR" if (market or "US").upper() == "KR" else "US"
        cache_key = f"breadth:{mkt}:{date.today().isoformat()}"
        if (cached := _get_cached(cache_key)) is not None:
            return cached

        # 1) Supabase 최신 스냅샷 우선 조회
        snap = supabase_repo.get_latest_swing_market_snapshot(mkt)
        if snap and isinstance(snap.get("breadth_json"), dict) and snap["breadth_json"]:
            try:
                breadth = MarketBreadthResponse(**snap["breadth_json"])
                breadth.source = "snapshot"
                _set_cached(cache_key, breadth)
                return breadth
            except Exception:
                pass

        # 2) 온디맨드 경량 유니버스 계산 폴백 (상위 24종목 샘플링으로 빠른 응답 보장)
        sample_symbols = [sym for sym, _, _ in DEFAULT_US_UNIVERSE[:24]]
        sem = asyncio.Semaphore(6)

        async def _load(sym: str) -> tuple[str, list[dict[str, Any]]]:
            async with sem:
                return sym, await self._fetch_daily_candles(sym, "1y")

        spy_task = self._fetch_daily_candles("SPY", "1y")
        results = await asyncio.gather(spy_task, *(_load(s) for s in sample_symbols))
        spy_bars = results[0]
        bars_map = {sym: bars for sym, bars in results[1:] if bars}  # type: ignore[misc]
        res = compute_breadth_from_universe(
            mkt, date.today().isoformat(), bars_map, spy_bars, source="ondemand"
        )
        if res.available:
            _set_cached(cache_key, res)
        return res

    async def get_macro_regime(self) -> MacroRegimeResponse:
        cache_key = f"macro:{date.today().isoformat()}"
        if (cached := _get_cached(cache_key)) is not None:
            return cached

        tickers = ["^TNX", "^IRX", "DX-Y.NYB", "KRW=X", "HYG", "LQD"]
        bars_list = await asyncio.gather(*(self._fetch_daily_candles(t, "3mo") for t in tickers))
        bars_map = dict(zip(tickers, bars_list, strict=True))

        def _last_and_chg(sym: str, scale: float = 1.0) -> tuple[float | None, float | None]:
            bars = bars_map.get(sym) or []
            if not bars:
                return None, None
            c_now = float(bars[-1]["close"]) * scale
            c_20 = float(bars[-21]["close"]) * scale if len(bars) >= 21 else c_now
            return round(c_now, 2), round(c_now - c_20, 2)

        us10y, chg_10y = _last_and_chg("^TNX")
        us2y, _ = _last_and_chg("^IRX")
        spread = round(us10y - us2y, 2) if (us10y is not None and us2y is not None) else None

        dxy, dxy_diff = _last_and_chg("DX-Y.NYB")
        dxy_trend = "상승" if (dxy_diff or 0) > 0.5 else "하락" if (dxy_diff or 0) < -0.5 else "보합"

        usdkrw_bars = bars_map.get("KRW=X") or []
        usdkrw: float | None = None
        usdkrw_chg: float | None = None
        if usdkrw_bars:
            usdkrw = round(float(usdkrw_bars[-1]["close"]), 1)
            if len(usdkrw_bars) >= 21 and float(usdkrw_bars[-21]["close"]) > 0:
                usdkrw_chg = round(
                    (usdkrw / float(usdkrw_bars[-21]["close"]) - 1.0) * 100.0, 2
                )

        hyg_bars = bars_map.get("HYG") or []
        lqd_bars = bars_map.get("LQD") or []
        hyg_lqd_trend = "보합"
        if len(hyg_bars) >= 21 and len(lqd_bars) >= 21:
            r_now = float(hyg_bars[-1]["close"]) / max(1e-6, float(lqd_bars[-1]["close"]))
            r_prev = float(hyg_bars[-21]["close"]) / max(1e-6, float(lqd_bars[-21]["close"]))
            if r_now > r_prev * 1.008:
                hyg_lqd_trend = "위험선호(상승)"
            elif r_now < r_prev * 0.992:
                hyg_lqd_trend = "위험회피(하락)"

        headlines: list[str] = []
        try:
            async with httpx.AsyncClient(timeout=6.0, headers={"User-Agent": UA}) as client:
                raw_news = await DataPackBuilder()._fetch_news(client, "SPY", yahoo_symbol="SPY")
            headlines = [str(n.get("title") or "").strip() for n in (raw_news or [])[:4] if n.get("title")]
        except Exception:
            headlines = []

        available = any(v is not None for v in (us10y, dxy, usdkrw))
        res = MacroRegimeResponse(
            us10y=us10y,
            us10y_20d_chg_bp=round(chg_10y * 100, 1) if chg_10y is not None else None,
            us2y=us2y,
            yield_spread_10y2y=spread,
            dxy=dxy,
            dxy_trend=dxy_trend,
            usdkrw=usdkrw,
            usdkrw_20d_chg_pct=usdkrw_chg,
            hyg_lqd_ratio_trend=hyg_lqd_trend,
            macro_headlines=headlines,
            available=available,
            note="" if available else "거시 지표 데이터를 가져오지 못했습니다.",
        )
        if available:
            _set_cached(cache_key, res)
        return res

    async def get_macro_calendar(self, days: int = 10) -> MacroCalendarResponse:
        events = get_upcoming_macro_events(days=days)
        high_3d = any(ev.importance == "high" and ev.days_away <= 3 for ev in events)
        return MacroCalendarResponse(days=days, events=events, high_impact_within_3d=high_3d)

    async def get_sentiment_volatility(self, market: str = "US") -> SentimentVolatilityResponse:
        mkt = "KR" if (market or "US").upper() == "KR" else "US"
        cache_key = f"sentiment:{mkt}:{date.today().isoformat()}"
        if (cached := _get_cached(cache_key)) is not None:
            return cached

        vix_bars, vix3m_bars, spy_bars = await asyncio.gather(
            self._fetch_daily_candles("^VIX", "3mo"),
            self._fetch_daily_candles("^VIX3M", "3mo"),
            self._fetch_daily_candles("SPY", "3mo"),
        )
        vix_closes = [float(b["close"]) for b in vix_bars]
        vix = round(vix_closes[-1], 2) if vix_closes else None
        vix_sma20 = sma(vix_closes, 20)
        vix_ratio = round(vix / vix_sma20, 2) if (vix and vix_sma20 and vix_sma20 > 0) else None
        vix3m = float(vix3m_bars[-1]["close"]) if vix3m_bars else None
        term_ratio = round(vix / vix3m, 3) if (vix and vix3m and vix3m > 0) else None
        spy_rsi = rsi_14([float(b["close"]) for b in spy_bars]) if spy_bars else None

        fg_score, fg_zone = compute_synthetic_fear_greed(vix, term_ratio, spy_rsi)
        available = vix is not None or spy_rsi is not None
        res = SentimentVolatilityResponse(
            market=mkt,
            vix=vix,
            vix_sma20=round(vix_sma20, 2) if vix_sma20 is not None else None,
            vix_ratio_vs_ma20=vix_ratio,
            vix_term_ratio=term_ratio,
            fear_greed_score=fg_score,
            fear_greed_zone=fg_zone,
            rsi_spy_14=spy_rsi,
            available=available,
            note="" if available else "변동성·심리 데이터를 가져오지 못했습니다.",
        )
        if available:
            _set_cached(cache_key, res)
        return res

    # ── Desk B (7~8) ────────────────────────────────────────────────
    async def get_sector_rotation(self, market: str = "US") -> SectorRotationResponse:
        mkt = "KR" if (market or "US").upper() == "KR" else "US"
        cache_key = f"sectors:{mkt}:{date.today().isoformat()}"
        if (cached := _get_cached(cache_key)) is not None:
            return cached

        snap = supabase_repo.get_latest_swing_market_snapshot(mkt)
        if snap and isinstance(snap.get("sectors_json"), dict) and snap["sectors_json"]:
            try:
                sr = SectorRotationResponse(**snap["sectors_json"])
                _set_cached(cache_key, sr)
                return sr
            except Exception:
                pass

        bars_all = await asyncio.gather(
            self._fetch_daily_candles("SPY", "6mo"),
            *(self._fetch_daily_candles(etf, "6mo") for etf, _ in SECTOR_ETFS),
        )
        spy_bars = bars_all[0]
        spy_closes = [float(b["close"]) for b in spy_bars]

        def _ret(closes: list[float], n: int) -> float | None:
            if len(closes) <= n or closes[-n - 1] <= 0:
                return None
            return round((closes[-1] / closes[-n - 1] - 1.0) * 100.0, 2)

        spy_1m = _ret(spy_closes, 21) or 0.0
        spy_3m = _ret(spy_closes, 63) or 0.0

        items: list[SectorRotationItem] = []
        for (etf, name), bars in zip(SECTOR_ETFS, bars_all[1:], strict=True):
            closes = [float(b["close"]) for b in bars]
            r1w = _ret(closes, 5)
            r1m = _ret(closes, 21)
            r3m = _ret(closes, 63)
            rs1m = round(r1m - spy_1m, 2) if r1m is not None else None
            rs3m = round(r3m - spy_3m, 2) if r3m is not None else None
            ma50 = sma(closes, 50)
            above50 = 100.0 if (ma50 and closes and closes[-1] > ma50) else 0.0
            items.append(
                SectorRotationItem(
                    etf=etf,
                    name=name,
                    ret_1w=r1w,
                    ret_1m=r1m,
                    ret_3m=r3m,
                    rs_vs_spy_1m=rs1m,
                    rs_vs_spy_3m=rs3m,
                    above_ma50_pct=above50,
                )
            )

        items.sort(
            key=lambda it: (it.rs_vs_spy_1m or -999.0) * 0.6 + (it.rs_vs_spy_3m or -999.0) * 0.4,
            reverse=True,
        )
        for idx, item in enumerate(items, start=1):
            item.rank = idx

        available = any(item.ret_1m is not None for item in items)
        top_themes = [item.name for item in items[:3]] if available else []
        res = SectorRotationResponse(
            market=mkt,
            sectors=items,
            top_themes=top_themes,
            available=available,
            note="" if available else "섹터 ETF 데이터를 가져오지 못했습니다.",
        )
        if available:
            _set_cached(cache_key, res)
        return res

    async def scan_swing_candidates(
        self,
        market: str = "US",
        season: str = "THAW",
        focus_sectors: list[str] | None = None,
        limit: int = 12,
    ) -> SwingScanResponse:
        mkt = "KR" if (market or "US").upper() == "KR" else "US"
        watchlist_only = season.upper() == "ICE_AGE"
        focus = normalize_focus_sectors(focus_sectors)

        # 1) Supabase 스냅샷에 저장된 전체 후보가 있으면 필터링 후 즉시 반환
        snap = supabase_repo.get_latest_swing_market_snapshot(mkt)
        if snap and isinstance(snap.get("candidates_json"), list) and snap["candidates_json"]:
            try:
                all_cands = [SwingCandidateItem(**row) for row in snap["candidates_json"]]
                focus_set = {s.strip().lower() for s in focus if s.strip()}
                if focus_set:
                    prioritized = sorted(
                        all_cands,
                        key=lambda c: (c.sector.lower() in focus_set, c.factor_score),
                        reverse=True,
                    )
                else:
                    prioritized = all_cands
                return SwingScanResponse(
                    market=mkt,
                    season=season.upper(),
                    scanned_count=max(len(all_cands), int((snap.get("breadth_json") or {}).get("universe_size") or len(all_cands))),
                    passed_count=len(all_cands),
                    watchlist_only=watchlist_only,
                    candidates=prioritized[: max(1, limit)],
                    available=True,
                )
            except Exception:
                pass

        # 2) 온디맨드 스캔: Tech 26종목만 훑지 않도록 주도 섹터 우선 + 전 섹터 균등 28종목
        sem = asyncio.Semaphore(6)
        sample = balanced_universe_sample(focus, 28)

        async def _load(sym: str) -> tuple[str, list[dict[str, Any]]]:
            async with sem:
                return sym, await self._fetch_daily_candles(sym, "1y")

        spy_bars, *sym_bars = await asyncio.gather(
            self._fetch_daily_candles("SPY", "1y"),
            *(_load(sym) for sym, _, _ in sample),
        )
        bars_map = {sym: bars for sym, bars in sym_bars if bars}  # type: ignore[misc]
        scanned, passed, cands = compute_swing_candidates_from_bars(
            bars_map,
            spy_bars,
            season=season,
            focus_sectors=focus,
            limit=limit,
        )
        return SwingScanResponse(
            market=mkt,
            season=season.upper(),
            scanned_count=scanned,
            passed_count=passed,
            watchlist_only=watchlist_only,
            candidates=cands,
            available=len(bars_map) > 0,
            note="" if bars_map else "스캔 대상 일봉을 가져오지 못했습니다.",
        )

    # ── Desk C (9~15) ───────────────────────────────────────────────
    async def get_chart_patterns(self, symbol: str) -> ChartPatternsResponse:
        target, ok = await self._resolve_target(symbol)
        candles = await self._fetch_daily_candles(target, "1y")
        res = detect_chart_patterns(target, candles)
        if not ok and not candles:
            res.available = False
        return res

    async def get_ma_and_candles(self, symbol: str) -> MaAndCandlesResponse:
        target, ok = await self._resolve_target(symbol)
        candles = await self._fetch_daily_candles(target, "1y")
        res = analyze_ma_and_candles(target, candles)
        if not ok and not candles:
            res.available = False
        return res

    async def get_swing_levels(self, symbol: str) -> SwingLevelsResponse:
        target, ok = await self._resolve_target(symbol)
        candles = await self._fetch_daily_candles(target, "6mo")
        res = compute_swing_levels(target, candles)
        if not ok and not candles:
            res.available = False
        return res

    async def get_volume_supply(self, symbol: str) -> VolumeSupplyResponse:
        target, ok = await self._resolve_target(symbol)
        candles = await self._fetch_daily_candles(target, "6mo")
        kr_flow: dict[str, Any] = {}
        if target.endswith((".KS", ".KQ")):
            try:
                async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                    naver_data = await DataPackBuilder()._fetch_naver_stock(client, target)
                totals = _naver_totals(naver_data)
                kr_flow = {
                    "foreign_rate": totals.get("foreignRate") or "",
                    "foreign_volume": _parse_naver_num(totals.get("foreignVolume")),
                    "institution_volume": _parse_naver_num(totals.get("institutionVolume")),
                }
            except Exception:
                kr_flow = {}
        res = analyze_volume_supply(target, candles, kr_flow=kr_flow)
        if not ok and not candles:
            res.available = False
        return res

    async def get_fundamental_growth(self, symbol: str) -> FundamentalGrowthResponse:
        target, ok = await self._resolve_target(symbol)
        cache_key = f"fundamentals:{target}:{date.today().isoformat()}"
        if (cached := _get_cached(cache_key)) is not None:
            return cached

        info = await asyncio.to_thread(extract_yfinance_earnings_and_fundamentals, target)
        eps_yoy: list[float] = list(info.get("quarterly_eps_yoy") or [])
        rev_yoy: list[float] = list(info.get("quarterly_rev_yoy") or [])
        eps_acc = len(eps_yoy) >= 2 and eps_yoy[-1] > eps_yoy[-2] and eps_yoy[-1] > 0

        flags: list[str] = []
        debt_eq = info.get("debt_to_equity")
        op_m = info.get("operating_margin_pct")
        if debt_eq is not None and debt_eq > 200.0:
            flags.append(f"부채비율 과다({debt_eq:.0f}%)")
        if op_m is not None and op_m < 0.0:
            flags.append(f"영업적자({op_m:.1f}%)")

        available = ok and bool(info)
        res = FundamentalGrowthResponse(
            symbol=target,
            quarterly_eps_yoy=eps_yoy,
            quarterly_rev_yoy=rev_yoy,
            eps_accelerating=eps_acc,
            last_surprise_pct=info.get("last_surprise_pct"),
            roe_pct=info.get("roe_pct"),
            operating_margin_pct=op_m,
            debt_to_equity=debt_eq,
            market_cap=info.get("market_cap"),
            pe_forward=info.get("pe_forward"),
            risk_flags=flags,
            available=available,
            note="" if available else "재무 성장 지표를 가져오지 못했습니다.",
        )
        if available:
            _set_cached(cache_key, res)
        return res

    async def _get_dataroma_holders_map(self) -> dict[str, int]:
        global _DATAROMA_CACHE
        if _DATAROMA_CACHE and (time.time() - _DATAROMA_CACHE[0]) < 3600.0:
            return _DATAROMA_CACHE[1]
        try:
            rows = await DataromaClient().fetch_grand_portfolio(min_holders=1)
            mapping = {str(r["ticker"]).upper(): int(r.get("holders") or 0) for r in rows}
            _DATAROMA_CACHE = (time.time(), mapping)
            return mapping
        except Exception:
            return {}

    async def get_guru_consensus(self, symbol: str) -> GuruConsensusResponse:
        target, _ = await self._resolve_target(symbol)
        clean = target.split(".")[0].upper()
        guru_row = supabase_repo.get_latest_guru_consensus(clean)
        dataroma_map = await self._get_dataroma_holders_map()
        holders_count = dataroma_map.get(clean, 0)

        if not guru_row and holders_count == 0:
            return GuruConsensusResponse(symbol=target, available=False)

        rep = (guru_row or {}).get("report") or {}
        votes = (guru_row or {}).get("votes") or {}
        return GuruConsensusResponse(
            symbol=target,
            available=True,
            report_date=str(rep.get("d") or votes.get("d") or "") or None,
            buy_votes=int(rep.get("votes_buy") or 0),
            hold_votes=int(rep.get("votes_hold") or 0),
            sell_votes=int(rep.get("votes_sell") or 0),
            master_summary=str(rep.get("conclusion") or rep.get("vote_summary") or ""),
            dataroma_holders_count=holders_count,
            screeners=list(votes.get("screeners") or []),
        )

    async def get_event_catalysts(self, symbol: str) -> EventCatalystsResponse:
        resolved = await self._stock_tools.resolve(symbol)
        target = resolved.symbol or symbol.strip().upper()
        news_items: list[SwingNewsItem] = []
        titles: list[str] = []

        try:
            async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                raw_news = await DataPackBuilder()._fetch_news(
                    client,
                    symbol,
                    yahoo_symbol=resolved.symbol or None,
                    company_name=resolved.name or None,
                )
            for item in (raw_news or [])[:5]:
                if not isinstance(item, dict):
                    continue
                title = str(item.get("title") or "").strip()[:160]
                if not title:
                    continue
                titles.append(title)
                news_items.append(
                    SwingNewsItem(
                        title=title,
                        publisher=str(item.get("publisher") or "")[:80],
                        published_at=str(item.get("published_at") or "")[:40],
                        link=str(item.get("link") or "")[:300],
                    )
                )
        except Exception as exc:
            logger.warning(f"[swing] 뉴스 수집 실패({target}): {exc}")

        fund_info = await asyncio.to_thread(extract_yfinance_earnings_and_fundamentals, target)
        next_earnings = fund_info.get("next_earnings_date")
        days_to_earnings: int | None = None
        earnings_blackout = False
        if isinstance(next_earnings, str) and next_earnings:
            try:
                ed = date.fromisoformat(next_earnings[:10])
                days_to_earnings = (ed - date.today()).days
                earnings_blackout = -1 <= days_to_earnings <= 3
            except ValueError:
                days_to_earnings = None

        today_str = date.today().isoformat()
        week_ago_str = (date.today() - timedelta(days=7)).isoformat()
        dates = [
            m.group(0)
            for item in news_items
            if (m := re.search(r"\d{4}-\d{2}-\d{2}", item.published_at))
        ]
        if today_str in dates:
            freshness = "당일"
        elif any(week_ago_str <= d <= today_str for d in dates):
            freshness = "최근 1주일"
        elif dates:
            freshness = "오래된 재료"
        else:
            freshness = "재료 없음"

        return EventCatalystsResponse(
            symbol=target,
            next_earnings_date=next_earnings,
            days_to_earnings=days_to_earnings,
            earnings_blackout=earnings_blackout,
            news=news_items,
            freshness=freshness,
            keywords=_extract_keywords(titles),
            minefield_flags=_extract_minefields(titles),
            available=resolved.available,
        )

    # ── Desk D (16~19) ──────────────────────────────────────────────
    def calc_trade_risk_reward(self, req: TradeRiskRewardRequest) -> TradeRiskRewardResponse:
        return calc_trade_risk_reward_pure(req)

    async def get_portfolio_state(self, account_id: str = "default") -> PortfolioStateResponse:
        row = supabase_repo.get_latest_swing_portfolio_snapshot(account_id)
        if not row:
            return PortfolioStateResponse(account_id=account_id, is_stale=True, available=False)

        synced_at = str(row.get("synced_at") or "")
        is_stale = True
        if synced_at:
            try:
                dt = datetime.fromisoformat(synced_at.replace("Z", "+00:00"))
                is_stale = (datetime.now(UTC) - dt).total_seconds() > 86_400
            except ValueError:
                is_stale = True

        raw_holdings = row.get("holdings_json") or []
        holdings: list[PortfolioHoldingItem] = []
        for item in raw_holdings:
            if isinstance(item, dict) and item.get("symbol"):
                try:
                    holdings.append(PortfolioHoldingItem(**item))
                except Exception:
                    continue

        return PortfolioStateResponse(
            account_id=str(row.get("account_id") or account_id),
            mode=str(row.get("mode") or "SHADOW"),
            synced_at=synced_at,
            is_stale=is_stale,
            total_equity_usd=float(row.get("total_equity_usd") or 0.0),
            total_equity_krw=float(row.get("total_equity_krw") or 0.0),
            cash_usd=float(row.get("cash_usd") or 0.0),
            cash_krw=float(row.get("cash_krw") or 0.0),
            fx_rate=float(row.get("fx_rate") or 1350.0),
            current_exposure_pct=float(row.get("exposure_pct") or 0.0),
            holdings=holdings,
            available=True,
        )

    def calc_position_sizing(self, req: PositionSizingRequest) -> PositionSizingResponse:
        return calc_position_sizing_pure(req)

    async def get_holding_health(
        self, symbol: str, entry_price: float, entry_date: str
    ) -> HoldingHealthResponse:
        target, ok = await self._resolve_target(symbol)
        candles = await self._fetch_daily_candles(target, "6mo")
        if not candles or entry_price <= 0:
            return HoldingHealthResponse(
                symbol=target,
                available=False,
                note="보유 종목 건강도 계산용 일봉 또는 진입가가 유효하지 않습니다.",
            )

        closes = [float(b["close"]) for b in candles]
        lows = [float(b["low"]) for b in candles]
        vols = [int(b["volume"]) for b in candles]

        # entry_date 이후 봉만 MFE/MAE 계산
        since_bars = [b for b in candles if str(b["time"])[:10] >= entry_date[:10]] or candles[-5:]
        peak_high = max(float(b["high"]) for b in since_bars)
        trough_low = min(float(b["low"]) for b in since_bars)
        last_close = closes[-1]

        pnl_pct = round((last_close / entry_price - 1.0) * 100.0, 2)
        mfe_pct = round((peak_high / entry_price - 1.0) * 100.0, 2)
        mae_pct = round((trough_low / entry_price - 1.0) * 100.0, 2)
        dd_peak = round((last_close / peak_high - 1.0) * 100.0, 2) if peak_high > 0 else 0.0

        ma10 = sma(closes, 10)
        ma20 = sma(closes, 20)
        ma50 = sma(closes, 50)
        vol_avg = sum(vols[-50:]) / min(50, len(vols)) if vols else 0.0
        below_ma10 = bool(ma10 and last_close < ma10)
        below_ma20 = bool(ma20 and last_close < ma20)
        below_ma50_high_vol = bool(ma50 and last_close < ma50 and vols[-1] > vol_avg * 1.2)
        climax_top = bool(len(closes) >= 2 and (last_close / closes[-2] - 1.0) >= 0.08 and vols[-1] > vol_avg * 2.5 and dd_peak <= -3.0)

        events = await self.get_event_catalysts(target)
        trail_stop = round(max(entry_price * 0.92, ma20 or 0.0, min(lows[-10:])), 2)

        if pnl_pct <= -7.5 or below_ma50_high_vol:
            action_hint = "SELL_ALL"
        elif climax_top:
            action_hint = "TRIM_HALF"
        elif pnl_pct >= 8.0 and below_ma10:
            action_hint = "TRAIL_STOP"
        else:
            action_hint = "HOLD"

        return HoldingHealthResponse(
            symbol=target,
            current_price=round(last_close, 2),
            pnl_pct=pnl_pct,
            mfe_pct=mfe_pct,
            mae_pct=mae_pct,
            drawdown_from_peak_pct=dd_peak,
            below_ma10=below_ma10,
            below_ma20=below_ma20,
            below_ma50_on_high_vol=below_ma50_high_vol,
            climax_top_signal=climax_top,
            days_to_earnings=events.days_to_earnings,
            trailing_stop_suggestion=trail_stop,
            action_hint=action_hint,  # type: ignore[arg-type]
            available=ok,
        )

    # ── Desk E (20~23) ──────────────────────────────────────────────
    async def get_recent_decisions(self, days: int = 10) -> RecentDecisionsResponse:
        rows = supabase_repo.get_recent_swing_plans(days)
        items: list[RecentDecisionItem] = []
        seasons: list[str] = []
        for r in rows:
            plan_json = r.get("plan_json") or {}
            orders = plan_json.get("orders") if isinstance(plan_json, dict) else []
            season = str(r.get("season") or "")
            if season:
                seasons.append(season)
            items.append(
                RecentDecisionItem(
                    plan_id=str(r.get("plan_id") or ""),
                    date=str(r.get("us_date") or ""),
                    season=season,
                    confidence=float(r.get("confidence") or 0.0),
                    target_exposure_pct=float(r.get("target_exposure_pct") or 0.0),
                    orders_count=len(orders) if isinstance(orders, list) else 0,
                    status=str(r.get("status") or "PENDING"),
                )
            )
        flips = sum(1 for i in range(1, len(seasons)) if seasons[i] != seasons[i - 1])
        return RecentDecisionsResponse(
            days=days, decisions=items, season_flip_count_10d=flips, available=True
        )

    async def get_performance_metrics(self, days: int = 30) -> PerformanceMetricsResponse:
        journal = await self.get_trade_journal(days)
        closed = journal.closed_trades
        wins = [t for t in closed if t.pnl_pct > 0]
        win_rate = round(len(wins) / len(closed) * 100.0, 1) if closed else 0.0
        avg_r = round(sum(t.r_multiple for t in closed) / len(closed), 2) if closed else 0.0
        total_ret = round(sum(t.pnl_pct for t in closed), 2)

        streak = 0
        for t in closed:
            if t.pnl_pct < 0:
                streak += 1
            else:
                break

        def benchmark_return(bars: list[dict]) -> float | None:
            if len(bars) < 2:
                return None
            idx = max(0, len(bars) - min(len(bars), days))
            base = float(bars[idx]["close"])
            if base <= 0:
                return None
            return round((float(bars[-1]["close"]) / base - 1.0) * 100.0, 2)

        spy_ret = benchmark_return(await self._fetch_daily_candles("SPY", "3mo"))
        qqq_ret = benchmark_return(await self._fetch_daily_candles("QQQ", "3mo"))

        return PerformanceMetricsResponse(
            days=days,
            return_pct=total_ret,
            mdd_pct=0.0,
            win_rate_pct=win_rate,
            avg_r=avg_r,
            loss_streak=streak,
            spy_return_pct=spy_ret,
            qqq_return_pct=qqq_ret,
            available=True,
        )

    async def get_trade_journal(self, days: int = 14) -> TradeJournalResponse:
        execs = supabase_repo.get_swing_executions(days=max(days, 30))
        plans = supabase_repo.get_recent_swing_plans(days=max(days, 30))
        season_by_plan = {str(p.get("plan_id") or ""): str(p.get("season") or "") for p in plans}

        # 시간 오름차순으로 매수/매도 페어링
        chronological = list(reversed(execs))
        open_map: dict[str, dict[str, Any]] = {}
        closed: list[TradeJournalEntry] = []

        for ex in chronological:
            sym = str(ex.get("symbol") or "").upper()
            side = str(ex.get("side") or "").upper()
            px = float(ex.get("filled_price") or 0.0)
            qty = float(ex.get("filled_qty") or 0.0)
            us_date = str(ex.get("us_date") or "")
            plan_id = str(ex.get("plan_id") or "") or None
            season = season_by_plan.get(plan_id or "", "")
            if not sym or px <= 0:
                continue

            if side == "BUY":
                open_map[sym] = {
                    "symbol": sym,
                    "entry_date": us_date,
                    "entry_price": px,
                    "qty": qty,
                    "plan_id": plan_id,
                    "entry_season": season,
                }
            elif side == "SELL" and sym in open_map:
                entry = open_map.pop(sym)
                entry_px = float(entry["entry_price"])
                pnl_pct = round((px / entry_px - 1.0) * 100.0, 2) if entry_px > 0 else 0.0
                pnl_usd = round((px - entry_px) * float(entry["qty"] or qty), 2)
                r_mult = round(pnl_pct / 7.0, 2)
                closed.append(
                    TradeJournalEntry(
                        symbol=sym,
                        entry_date=str(entry["entry_date"]),
                        exit_date=us_date,
                        entry_price=entry_px,
                        exit_price=px,
                        pnl_usd=pnl_usd,
                        pnl_pct=pnl_pct,
                        r_multiple=r_mult,
                        exit_reason=str(ex.get("reason") or ex.get("action") or ""),
                        plan_id=entry["plan_id"],
                        entry_season=str(entry["entry_season"]),
                        exit_season=season,
                    )
                )

        open_trades = [
            TradeJournalEntry(
                symbol=v["symbol"],
                entry_date=v["entry_date"],
                entry_price=v["entry_price"],
                plan_id=v["plan_id"],
                entry_season=v["entry_season"],
            )
            for v in open_map.values()
        ]
        closed.reverse()
        return TradeJournalResponse(
            days=days, closed_trades=closed, open_trades=open_trades, available=True
        )

    async def get_agent_accuracy_report(self, days: int = 30) -> AgentAccuracyResponse:
        logs = supabase_repo.get_swing_deliberation_logs(days=days)
        by_agent: dict[str, dict[str, int]] = {}
        for row in logs:
            aid = str(row.get("agent_id") or "")
            verdict = str(row.get("verdict") or "중립")
            if not aid:
                continue
            bucket = by_agent.setdefault(aid, {"total": 0, "fav": 0, "cau": 0})
            bucket["total"] += 1
            if verdict == "우호":
                bucket["fav"] += 1
            elif verdict == "경계":
                bucket["cau"] += 1

        agents = [
            AgentAccuracyItem(
                agent_id=aid,
                total_calls=stats["total"],
                favorable_count=stats["fav"],
                caution_count=stats["cau"],
            )
            for aid, stats in sorted(by_agent.items())
        ]
        return AgentAccuracyResponse(days=days, agents=agents, season_accuracy={}, available=True)

    # ── 일일 배치 스냅샷 ────────────────────────────────────────────
    async def run_daily_snapshot_batch(
        self, market: str = "US", max_symbols: int = 90
    ) -> BatchSnapshotResponse:
        """일일 유니버스 + 섹터 + 시장폭 + 매크로 일괄 계산 및 Supabase 저장."""
        mkt = "KR" if (market or "US").upper() == "KR" else "US"
        us_date = date.today().isoformat()
        targets = [sym for sym, _, _ in DEFAULT_US_UNIVERSE[:max_symbols]]
        sem = asyncio.Semaphore(8)

        async def _load(sym: str) -> tuple[str, list[dict[str, Any]]]:
            async with sem:
                return sym, await self._fetch_daily_candles(sym, "1y")

        spy_bars, *sym_bars = await asyncio.gather(
            self._fetch_daily_candles("SPY", "1y"),
            *(_load(sym) for sym in targets),
        )
        bars_map = {sym: bars for sym, bars in sym_bars if bars}  # type: ignore[misc]

        breadth = compute_breadth_from_universe(
            mkt, us_date, bars_map, spy_bars, source="snapshot"
        )
        sectors = await self.get_sector_rotation(mkt)
        macro = await self.get_macro_regime()
        scanned, passed, candidates = compute_swing_candidates_from_bars(
            bars_map, spy_bars, season="THAW", limit=30
        )

        scan_resp = SwingScanResponse(
            market=mkt,
            season="THAW",
            scanned_count=scanned,
            passed_count=passed,
            candidates=candidates,
            available=len(bars_map) > 0,
        )

        row = {
            "us_date": us_date,
            "market": mkt,
            "breadth_json": breadth.model_dump(),
            "sectors_json": sectors.model_dump(),
            "candidates_json": [c.model_dump() for c in candidates],
            "macro_json": macro.model_dump(),
            "updated_at": datetime.now(UTC).isoformat(),
        }
        saved = supabase_repo.upsert_swing_market_snapshot(row)

        _set_cached(f"breadth:{mkt}:{us_date}", breadth)
        _set_cached(f"sectors:{mkt}:{us_date}", sectors)
        _set_cached(f"macro:{us_date}", macro)

        return BatchSnapshotResponse(
            us_date=us_date,
            market=mkt,
            universe_size=breadth.universe_size,
            passed_count=passed,
            saved_to_supabase=saved,
            breadth=breadth,
            sectors=sectors,
            scan=scan_resp,
        )
