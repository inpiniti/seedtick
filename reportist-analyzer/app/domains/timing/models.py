"""타이밍 연습 도메인 모델 (Pydantic).

미래 캔드는 결정(매도/패스) 이전에 절대 직렬화하지 않는다.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field


class TimingBar(BaseModel):
    """ 차트 한 봉. time은 epoch 초, label은 거래소 현지 시간 문자열. """

    time: int
    label: str
    open: float
    high: float
    low: float
    close: float
    volume: int


class DecisionResult(BaseModel):
    """매도·패스 이후에만 공개되는 해답."""

    action: Literal["SELL", "PASS", "AUTO_SELL", "AUTO_PASS"]
    entry_price: float | None = None
    entry_time: int | None = None
    exit_price: float
    exit_time: int = 0
    pnl_pct: float
    pnl_krw: int
    holding_bars: int
    best_price: float
    worst_price: float
    best_return_pct: float
    worst_return_pct: float
    future_days: int
    verdict: str
    tone: Literal["good", "ok", "miss"]
    auto_closed: bool = False
    future_bars: list[TimingBar] = Field(default_factory=list)


class RoundCreated(BaseModel):
    """라운드 생성 응답: 과거 봉만 포함한다."""

    round_id: str
    symbol: str
    name: str
    market: Literal["KR", "US"]
    decision_time: str
    decision_price: float
    context_bars: list[TimingBar]
    daily_bars: list[TimingBar]
    speed_ms: int
    capital_krw: int
    fx_rate: float
    replay_bars: int
    total_bars: int


class ViewResponse(BaseModel):
    """라운드 시계 조회 응답. revealed 상태일 때만 result가 채워진다."""

    status: Literal["playing", "long", "revealed"]
    new_bars: list[TimingBar] = Field(default_factory=list)
    current_price: float
    current_time: str
    elapsed_bars: int
    remaining_bars: int
    entry_price: float | None = None
    result: DecisionResult | None = None


class DecisionRequest(BaseModel):
    action: Literal["BUY", "SELL", "PASS"]
