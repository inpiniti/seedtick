"""타이밍 연습 도메인 모델 (Pydantic).

결정(매도/패스) 이전에는 미래 캔들뿐 아니라 종목·시장·날짜도 절대 직렬화하지 않는다.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Interval = Literal["1m", "5m", "1d"]
# 봉 진행 방식: 1s/3s/5s 자동 진행, manual은 플레이어가 직접 봉을 넘긴다.
TimingMode = Literal["1s", "3s", "5s", "manual"]
# 타이밍 연습 유니버스: 미국·한국을 포함한 전 세계 주요 증시.
Market = Literal[
    "US", "KR", "JP", "CN", "HK", "TW", "IN", "SG", "AU", "DE", "GB", "FR",
    "CH", "NL", "IT", "ES", "SE", "CA", "BR", "MX", "ZA", "ID", "TR", "NZ",
]


class TimingBar(BaseModel):
    """차트 한 봉. time은 epoch 초, label은 결정 전에는 상대 라벨(T-120 등)이다."""

    time: int
    label: str
    open: float
    high: float
    low: float
    close: float
    volume: int


class RoundIdentity(BaseModel):
    """결정 이후에만 공개되는 종목·시점 정보."""

    symbol: str
    name: str
    market: Market
    decision_time: str


class DecisionResult(BaseModel):
    """매도·패스 이후에만 공개되는 해답."""

    action: Literal["SELL", "PASS", "AUTO_SELL", "AUTO_PASS"]
    identity: RoundIdentity | None = None
    entry_price: float | None = None
    entry_time: int | None = None
    exit_price: float
    entry_fill_price: float | None = None
    exit_fill_price: float | None = None
    exit_time: int = 0
    pnl_pct: float
    pnl_krw: int
    holding_bars: int
    best_price: float
    worst_price: float
    best_return_pct: float
    worst_return_pct: float
    future_days: int
    # 실제로 플레이한 거래일 수 (일봉 기준): 시작부터 매도·패스·자동청산까지. 10년 챌린지에 누적한다.
    game_days: int = 0
    verdict: str
    tone: Literal["good", "ok", "miss"]
    auto_closed: bool = False
    # 최근 시점이라 플레이 없이 즉시 자동 매도된 라운드.
    instant: bool = False
    future_bars: list[TimingBar] = Field(default_factory=list)
    reveal_bars: list[TimingBar] = Field(default_factory=list)


class RoundCreated(BaseModel):
    """라운드 생성 응답: 과거 봉만 제공하되, 최근 시점이면 해답을 함께 담는다.

    최근 시점으로 자동 매도된 라운드는 result가 채워지고, 클라이언트는 기다림 없이
    해답을 바로 보여준다. 그 외에는 결정 전이므로 result는 비어 있다.
    """

    round_id: str
    interval: Interval
    interval_label: str
    decision_price: float
    context_bars: list[TimingBar]
    daily_bars: list[TimingBar]
    speed_ms: int
    capital_krw: int
    fx_rate: float
    replay_bars: int
    total_bars: int
    mode: TimingMode = "1s"
    slippage_pct: float = 0.0
    # 일봉 라운드의 결정 시점 52주(365일) 최저·최고가. 분봉에서는 None.
    week52_low: float | None = None
    week52_high: float | None = None
    result: DecisionResult | None = None


class ViewResponse(BaseModel):
    """라운드 시계 조회 응답. revealed 상태일 때만 result가 채워진다."""

    status: Literal["playing", "long", "revealed"]
    new_bars: list[TimingBar] = Field(default_factory=list)
    current_price: float
    current_time: str
    elapsed_bars: int
    remaining_bars: int
    entry_price: float | None = None
    # 현재 커서 기준 52주 범위. 봉이 흐를 때마다 갱신된다(일봉만 해당).
    week52_low: float | None = None
    week52_high: float | None = None
    result: DecisionResult | None = None


class BenchmarkResponse(BaseModel):
    """S&P 500 10년 가격 상승률. 클라이언트가 최종 승패를 비교하는 기준."""

    symbol: str
    name: str
    years: int
    return_pct: float
    start_date: str
    end_date: str


class RoundRequest(BaseModel):
    interval: Interval = "5m"
    mode: TimingMode = "1s"
    # 클라이언트가 들고 있는 누적 자산을 넘기면 해당 금액 기준으로 손익을 계산한다.
    capital_krw: int | None = Field(default=None, gt=0)


class DecisionRequest(BaseModel):
    action: Literal["BUY", "SELL", "PASS"]
