"""AI 스윙 위원회 23개 결정론적 도구 API 응답/요청 모델 (Pydantic v2)."""

from typing import Any, Literal

from pydantic import BaseModel, Field

SeasonLiteral = Literal["ICE_AGE", "THAW", "BOOM", "PULLBACK"]


class SwingToolDefinition(BaseModel):
    name: str
    endpoint: str
    method: Literal["GET", "POST"] = "GET"
    desk: Literal["market", "discovery", "review", "risk", "decision"]
    description: str


class SwingToolManifestResponse(BaseModel):
    version: str = "1.0"
    tools: list[SwingToolDefinition] = Field(default_factory=list)


# ── Desk A: 시장 국면 6종 ─────────────────────────────────────────
class IndexStageItem(BaseModel):
    symbol: str
    name: str
    close: float | None = None
    sma20: float | None = None
    sma50: float | None = None
    sma150: float | None = None
    sma200: float | None = None
    slope_50d: float | None = None
    slope_200d: float | None = None
    stage_hint: int = 1
    ma_alignment: str = "혼재"
    drawdown_52w_pct: float | None = None
    weekly_trend: str = "보합"


class IndexStageResponse(BaseModel):
    market: str = "US"
    indices: list[IndexStageItem] = Field(default_factory=list)
    available: bool = True
    note: str = ""


class DistributionFtdResponse(BaseModel):
    market: str = "US"
    index_symbol: str = "SPY"
    distribution_days_25d: int = 0
    distribution_dates: list[str] = Field(default_factory=list)
    rally_attempt_day: int = 0
    ftd_detected: bool = False
    ftd_date: str | None = None
    ftd_gain_pct: float | None = None
    ftd_vol_vs_prev_pct: float | None = None
    status_hint: str = "조정"
    available: bool = True
    note: str = ""


class MarketBreadthResponse(BaseModel):
    market: str = "US"
    us_date: str = ""
    universe_size: int = 0
    above_ma20_pct: float = 0.0
    above_ma50_pct: float = 0.0
    above_ma200_pct: float = 0.0
    above_ma50_5d_ago_pct: float = 0.0
    new_high_52w_count: int = 0
    new_low_52w_count: int = 0
    ad_ratio_20d: float = 1.0
    index_vs_breadth_divergence: Literal["강세", "약세", "없음"] = "없음"
    source: str = "ondemand"
    available: bool = True
    note: str = ""


class MacroRegimeResponse(BaseModel):
    us10y: float | None = None
    us10y_20d_chg_bp: float | None = None
    us2y: float | None = None
    yield_spread_10y2y: float | None = None
    dxy: float | None = None
    dxy_trend: str = "보합"
    usdkrw: float | None = None
    usdkrw_20d_chg_pct: float | None = None
    hyg_lqd_ratio_trend: str = "보합"
    macro_headlines: list[str] = Field(default_factory=list)
    available: bool = True
    note: str = ""


class MacroCalendarEvent(BaseModel):
    date: str
    name: str
    importance: Literal["high", "med"] = "high"
    days_away: int


class MacroCalendarResponse(BaseModel):
    days: int = 10
    events: list[MacroCalendarEvent] = Field(default_factory=list)
    high_impact_within_3d: bool = False
    available: bool = True


class SentimentVolatilityResponse(BaseModel):
    market: str = "US"
    vix: float | None = None
    vix_sma20: float | None = None
    vix_ratio_vs_ma20: float | None = None
    vix_term_ratio: float | None = None
    fear_greed_score: float = 50.0
    fear_greed_zone: str = "중립"
    rsi_spy_14: float | None = None
    available: bool = True
    note: str = ""


# ── Desk B: 섹터·스윙 후보 발굴 2종 ───────────────────────────────
class SectorRotationItem(BaseModel):
    etf: str
    name: str
    ret_1w: float | None = None
    ret_1m: float | None = None
    ret_3m: float | None = None
    rs_vs_spy_1m: float | None = None
    rs_vs_spy_3m: float | None = None
    above_ma50_pct: float | None = None
    new_high_pct: float | None = None
    rank: int = 0


class SectorRotationResponse(BaseModel):
    market: str = "US"
    sectors: list[SectorRotationItem] = Field(default_factory=list)
    top_themes: list[str] = Field(default_factory=list)
    available: bool = True
    note: str = ""


class SwingCandidateItem(BaseModel):
    symbol: str
    name: str
    sector: str
    close: float
    med_dvol_20m: float
    rs_rank_120d: int
    rs_rank_60d: int
    trend_template_score: int
    dist_52w_high_pct: float
    dist_52w_low_pct: float
    natr_14: float
    ret_5d: float
    factor_score: float = 0.0
    setup_hint: str = "추세 지속"


class SwingScanResponse(BaseModel):
    market: str = "US"
    season: str = "THAW"
    scanned_count: int = 0
    passed_count: int = 0
    watchlist_only: bool = False
    candidates: list[SwingCandidateItem] = Field(default_factory=list)
    available: bool = True
    note: str = ""


# ── Desk C: 종목 정밀 심사 7종 ────────────────────────────────────
class ChartPatternsResponse(BaseModel):
    symbol: str
    base_weeks: int = 0
    base_depth_pct: float | None = None
    contractions: list[float] = Field(default_factory=list)
    is_vcp_candidate: bool = False
    is_cup_handle_candidate: bool = False
    is_flat_base: bool = False
    pivot_price: float | None = None
    pivot_distance_pct: float | None = None
    recent_breakout_date: str | None = None
    pattern_type: str = "없음"
    base_quality: Literal["A", "B", "C", "실패"] = "C"
    available: bool = True
    note: str = ""


class MaDistanceItem(BaseModel):
    period: int
    value: float | None = None
    dist_pct: float | None = None


class MaAndCandlesResponse(BaseModel):
    symbol: str
    close: float | None = None
    daily_mas: list[MaDistanceItem] = Field(default_factory=list)
    weekly_mas: list[MaDistanceItem] = Field(default_factory=list)
    ma_alignment: str = "혼재"
    ma_convergence_score: float = 0.0
    mtf_aligned: bool = False
    recent_candles: list[str] = Field(default_factory=list)
    overextended: bool = False
    available: bool = True
    note: str = ""


class BoxRange(BaseModel):
    high: float | None = None
    low: float | None = None
    width_pct: float | None = None


class BaseCandleInfo(BaseModel):
    date: str
    midpoint: float
    gain_pct: float


class SwingLevelsResponse(BaseModel):
    symbol: str
    last_close: float | None = None
    box_20d: BoxRange = Field(default_factory=BoxRange)
    box_60d: BoxRange = Field(default_factory=BoxRange)
    atr_14: float | None = None
    natr_14: float | None = None
    dist_ma10_atr: float | None = None
    dist_ma20_atr: float | None = None
    dist_ma50_atr: float | None = None
    base_candle: BaseCandleInfo | None = None
    supports: list[float] = Field(default_factory=list)
    resistances: list[float] = Field(default_factory=list)
    volatility_breakout_level: float | None = None
    available: bool = True
    note: str = ""


class VolumeSupplyResponse(BaseModel):
    symbol: str
    vol_sma50: float | None = None
    today_rvol_50d: float | None = None
    dryup_days_in_base: int = 0
    pocket_pivot_5d: bool = False
    up_down_vol_ratio_50d: float | None = None
    accumulation_days_20d: int = 0
    distribution_days_20d: int = 0
    kr_flow: dict[str, Any] = Field(default_factory=dict)
    supply_verdict: Literal["매집", "중립", "분배"] = "중립"
    available: bool = True
    note: str = ""


class FundamentalGrowthResponse(BaseModel):
    symbol: str
    quarterly_eps_yoy: list[float] = Field(default_factory=list)
    quarterly_rev_yoy: list[float] = Field(default_factory=list)
    eps_accelerating: bool = False
    last_surprise_pct: float | None = None
    roe_pct: float | None = None
    operating_margin_pct: float | None = None
    debt_to_equity: float | None = None
    market_cap: float | None = None
    pe_forward: float | None = None
    risk_flags: list[str] = Field(default_factory=list)
    available: bool = True
    note: str = ""


class GuruConsensusResponse(BaseModel):
    symbol: str
    available: bool = False
    report_date: str | None = None
    buy_votes: int = 0
    hold_votes: int = 0
    sell_votes: int = 0
    master_summary: str = ""
    dataroma_holders_count: int = 0
    screeners: list[str] = Field(default_factory=list)


class SwingNewsItem(BaseModel):
    title: str
    publisher: str = ""
    published_at: str = ""
    link: str = ""


class EventCatalystsResponse(BaseModel):
    symbol: str
    next_earnings_date: str | None = None
    days_to_earnings: int | None = None
    earnings_blackout: bool = False
    news: list[SwingNewsItem] = Field(default_factory=list)
    freshness: str = "재료 없음"
    keywords: list[str] = Field(default_factory=list)
    minefield_flags: list[str] = Field(default_factory=list)
    available: bool = True


# ── Desk D: 리스크·운용 4종 ───────────────────────────────────────
class TradeRiskRewardRequest(BaseModel):
    symbol: str
    entry_price: float
    pivot_price: float | None = None
    supports: list[float] = Field(default_factory=list)
    resistances: list[float] = Field(default_factory=list)
    atr_14: float | None = None
    max_60d_gap_down_pct: float | None = None


class TradeRiskRewardResponse(BaseModel):
    symbol: str
    suggested_stop_price: float
    stop_loss_pct: float
    hard_cap_stop_price: float
    effective_stop_price: float
    chase_pct_from_pivot: float
    within_chase_limit: bool
    target_1: float
    target_2: float
    rr_ratio: float
    max_60d_gap_down_pct: float | None = None
    passed: bool = True


class PortfolioHoldingItem(BaseModel):
    symbol: str
    sector: str = "Other"
    qty: float
    avg_price: float
    last_price: float
    pnl_pct: float
    weight_pct: float
    entry_date: str = ""
    holding_days: int = 0
    active_stop_price: float | None = None


class PortfolioStateResponse(BaseModel):
    account_id: str = "default"
    mode: str = "SHADOW"
    synced_at: str = ""
    is_stale: bool = True
    total_equity_usd: float = 0.0
    total_equity_krw: float = 0.0
    cash_usd: float = 0.0
    cash_krw: float = 0.0
    fx_rate: float = 1350.0
    current_exposure_pct: float = 0.0
    holdings: list[PortfolioHoldingItem] = Field(default_factory=list)
    available: bool = True


class SizingCandidateInput(BaseModel):
    symbol: str
    sector: str = "Other"
    stop_loss_pct: float = -7.0
    natr_14: float = 0.025
    is_existing_holding: bool = False
    existing_pnl_pct: float = 0.0
    existing_weight_pct: float = 0.0


class PositionSizingRequest(BaseModel):
    equity_usd: float
    season: SeasonLiteral = "THAW"
    target_exposure_pct: float = 30.0
    candidates: list[SizingCandidateInput] = Field(default_factory=list)
    holdings: list[PortfolioHoldingItem] = Field(default_factory=list)


class AllocationItem(BaseModel):
    symbol: str
    sector: str
    action: Literal["NEW_BUY", "PYRAMID_ADD"]
    weight_pct: float
    order_usd: float
    risk_at_stop_pct: float


class PositionSizingResponse(BaseModel):
    clamped_exposure_pct: float
    allocations: list[AllocationItem] = Field(default_factory=list)
    sector_weights: dict[str, float] = Field(default_factory=dict)
    violations: list[str] = Field(default_factory=list)


class HoldingHealthResponse(BaseModel):
    symbol: str
    current_price: float | None = None
    pnl_pct: float | None = None
    mfe_pct: float | None = None
    mae_pct: float | None = None
    drawdown_from_peak_pct: float | None = None
    below_ma10: bool = False
    below_ma20: bool = False
    below_ma50_on_high_vol: bool = False
    climax_top_signal: bool = False
    days_to_earnings: int | None = None
    trailing_stop_suggestion: float | None = None
    action_hint: Literal["HOLD", "TRIM_HALF", "TRAIL_STOP", "SELL_ALL"] = "HOLD"
    available: bool = True
    note: str = ""


# ── Desk E: 심의·복기 4종 ─────────────────────────────────────────
class RecentDecisionItem(BaseModel):
    plan_id: str
    date: str
    season: str
    confidence: float
    target_exposure_pct: float
    orders_count: int
    status: str = "PENDING"


class RecentDecisionsResponse(BaseModel):
    days: int = 10
    decisions: list[RecentDecisionItem] = Field(default_factory=list)
    season_flip_count_10d: int = 0
    available: bool = True


class PerformanceMetricsResponse(BaseModel):
    days: int = 30
    return_pct: float = 0.0
    mdd_pct: float = 0.0
    win_rate_pct: float = 0.0
    avg_r: float = 0.0
    loss_streak: int = 0
    spy_return_pct: float | None = None
    laya_v3_return_pct: float | None = None
    available: bool = True


class TradeJournalEntry(BaseModel):
    symbol: str
    entry_date: str
    exit_date: str | None = None
    entry_price: float
    exit_price: float | None = None
    pnl_usd: float = 0.0
    pnl_pct: float = 0.0
    r_multiple: float = 0.0
    exit_reason: str = ""
    plan_id: str | None = None
    entry_season: str = ""
    exit_season: str = ""


class TradeJournalResponse(BaseModel):
    days: int = 14
    closed_trades: list[TradeJournalEntry] = Field(default_factory=list)
    open_trades: list[TradeJournalEntry] = Field(default_factory=list)
    available: bool = True


class AgentAccuracyItem(BaseModel):
    agent_id: str
    total_calls: int = 0
    favorable_count: int = 0
    caution_count: int = 0
    favorable_avg_ret_5d: float | None = None
    caution_avg_ret_5d: float | None = None
    caution_stopout_avoid_rate: float | None = None
    brier_like_calibration: float | None = None


class AgentAccuracyResponse(BaseModel):
    days: int = 30
    agents: list[AgentAccuracyItem] = Field(default_factory=list)
    season_accuracy: dict[str, float] = Field(default_factory=dict)
    available: bool = True


class BatchSnapshotResponse(BaseModel):
    us_date: str
    market: str
    universe_size: int
    passed_count: int
    saved_to_supabase: bool = False
    breadth: MarketBreadthResponse
    sectors: SectorRotationResponse
    scan: SwingScanResponse
