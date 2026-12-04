// types.ts - 19동물 AI 스윙 위원회 프론트엔드 도메인·SSE·계약 타입

export type SwingMarket = 'US' | 'KR';
export type MarketSeason = 'ICE_AGE' | 'THAW' | 'BOOM' | 'PULLBACK';
export type DeskId = 'market' | 'discovery' | 'review' | 'risk' | 'decision';
export type DeskFilter = 'all' | DeskId;
export type ExecutionMode = 'SHADOW' | 'LIVE';
export type ModelPolicy = 'fast' | 'deep' | 'auto';
export type TraderProfile = 'beginner' | 'active' | 'office';
export type Verdict = '우호' | '중립' | '경계';
export type Anchor = 'center' | 'left' | 'right' | 'front' | 'back' | 'spread' | 'gather';
export type SwingOrderAction = 'SELL_ALL' | 'TRIM_HALF' | 'NEW_BUY' | 'PYRAMID_ADD';
export type SwingPlanStatus = 'PENDING' | 'CONSUMED' | 'EXPIRED' | 'REJECTED';

export interface SeasonMeta {
  season: MarketSeason;
  koLabel: string;
  emoji: string;
  exposureMinPct: number;
  exposureMaxPct: number;
  maxSingleWeightPct: number;
  summary: string;
}

export interface DeskMeta {
  id: DeskId;
  label: string;
  shortLabel: string;
  description: string;
}

export interface SwingSpecialistMeta {
  order: number;
  id: string;
  species: string;
  label: string;
  desk: DeskId;
  deskLabel: string;
  role: string;
  book: string;
  tools: string[];
}

export interface SwingPlanOrder {
  action: SwingOrderAction;
  symbol: string;
  sector: string;
  target_weight_pct: number;
  entry_trigger_price: number;
  chase_limit_price: number;
  stop_loss_price: number;
  target_price_1: number;
  reason: string;
  evidence_refs: string[];
  days_to_earnings?: number | null;
}

export interface HoldingStopSpec {
  stop_price: number;
  reason: string;
}

export interface SwingPlan {
  plan_id: string;
  market: SwingMarket;
  us_date: string;
  created_at: string;
  valid_until: string;
  mode: ExecutionMode;
  market_season: MarketSeason;
  season_confidence: number;
  target_equity_exposure_pct: number;
  orders: SwingPlanOrder[];
  holding_stops: Record<string, HoldingStopSpec>;
  watchlist: string[];
  summary_3lines: string[];
  status?: SwingPlanStatus;
  reject_reason?: string | null;
}

export interface SwingDeliberationRequest {
  query?: string;
  market?: SwingMarket;
  mode?: ExecutionMode;
  policy?: ModelPolicy;
  profile?: TraderProfile;
  includeWeeklyReview?: boolean;
  accountId?: string;
}

export interface SwingSeasonSummary {
  market_season: MarketSeason;
  ko_label: string;
  emoji: string;
  confidence: number;
  exposure_min_pct: number;
  exposure_max_pct: number;
  distribution_days_25d: number | null;
  breadth_above_ma50_pct: number | null;
  vix: number | null;
  spy_stage: number | null;
  reasons: string[];
}

export interface SwingCandidateSummary {
  symbol: string;
  name: string;
  sector: string;
  close: number;
  rs_rank_120d: number | null;
  trend_template_score: number;
  dist_52w_high_pct: number | null;
  natr_14?: number | null;
  factor_score?: number;
  setup_hint: string;
  selected?: boolean;
}

export interface SwingMetaEvent {
  type: 'meta';
  plan_id: string;
  market: SwingMarket;
  query: string;
  targetSymbol: string;
  mode: ExecutionMode;
  policy: ModelPolicy;
  total: number;
  us_date: string;
}

export interface SwingSeasonEvent {
  type: 'season';
  data: SwingSeasonSummary;
}

export interface SwingCandidatesEvent {
  type: 'candidates';
  market: SwingMarket;
  season: MarketSeason;
  watchlist_only: boolean;
  focus_sectors: string[];
  targetSymbol: string;
  candidates: SwingCandidateSummary[];
}

export interface SwingStepEvent {
  type: 'step';
  order: number;
  desk: DeskId;
  deskLabel: string;
  animal: string;
  species: string;
  role: string;
  book: string;
  tool: string;
  targetSymbol?: string;
  line: string;
  anchor: Anchor;
  addressee: string;
  handoffNote: string;
  verdict: Verdict;
  confidence: number;
  evidence: string[];
  result: Record<string, unknown>;
  model: string;
  elapsedMs: number;
  degraded?: boolean;
}

export interface SwingPlanEvent {
  type: 'plan';
  plan: SwingPlan;
}

export interface SwingDoneEvent {
  type: 'done';
  plan_id: string;
  market_season: MarketSeason;
  summary: string;
  steps: number;
}

export interface SwingErrorEvent {
  type: 'error';
  message: string;
}

export type SwingEvent =
  | SwingMetaEvent
  | SwingSeasonEvent
  | SwingCandidatesEvent
  | SwingStepEvent
  | SwingPlanEvent
  | SwingDoneEvent
  | SwingErrorEvent;

export interface SwingHoldingItem {
  symbol: string;
  sector: string;
  qty: number;
  avg_price: number;
  last_price: number;
  pnl_pct: number;
  weight_pct: number;
  entry_date: string;
  holding_days: number;
  active_stop_price: number | null;
}

export interface SwingPortfolioSummary {
  account_id: string;
  mode: ExecutionMode;
  synced_at: string | null;
  is_stale: boolean;
  total_equity_usd: number;
  total_equity_krw: number;
  cash_usd: number;
  cash_krw: number;
  fx_rate: number;
  current_exposure_pct: number;
  holdings: SwingHoldingItem[];
  available: boolean;
}

export interface SwingSectorSummary {
  etf: string;
  name: string;
  ret_1w: number | null;
  ret_1m: number | null;
  rs_vs_spy_1m: number | null;
  rank: number;
}

export interface SwingDashboardOverview {
  market: SwingMarket;
  us_date: string;
  season: SwingSeasonSummary;
  focus_sectors: string[];
  sectors: SwingSectorSummary[];
  candidates: SwingCandidateSummary[];
  portfolio: SwingPortfolioSummary;
  latest_plan: SwingPlan | null;
  latest_logs: SwingStepEvent[];
  analyzer_available: boolean;
}

export interface WeeklyReviewResponse {
  plan_id: string | null;
  days: number;
  step: SwingStepEvent;
  journal: Record<string, unknown>;
  accuracy: Record<string, unknown>;
  performance: Record<string, unknown>;
}
