"""타이밍 연습 라운드 서비스.

서버가 커서와 시계를 소유한다. 클라이언트는 과거 봉만 받고,
매도·패스가 확정된 뒤에만 미래 봉을 받는다. 영속 저장은 하지 않는다.
"""
from __future__ import annotations

import logging
import random
import time
import uuid
from dataclasses import dataclass
from typing import Literal

from app.domains.screener.chart_service import ChartService
from app.domains.timing.models import (
    BenchmarkResponse,
    DecisionResult,
    Interval,
    Market,
    RoundCreated,
    RoundIdentity,
    TimingBar,
    TimingMode,
    ViewResponse,
)
from app.domains.timing.session import (
    first_52w_index,
    mask_bars,
    parse_bars,
    parse_daily_bars,
    pick_start_index,
    relative_label,
    week52_range,
)
from app.domains.timing.universe import pick_symbol
from app.domains.timing.verdict import build_result

logger = logging.getLogger("timing")

DECISION_CONTEXT_BARS = 120  # 라운드 시작 시 매수·매도 판단에 쓰는 최근 과거 봉 수
# 프론트의 최대 이평선(120봉)을 결정 구간 첫 봉부터 그릴 수 있도록 앞에 더 보여줄 봉 수.
MA_WARMUP_BARS = 120
CONTEXT_BARS = DECISION_CONTEXT_BARS + MA_WARMUP_BARS  # 240
REPLAY_BARS = 150           # 라이브 재생 봉 수 (1봉 = 1초 → 2분 30초)
# 봉 진행 속도. 0은 수동 모드로, 서버 시계가 봉을 밀어주지 않는다.
MODE_SPEED_MS: dict[TimingMode, int] = {
    "1s": 1000,
    "3s": 3000,
    "5s": 5000,
    "manual": 0,
}
CAPITAL_KRW = 10_000_000
SLIPPAGE_PCT = 0.5  # 매수 +0.5%, 매도 -0.5% 체결
# 일봉에서 결정 시점 뒤에 남길 최소 미래 봉 수. 이보다 적으면 플레이할
# 구간이 없으므로 그런 시점은 뽑지 않는다(플레이 없이 손익이 생기는 라운드 방지).
MIN_DAILY_FUTURE_BARS = 480
# 시장별 통화의 원화 환율(참고용). 손익률은 현지 통화 기준 비율이라 자산에는
# 환율을 곱하지 않는다. fx_rate는 응답에 표시할 정보로만 쓴다.
FX_RATE_KRW: dict[Market, float] = {
    "US": 1_350.0, "KR": 1.0, "JP": 9.2, "CN": 190.0, "HK": 173.0,
    "TW": 44.0, "IN": 16.0, "SG": 1_050.0, "AU": 900.0, "DE": 1_450.0,
    "GB": 1_750.0, "FR": 1_450.0, "CH": 1_600.0, "NL": 1_450.0,
    "IT": 1_450.0, "ES": 1_450.0, "SE": 130.0, "CA": 980.0,
    "BR": 250.0, "MX": 70.0, "ZA": 75.0, "ID": 0.083, "TR": 38.0,
    "NZ": 820.0,
}
ROUND_TTL_SECONDS = 1800
# 전 세계 유니버스에서는 상장 역사가 짧은 종목도 섞이므로 후보를 더 많이 본다.
MAX_ROUND_CANDIDATES = 12
MAX_ROUNDS = 200
RAW_CACHE_TTL_SECONDS = 3600
RAW_CACHE_MAX = 120

# S&P 500 10년 상승률 벤치마크 (SPY 가격). 하루 한 번만 재조회한다.
BENCHMARK_SYMBOL = "SPY"
BENCHMARK_RANGE = "10y"
BENCHMARK_TTL_SECONDS = 24 * 60 * 60

# Yahoo가 제공하는 기간 제한에 맞춰 간격별 데이터 범위를 둔다.
# 일봉은 10년치를 받아 전체 구간에서 시점을 뽑는다.
INTERVALS: dict[Interval, dict] = {
    "1m": {"label": "1분봉", "ranges": ("7d",), "daily_range": "60d", "context": CONTEXT_BARS, "replay": 150},
    "5m": {"label": "5분봉", "ranges": ("60d",), "daily_range": "120d", "context": CONTEXT_BARS, "replay": 150},
    "1d": {
        "label": "일봉",
        "ranges": ("10y", "5y", "max"),
        "daily_range": None,
        "context": CONTEXT_BARS,
        "replay": 120,
    },
}

RawCacheKey = tuple[str, str, str]


@dataclass
class RoundState:
    round_id: str
    symbol: str
    name: str
    market: Market
    interval: Interval
    bars: list[TimingBar]
    daily_bars: list[TimingBar]
    context_start: int
    decision_idx: int
    cursor: int
    end_idx: int
    created_at: float
    capital_krw: int = CAPITAL_KRW
    status: Literal["playing", "long", "revealed"] = "playing"
    entry_idx: int | None = None
    entry_price: float | None = None
    result: DecisionResult | None = None
    mode: TimingMode = "1s"
    speed_ms: int = 1000
    is_manual: bool = False


class TimingService:
    """라운드 생성·서버 시계·결정·자동 청산을 담당하는 인메모리 서비스."""

    def __init__(self) -> None:
        self._rounds: dict[str, RoundState] = {}
        self._raw_cache: dict[RawCacheKey, tuple[float, dict]] = {}
        self._benchmark_cache: tuple[float, BenchmarkResponse] | None = None
        self._chart = ChartService()

    # ── 데이터 수집 ──────────────────────────────────────────────────
    async def _fetch_raw(self, symbol: str, range_period: str, interval: str) -> dict:
        key: RawCacheKey = (symbol, range_period, interval)
        now = time.time()
        cached = self._raw_cache.get(key)
        if cached and now - cached[0] < RAW_CACHE_TTL_SECONDS:
            return cached[1]
        try:
            raw = await self._chart.fetch_raw_yahoo_chart(symbol, range_period, interval)
        except Exception as exc:
            logger.warning(f"[timing] 차트 조회 실패({symbol}, {interval}): {exc}")
            raise
        self._raw_cache[key] = (now, raw)
        if len(self._raw_cache) > RAW_CACHE_MAX:
            for old_key in sorted(self._raw_cache, key=lambda k: self._raw_cache[k][0])[:40]:
                self._raw_cache.pop(old_key, None)
        return raw

    async def create_round(
        self,
        market: Market | Literal["ANY"] = "ANY",
        interval: Interval = "5m",
        rng: random.Random | None = None,
        capital_krw: int | None = None,
        mode: TimingMode = "1s",
    ) -> RoundCreated:
        """랜덤 종목·시점 라운드를 만들고 과거 봉만 반환한다."""
        self._purge(time.monotonic())
        speed_ms = MODE_SPEED_MS[mode]
        cfg = INTERVALS[interval]
        context_bars = cfg["context"]
        replay_bars = cfg["replay"]
        last_error: Exception | None = None

        for _ in range(MAX_ROUND_CANDIDATES):
            symbol, name, selected_market = await pick_symbol(market=market, rng=rng)
            try:
                bars: list[TimingBar] = []
                for range_period in cfg["ranges"]:
                    raw = await self._fetch_raw(symbol, range_period, interval)
                    bars = (
                        parse_daily_bars(raw, selected_market)
                        if interval == "1d"
                        else parse_bars(raw, selected_market)
                    )
                    if len(bars) >= context_bars + replay_bars + 10:
                        break
                if len(bars) < context_bars + replay_bars + 10:
                    raise ValueError(f"유효한 {cfg['label']} 봉이 부족해요.")

                if cfg["daily_range"]:
                    raw_daily = await self._fetch_raw(symbol, cfg["daily_range"], "1d")
                    daily_bars = parse_daily_bars(raw_daily, selected_market)
                else:
                    daily_bars = []

                # 전체 구간에서 골고루 뽑되, 플레이할 미래 봉은 충분히 남긴다.
                # 특히 일봉은 데이터 끝에 너무 가까운 시점을 제외해, 사용자가
                # 매수·매도할 틈 없이 자동 청산되는 라운드가 생기지 않게 한다.
                min_future_bars = (
                    MIN_DAILY_FUTURE_BARS if interval == "1d" else replay_bars * 3
                )
                # 일봉은 결정 시점 앞에 52주 데이터가 온전히 있어야 게이지를 만들 수 있다.
                # 과거가 부족한 종목은 아래 랜덤 선택에서 걸러져 다음 후보로 넘어간다.
                min_start = context_bars
                if interval == "1d":
                    first_52w = first_52w_index(bars)
                    if first_52w is not None:
                        min_start = max(context_bars, first_52w)
                latest_start = max(min_start, len(bars) - min_future_bars - 1)
                start_idx = pick_start_index(
                    len(bars), min_start, replay_bars, rng=rng, latest_start=latest_start
                )
                break
            except Exception as exc:
                last_error = exc
                logger.warning(f"[timing] 라운드 후보 실패({symbol}): {exc}")
        else:
            raise ValueError(f"라운드를 만들 종목을 찾지 못했어요: {last_error}")

        round_id = uuid.uuid4().hex[:12]
        state = RoundState(
            round_id=round_id,
            symbol=symbol,
            name=name,
            market=selected_market,
            interval=interval,
            bars=bars,
            daily_bars=daily_bars,
            context_start=start_idx - context_bars,
            decision_idx=start_idx,
            cursor=start_idx,
            end_idx=len(bars) - 1,
            created_at=time.monotonic(),
            capital_krw=capital_krw if capital_krw is not None else CAPITAL_KRW,
            mode=mode,
            speed_ms=speed_ms,
            is_manual=(mode == "manual"),
        )
        self._rounds[round_id] = state
        if len(self._rounds) > MAX_ROUNDS:
            for old_id in sorted(self._rounds, key=lambda rid: self._rounds[rid].created_at)[:20]:
                self._rounds.pop(old_id, None)

        decision_bar = bars[start_idx]
        week52 = week52_range(bars, start_idx) if interval == "1d" else None

        # 결정 시점 이후 일봉은 가격이 그대로 노출되므로 아예 보내지 않는다.
        daily_anchor = max(
            (i for i, bar in enumerate(daily_bars) if bar.time <= decision_bar.time),
            default=0,
        )
        return RoundCreated(
            round_id=round_id,
            interval=interval,
            interval_label=cfg["label"],
            decision_price=round(decision_bar.close, 2),
            context_bars=mask_bars(
                bars[state.context_start : start_idx + 1], state.context_start, start_idx
            ),
            daily_bars=mask_bars(daily_bars[: daily_anchor + 1], 0, daily_anchor, prefix="D"),
            speed_ms=speed_ms,
            mode=mode,
            capital_krw=state.capital_krw,
            fx_rate=FX_RATE_KRW.get(selected_market, 1.0),
            replay_bars=replay_bars,
            total_bars=len(bars),
            slippage_pct=SLIPPAGE_PCT,
            week52_low=week52[0] if week52 else None,
            week52_high=week52[1] if week52 else None,
            result=state.result,
        )

    async def benchmark(self) -> BenchmarkResponse:
        """S&P 500(SPY) 10년 가격 상승률을 계산해 캐시한다."""
        now = time.monotonic()
        cached = self._benchmark_cache
        if cached and now - cached[0] < BENCHMARK_TTL_SECONDS:
            return cached[1]

        raw = await self._fetch_raw(BENCHMARK_SYMBOL, BENCHMARK_RANGE, "1d")
        bars = parse_daily_bars(raw, "US")
        if len(bars) < 2:
            raise ValueError("S&P 500 10년 기준을 만들 일봉이 부족해요.")
        first, last = bars[0], bars[-1]
        if first.close <= 0:
            raise ValueError("S&P 500 기준 시작 가격이 올바르지 않아요.")

        result = BenchmarkResponse(
            symbol=BENCHMARK_SYMBOL,
            name="S&P 500",
            years=10,
            return_pct=round((last.close / first.close - 1) * 100, 2),
            start_date=first.label,
            end_date=last.label,
        )
        self._benchmark_cache = (now, result)
        return result

    # ── 내부 헬퍼 ────────────────────────────────────────────────────
    def _get_round(self, round_id: str) -> RoundState:
        state = self._rounds.get(round_id)
        if state is None:
            raise KeyError("라운드를 찾지 못했어요. 새로 시작해 주세요.")
        return state

    def _purge(self, now: float) -> None:
        expired = [
            rid for rid, state in self._rounds.items()
            if now - state.created_at > ROUND_TTL_SECONDS
        ]
        for rid in expired:
            self._rounds.pop(rid, None)

    def _allowed_idx(self, state: RoundState, now: float) -> int:
        if state.is_manual:
            # 수동 모드는 시간이 흐르지 않는다. advance()로만 커서가 움직인다.
            return state.cursor
        elapsed = max(0.0, now - state.created_at)
        steps = int(elapsed * 1000 / state.speed_ms)
        return min(state.decision_idx + steps, state.end_idx)

    def _close_if_finished(self, state: RoundState, idx: int) -> None:
        """마지막 봉까지 왔으면 자동 청산한다 (수동 모드도 데이터 끝에서는 동일)."""
        if idx < state.end_idx or state.status == "revealed":
            return
        action: Literal["AUTO_SELL", "AUTO_PASS"] = (
            "AUTO_SELL" if state.status == "long" else "AUTO_PASS"
        )
        self._finalize(state, action, idx, auto_closed=True)

    def _response(self, state: RoundState, new_bars: list[TimingBar]) -> ViewResponse:
        cursor = min(state.cursor, state.end_idx)
        current = state.bars[cursor]
        week52 = week52_range(state.bars, cursor) if state.interval == "1d" else None
        return ViewResponse(
            status=state.status,
            new_bars=new_bars,
            current_price=round(current.close, 2),
            current_time=relative_label(state.cursor, state.decision_idx),
            elapsed_bars=state.cursor - state.decision_idx,
            remaining_bars=max(0, state.end_idx - state.cursor),
            entry_price=state.entry_price,
            week52_low=week52[0] if week52 else None,
            week52_high=week52[1] if week52 else None,
            result=state.result,
        )

    def _finalize(
        self,
        state: RoundState,
        action: Literal["SELL", "PASS", "AUTO_SELL", "AUTO_PASS"],
        idx: int,
        auto_closed: bool = False,
        instant: bool = False,
    ) -> DecisionResult:
        price = state.bars[idx].close
        is_sell = action in ("SELL", "AUTO_SELL")
        entry_time = (
            state.bars[state.entry_idx].time
            if is_sell and state.entry_idx is not None
            else None
        )
        result = build_result(
            action=action,
            entry_price=state.entry_price if is_sell else None,
            entry_time=entry_time,
            exit_price=price,
            exit_time=state.bars[idx].time,
            future_bars=state.bars[idx + 1 :],
            capital_krw=state.capital_krw,
            holding_bars=idx - state.entry_idx if is_sell and state.entry_idx is not None else 0,
            auto_closed=auto_closed,
            instant=instant,
            slippage_pct=SLIPPAGE_PCT,
            # 실제로 플레이한 구간만 센다: 라운드 시작(결정 시점)부터 최종 매도·패스·자동청산까지.
            game_days=idx - state.decision_idx + 1,
        )
        result.identity = RoundIdentity(
            symbol=state.symbol,
            name=state.name,
            market=state.market,
            decision_time=state.bars[state.decision_idx].label,
        )
        result.reveal_bars = list(state.bars)
        state.status = "revealed"
        state.result = result
        state.cursor = state.end_idx
        return result

    # ── 공개 API ─────────────────────────────────────────────────────
    def view(self, round_id: str, now: float | None = None) -> ViewResponse:
        """서버 시계 기준 새 봉을 준다. 시간이 다하면 자동 청산하고 해답을 돌려준다."""
        state = self._get_round(round_id)
        current_now = now if now is not None else time.monotonic()
        if state.status == "revealed":
            return self._response(state, [])

        allowed = self._allowed_idx(state, current_now)
        start = state.cursor + 1
        new_bars = mask_bars(state.bars[start : allowed + 1], start, state.decision_idx)
        state.cursor = allowed

        self._close_if_finished(state, allowed)
        return self._response(state, new_bars)

    def advance(self, round_id: str) -> ViewResponse:
        """수동 모드에서 다음 봉을 한 개 직접 진행한다."""
        state = self._get_round(round_id)
        if not state.is_manual:
            raise ValueError("자동 진행 라운드에서는 봉을 직접 넘길 수 없어요.")
        if state.status == "revealed":
            return self._response(state, [])

        start = state.cursor + 1
        if start > state.end_idx:
            self._close_if_finished(state, state.cursor)
            return self._response(state, [])

        new_bars = mask_bars(state.bars[start : start + 1], start, state.decision_idx)
        state.cursor = start
        self._close_if_finished(state, start)
        return self._response(state, new_bars)

    def decide(
        self,
        round_id: str,
        action: Literal["BUY", "SELL", "PASS"],
        now: float | None = None,
    ) -> ViewResponse:
        """매수·매도·패스를 처리한다. 매도·패스에서만 미래를 공개한다."""
        state = self._get_round(round_id)
        if state.status == "revealed":
            raise ValueError("이미 끝난 라운드예요. 다음 라운드를 시작해 주세요.")

        current_now = now if now is not None else time.monotonic()
        allowed = self._allowed_idx(state, current_now)
        start = state.cursor + 1
        catchup = mask_bars(state.bars[start : allowed + 1], start, state.decision_idx)
        state.cursor = allowed

        if action == "BUY":
            if state.status != "playing":
                raise ValueError("이미 매수했어요. 매도 또는 패스해 주세요.")
            state.status = "long"
            state.entry_idx = allowed
            state.entry_price = round(state.bars[allowed].close, 2)
            return self._response(state, catchup)

        if action == "SELL":
            if state.status != "long":
                raise ValueError("매수한 뒤에 매도할 수 있어요.")
            self._finalize(state, "SELL", allowed)
        else:
            if state.status != "playing":
                raise ValueError("보유 중에는 패스할 수 없어요.")
            self._finalize(state, "PASS", allowed)

        return self._response(state, catchup)


timing_service = TimingService()
