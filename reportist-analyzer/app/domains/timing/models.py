"""타이밍 연습 도메인 모델 (Pydantic).

결정(매도/패스) 이전에는 미래 캔들뿐 아니라 종목·시장·날짜도 절대 직렬화하지 않는다.
"""
from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, Field, field_validator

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
    # 이번 라운드에 걸었던 마틴게일 배팅금(원). 손익은 이 금액을 기준으로 계산한다.
    bet_krw: int = 0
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
    # 이번 라운드의 마틴게일 배팅금(원).
    bet_krw: int = 0
    fx_rate: float
    replay_bars: int
    total_bars: int
    mode: TimingMode = "1s"
    slippage_pct: float = 0.0
    # 일봉 라운드의 결정 시점 52주(365일) 최저·최고가. 분봉에서는 None.
    week52_low: float | None = None
    week52_high: float | None = None
    result: DecisionResult | None = None
    # 유효한 게임 세션 토큰을 넘겼으면 갱신된 상태와 토큰을 함께 돌려준다.
    game: GameSession | None = None


class ViewResponse(BaseModel):
    """라운드 시계 조회 응답. revealed 상태일 때만 result가 채워진다."""

    status: Literal["playing", "long", "revealed"]
    new_bars: list[TimingBar] = Field(default_factory=list)
    current_price: float
    current_time: str
    elapsed_bars: int
    remaining_bars: int
    # 이번 라운드의 마틴게일 배팅금(원). 구 서버 응답에는 없을 수 있다.
    bet_krw: int = 0
    entry_price: float | None = None
    # 플레이 중 가린 시간(PLAY_TIME_BASE+idx) 기준 진입 봉. 보유 중 라이브 마커용이며,
    # 해답 공개 후 마커는 result.entry_time(실제 시간)을 쓴다. 구 서버는 내려주지 않는다.
    entry_time: int | None = None
    # 현재 커서 기준 52주 범위. 봉이 흐를 때마다 갱신된다(일봉만 해당).
    week52_low: float | None = None
    week52_high: float | None = None
    result: DecisionResult | None = None
    # 자동 진행 라운드가 일시정지 상태인지. 구버전 응답과의 호환을 위해 기본값은 False.
    paused: bool = False
    # 유효한 게임 세션 토큰을 넘겼으면 갱신된 상태와 토큰을 함께 돌려준다.
    game: GameSession | None = None
    # AI 플레이어(ai-step)가 방금 내린 판단. 일반 폴링 응답에서는 비어 있다.
    ai_action: str | None = None
    # 판단에 쓴 모델 ID (예: "ratio5_lgbm"). 구 서버 응답에는 없을 수 있다.
    ai_model: str | None = None
    ai_prob_profit_20d: float | None = None
    ai_expected_ret_20d_net: float | None = None
    # ratio5_lgbm의 5일 기대수익률(%). 다른 모델이 판단했거나 구 서버면 None.
    ai_expected_ret_5d_pct: float | None = None
    # LLM 감사 게이트(TIMING_LLM_GATE)가 판정 직전에 낸 IR 판정·근거. 게이트 OFF면 비어 있다.
    ai_llm_verdict: str | None = None
    ai_llm_trace: list[str] = Field(default_factory=list)


class PauseRequest(BaseModel):
    """자동 진행 시계 정지/재개. 같은 값을 여러 번 보내도 상태가 꼬이지 않는다."""

    paused: bool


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
    # 게임 세션 토큰이 있으면 서명된 자산이 우선한다(조작 방지).
    # 파산으로 자산이 0원이 된 뒤에도 다음 라운드를 만들 수 있게 0을 허용한다.
    capital_krw: int | None = Field(default=None, ge=0)
    game_token: str | None = None


class DecisionRequest(BaseModel):
    action: Literal["BUY", "SELL", "PASS"]
    # 클릭 시점에 클라이언트 차트에 그려져 있던 봉의 경과 개수(결정 시점=0).
    # 요청 비행 시간·차트 스태거로 서버 도착 시점의 허용 봉이 앞설 수 있어
    # 서버가 최대 DECISION_REWIND_BARS봉까지 되감아 체결한다. 구 클라이언트는 생략한다.
    elapsed_bars: int | None = Field(default=None, ge=0)


# ── 다기간 챌린지 · 무로그인 기록 · 리더보드 ────────────────────────
ChallengeYears = Literal[1, 3, 5, 10]
Tier = Literal["챌린저", "마스터", "다이아몬드", "플래티넘", "골드", "실버", "브론즈"]
LeaderboardPeriod = Literal["today", "week", "month", "all"]


class GameSession(BaseModel):
    """서버가 서명한 게임 상태. 토큰은 클라이언트가 그대로 들고 있다가 기록 등록에 쓴다."""

    game_id: str
    challenge_years: ChallengeYears
    mode: TimingMode
    initial_capital_krw: int
    capital_krw: int
    target_days: int
    cumulative_days: int
    rounds_played: int
    trades_count: int
    win_trades_count: int
    # 다음 라운드에 걸 배팅금(원)과 연속 패배 횟수. 10,000원에서 시작해
    # 패배하면 2배, 승리하면 기본값으로 리셋하며 자본을 넘지 않는다.
    bet_krw: int = 0
    bet_streak: int = 0
    game_token: str


class GameStartRequest(BaseModel):
    challenge_years: ChallengeYears = 3
    mode: TimingMode = "1s"
    # 익명 기기 구분용 SHA-256 해시. 로그인은 아니며 닉네임 합산에 영향을 주지 않는다.
    client_id: str | None = Field(default=None, max_length=64)


class BenchmarksResponse(BaseModel):
    """1/3/5/10년 벤치마크를 한 번에 반환."""

    items: list[BenchmarkResponse]


class TimingRecord(BaseModel):
    game_id: str
    nickname: str
    challenge_years: ChallengeYears
    target_days: int
    cumulative_days: int
    speed_mode: TimingMode
    initial_capital_krw: int
    final_capital_krw: int
    total_return_pct: float
    benchmark_return_pct: float
    alpha_pct: float
    cagr_pct: float
    excess_cagr_pct: float
    is_win: bool
    tier: Tier
    rounds_played: int
    trades_count: int
    win_trades_count: int
    created_at: str
    # Level A (구데이터는 0/None으로 내려간다)
    mdd_pct: float = 0.0
    min_capital_krw: int | None = None
    peak_capital_krw: int | None = None
    sum_win_pct: float = 0.0
    sum_loss_pct: float = 0.0
    max_win_pct: float | None = None
    max_loss_pct: float | None = None
    sum_win_hold_days: int = 0
    sum_loss_hold_days: int = 0
    archetype: str | None = None
    pass_count: int = 0
    pass_good_count: int = 0
    pass_miss_count: int = 0
    auto_close_count: int = 0
    max_win_streak: int = 0
    max_loss_streak: int = 0
    sum_wait_days: int = 0
    pause_count: int = 0
    play_duration_sec: int | None = None
    client_id: str | None = None


class MyRank(BaseModel):
    rank: int
    total: int
    # 상위 N% (내 순위 / 전체 인원, 올림)
    percentile: int


class LeaderboardEntry(BaseModel):
    rank: int
    game_id: str
    nickname: str
    tier: Tier
    is_win: bool
    total_return_pct: float
    challenge_years: ChallengeYears
    speed_mode: TimingMode
    trades_count: int
    cumulative_days: int
    target_days: int
    created_at: str
    is_mine: bool = False


class LeaderboardStats(BaseModel):
    count: int
    avg_return_pct: float
    win_rate_pct: float


class LeaderboardResponse(BaseModel):
    years: ChallengeYears
    period: LeaderboardPeriod
    entries: list[LeaderboardEntry]
    stats: LeaderboardStats
    me: MyRank | None = None


class RecordCreateRequest(BaseModel):
    game_token: str
    nickname: str = "아무개"


class RecordUpdateRequest(BaseModel):
    game_token: str
    nickname: str


# ── 누적 티어 / 랭킹 ────────────────────────────────────────────────
MatchGrade = Literal["압승", "대승", "우수", "승리", "석패", "패배", "완패"]


class TierUpdate(BaseModel):
    """한 판 반영 후의 티어 변동. 결과 화면의 LP 게이지·승급 연출에 쓴다."""

    grade: MatchGrade
    tier_before: Tier
    tier_after: Tier
    rating_before: int
    rating_after: int
    lp_delta: int
    lp_chips: list[str] = Field(default_factory=list)
    lp_in_tier: int = 0
    lp_to_next: int | None = None
    tier_floor: int = 0
    total_players: int = 0
    win_streak: int = 0
    max_win_streak: int = 0
    promoted: bool = False
    demoted: bool = False
    at_risk: bool = False
    peak_tier: Tier = "브론즈"
    games_played: int = 0
    wins: int = 0
    tier_rank: int | None = None


class TierPreview(BaseModel):
    """디폴트 닉네임 상태에서 "닉네임을 정하면" 보여줄 미리보기."""

    message: str
    tier_before: Tier
    rating_before: int
    lp_delta: int
    tier_after: Tier
    grade: MatchGrade


class RankProfile(BaseModel):
    """로비·헤더용 내 현재 랭크."""

    registered: bool
    nickname: str | None = None
    tier: Tier = "브론즈"
    rating: int = 0
    lp_in_tier: int = 0
    lp_to_next: int | None = None
    tier_floor: int = 0
    peak_tier: Tier = "브론즈"
    win_streak: int = 0
    max_win_streak: int = 0
    games_played: int = 0
    wins: int = 0
    at_risk: bool = False
    tier_rank: int | None = None
    total_players: int = 0
    recovery_code: str | None = None


class MyProfileResponse(BaseModel):
    profile: RankProfile


class NicknameCheckResponse(BaseModel):
    available: bool
    reason: str | None = None
    is_default: bool = False


class NicknameRecoveryRequest(BaseModel):
    nickname: str = Field(min_length=2, max_length=12)
    recovery_code: str = Field(min_length=8, max_length=16)
    client_id: str | None = Field(default=None, max_length=64)


class NicknameRecoveryResponse(BaseModel):
    ok: bool
    message: str
    profile: RankProfile | None = None


class TierLeaderboardEntry(BaseModel):
    rank: int
    nickname: str
    tier: Tier
    rating: int
    lp_in_tier: int
    win_streak: int
    games_played: int
    wins: int
    peak_tier: Tier
    is_mine: bool = False


class TierLeaderboardResponse(BaseModel):
    entries: list[TierLeaderboardEntry]
    total: int


class RecordResponse(BaseModel):
    record: TimingRecord
    my_rank: MyRank | None = None
    tier_update: TierUpdate | None = None
    pending_tier_preview: TierPreview | None = None
    recovery_code: str | None = None


# ── 닉네임별 통계 (로그인 없이 공개 프로필) ────────────────────────
class PlayerSummary(BaseModel):
    records: int
    wins: int
    win_rate_pct: float
    best_tier: Tier | None
    recent_tier: Tier | None
    best_return_pct: float
    avg_excess_cagr_pct: float
    # 전체 기록의 연환산 초과수익률 기준 상위 N% (작을수록 잘한다)
    percentile: int | None
    total_trades: int
    payoff_ratio: float | None
    archetype: str | None
    mdd_pct: float | None
    pass_dodge_rate_pct: float | None
    level_a_count: int


class PlayerTrendPoint(BaseModel):
    created_at: str
    years: ChallengeYears
    total_return_pct: float
    excess_cagr_pct: float
    # 최근 5판 연환산 초과수익률 이동평균
    rolling_avg_pct: float


class PlayerModeStat(BaseModel):
    mode: TimingMode
    records: int
    wins: int
    win_rate_pct: float
    avg_excess_cagr_pct: float


class PlayerYearStat(BaseModel):
    years: ChallengeYears
    records: int
    wins: int
    win_rate_pct: float
    avg_return_pct: float
    tiers: dict[str, int]


class PlayerRecordPoint(BaseModel):
    game_id: str
    created_at: str
    years: ChallengeYears
    total_return_pct: float
    excess_cagr_pct: float
    trades_count: int
    rounds_played: int
    # 거래 참여율 = 거래 수 / 라운드 수
    participation_pct: float
    tier: Tier
    is_win: bool


class PlayerGroupStat(BaseModel):
    label: str
    rounds: int
    wins: int
    win_rate_pct: float
    avg_pnl_pct: float


class PlayerLevelB(BaseModel):
    rounds: int
    avg_mfe_pct: float | None
    avg_mae_pct: float | None
    # 실현 수익률 / 보유 중 최대 평가익 (높을수록 고점을 잘 챙긴다)
    capture_ratio_pct: float | None
    markets: list[PlayerGroupStat]
    contexts: list[PlayerGroupStat]


class PlayerStatsResponse(BaseModel):
    nickname: str
    summary: PlayerSummary
    trend: list[PlayerTrendPoint]
    modes: list[PlayerModeStat]
    years: list[PlayerYearStat]
    scatter: list[PlayerRecordPoint]
    recent: list[PlayerRecordPoint]
    level_b: PlayerLevelB
    # 누적 티어 프로필 (닉네임을 등록한 플레이어만 값이 채워진다)
    rank_profile: RankProfile | None = None
    # 구버전 기록에는 Level A/B 값이 없다는 안내
    note: str | None = None


# ── 개발자 피드백 ───────────────────────────────────────────────────
FeedbackType = Literal["bug", "idea", "other"]


class FeedbackRequest(BaseModel):
    """개발자에게 보내는 피드백. 진행 중 종목·날짜는 담지 않아 스포일러 위험이 없다."""

    type: FeedbackType = "other"
    message: str = Field(min_length=5, max_length=2000)
    email: str | None = Field(default=None, max_length=200)
    nickname: str | None = Field(default=None, max_length=30)
    # phase·selectedYears·selectedMode·round_id·viewport 정도의 진단 정보만 받는다.
    context: dict[str, str | int | float | bool | None] = Field(default_factory=dict)
    # honeypot: 봇이 채우면 조용히 무시한다.
    website: str = ""

    @field_validator("email")
    @classmethod
    def _check_reply_email(cls, value: str | None) -> str | None:
        if not value:
            return value
        value = value.strip()
        if not value:
            return None
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", value):
            raise ValueError("이메일 주소를 확인해 주세요.")
        return value


class FeedbackResponse(BaseModel):
    ok: bool
    delivered: bool
    message: str
