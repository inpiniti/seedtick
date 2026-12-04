"""타이밍 연습 라운드 서비스.

서버가 커서와 시계를 소유한다. 클라이언트는 과거 봉만 받고,
매도·패스가 확정된 뒤에만 미래 봉을 받는다. 영속 저장은 하지 않는다.
"""
from __future__ import annotations

import asyncio
import logging
import random
import time
import uuid
from dataclasses import dataclass
from typing import Literal

from app.domains.screener.chart_service import ChartService
from app.domains.timing.models import (
    DecisionResult,
    RoundCreated,
    RoundIdentity,
    TimingBar,
    ViewResponse,
)
from app.domains.timing.session import (
    mask_bars,
    parse_bars,
    parse_daily_bars,
    pick_start_index,
    relative_label,
)
from app.domains.timing.universe import pick_symbol
from app.domains.timing.verdict import build_result

logger = logging.getLogger("timing")

CONTEXT_BARS = 120          # 라운드 시작 시 보여주는 과거 봉 (약 10시간)
REPLAY_BARS = 150           # 라이브 재생 봉 수 (1봉 = 1초 → 2분 30초)
SPEED_MS = 1000
CAPITAL_KRW = 10_000_000
USD_KRW = 1_350.0
ROUND_TTL_SECONDS = 1800
MAX_ROUNDS = 200
RAW_CACHE_TTL_SECONDS = 3600
RAW_CACHE_MAX = 120

RawCacheKey = tuple[str, str, str]


@dataclass
class RoundState:
    round_id: str
    symbol: str
    name: str
    market: Literal["KR", "US"]
    bars: list[TimingBar]
    daily_bars: list[TimingBar]
    context_start: int
    decision_idx: int
    cursor: int
    end_idx: int
    created_at: float
    status: Literal["playing", "long", "revealed"] = "playing"
    entry_idx: int | None = None
    entry_price: float | None = None
    result: DecisionResult | None = None


class TimingService:
    """라운드 생성·서버 시계·결정·자동 청산을 담당하는 인메모리 서비스."""

    def __init__(self) -> None:
        self._rounds: dict[str, RoundState] = {}
        self._raw_cache: dict[RawCacheKey, tuple[float, dict]] = {}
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
        market: Literal["KR", "US", "ANY"] = "ANY",
        rng: random.Random | None = None,
    ) -> RoundCreated:
        """랜덤 종목·시점 라운드를 만들고 과거 봉만 반환한다."""
        self._purge(time.monotonic())
        last_error: Exception | None = None

        for _ in range(3):
            symbol, name, selected_market = pick_symbol(market=market, rng=rng)
            try:
                raw_5m, raw_1d = await asyncio.gather(
                    self._fetch_raw(symbol, "60d", "5m"),
                    self._fetch_raw(symbol, "120d", "1d"),
                )
                bars = parse_bars(raw_5m, selected_market)
                daily_bars = parse_daily_bars(raw_1d, selected_market)
                if len(bars) < CONTEXT_BARS + REPLAY_BARS + 10:
                    raise ValueError("유효한 5분봉이 부족해요.")
                latest_start = max(CONTEXT_BARS, len(bars) // 3)
                start_idx = pick_start_index(
                    len(bars), CONTEXT_BARS, REPLAY_BARS, rng=rng, latest_start=latest_start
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
            bars=bars,
            daily_bars=daily_bars,
            context_start=start_idx - CONTEXT_BARS,
            decision_idx=start_idx,
            cursor=start_idx,
            end_idx=len(bars) - 1,
            created_at=time.monotonic(),
        )
        self._rounds[round_id] = state
        if len(self._rounds) > MAX_ROUNDS:
            for old_id in sorted(self._rounds, key=lambda rid: self._rounds[rid].created_at)[:20]:
                self._rounds.pop(old_id, None)

        decision_bar = bars[start_idx]
        # 결정 시점 이후 일봉은 가격이 그대로 노출되므로 아예 보내지 않는다.
        daily_anchor = max(
            (i for i, bar in enumerate(daily_bars) if bar.time <= decision_bar.time),
            default=0,
        )
        return RoundCreated(
            round_id=round_id,
            decision_price=round(decision_bar.close, 2),
            context_bars=mask_bars(
                bars[state.context_start : start_idx + 1], state.context_start, start_idx
            ),
            daily_bars=mask_bars(daily_bars[: daily_anchor + 1], 0, daily_anchor, prefix="D"),
            speed_ms=SPEED_MS,
            capital_krw=CAPITAL_KRW,
            fx_rate=USD_KRW,
            replay_bars=REPLAY_BARS,
            total_bars=len(bars),
        )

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
        elapsed = max(0.0, now - state.created_at)
        steps = int(elapsed * 1000 / SPEED_MS)
        return min(state.decision_idx + steps, state.end_idx)

    def _response(self, state: RoundState, new_bars: list[TimingBar]) -> ViewResponse:
        current = state.bars[min(state.cursor, state.end_idx)]
        return ViewResponse(
            status=state.status,
            new_bars=new_bars,
            current_price=round(current.close, 2),
            current_time=relative_label(state.cursor, state.decision_idx),
            elapsed_bars=state.cursor - state.decision_idx,
            remaining_bars=max(0, state.end_idx - state.cursor),
            entry_price=state.entry_price,
            result=state.result,
        )

    def _finalize(
        self,
        state: RoundState,
        action: Literal["SELL", "PASS", "AUTO_SELL", "AUTO_PASS"],
        idx: int,
        auto_closed: bool = False,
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
            capital_krw=CAPITAL_KRW,
            holding_bars=idx - state.entry_idx if is_sell and state.entry_idx is not None else 0,
            auto_closed=auto_closed,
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

        if allowed >= state.end_idx:
            action: Literal["AUTO_SELL", "AUTO_PASS"] = (
                "AUTO_SELL" if state.status == "long" else "AUTO_PASS"
            )
            self._finalize(state, action, allowed, auto_closed=True)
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
