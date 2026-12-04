// swingTypes.ts - 19동물 AI 스윙 위원회 도메인 · SSE · 계약 타입 정의

import type { Anchor, LlmClient, ModelPolicy, TraderProfile, Verdict } from './types.ts';

export type MarketSeason = 'ICE_AGE' | 'THAW' | 'BOOM' | 'PULLBACK';
export type DeskId = 'market' | 'discovery' | 'review' | 'risk' | 'decision';
export type DeskFilter = 'all' | DeskId;
export type ExecutionMode = 'SHADOW' | 'LIVE';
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

export const SEASON_META: Record<MarketSeason, SeasonMeta> = {
  ICE_AGE: {
    season: 'ICE_AGE',
    koLabel: '빙하기',
    emoji: '❄️',
    exposureMinPct: 0,
    exposureMaxPct: 10,
    maxSingleWeightPct: 10,
    summary: '지수 4단계 하락 또는 분배일 과다로 현금 방어(0~10%)를 우선해요.',
  },
  THAW: {
    season: 'THAW',
    koLabel: '해빙기',
    emoji: '🌱',
    exposureMinPct: 10,
    exposureMaxPct: 40,
    maxSingleWeightPct: 15,
    summary: '바닥 다지기와 팔로스루 초기 신호로 선별 탐색(10~40%)을 시작해요.',
  },
  BOOM: {
    season: 'BOOM',
    koLabel: '호황기',
    emoji: '☀️',
    exposureMinPct: 60,
    exposureMaxPct: 100,
    maxSingleWeightPct: 20,
    summary: '2단계 상승 추세와 건강한 시장폭으로 적극 투자(60~100%)를 운용해요.',
  },
  PULLBACK: {
    season: 'PULLBACK',
    koLabel: '반락기',
    emoji: '🍂',
    exposureMinPct: 20,
    exposureMaxPct: 50,
    maxSingleWeightPct: 15,
    summary: '단기 과열과 분배일 누적으로 신규 진입을 조이고(20~50%) 수익을 지켜요.',
  },
};

export interface DeskMeta {
  id: DeskId;
  label: string;
  shortLabel: string;
  description: string;
}

export const SWING_DESKS: DeskMeta[] = [
  {
    id: 'market',
    label: 'A. 시장 국면',
    shortLabel: '시장국면',
    description: '지수 추세 · 분배일 · 시장폭 · 매크로 · 심리로 오늘의 4계절을 판정해요.',
  },
  {
    id: 'discovery',
    label: 'B. 발굴',
    shortLabel: '종목발굴',
    description: '11개 섹터 상대강도와 트렌드 템플릿으로 스윙 후보 Top K를 추려요.',
  },
  {
    id: 'review',
    label: 'C. 종목 심사',
    shortLabel: '정밀심사',
    description: '차트 패턴 · 이평 · 타점 · 수급 · 실적/거장 · 이벤트를 6개 축으로 검증해요.',
  },
  {
    id: 'risk',
    label: 'D. 리스크·운용',
    shortLabel: '리스크',
    description: '손절(-8% 상한)과 손익비(R:R), 계절 비중 배분, 보유 트레일링 스톱을 설계해요.',
  },
  {
    id: 'decision',
    label: 'E. 심의·복기',
    shortLabel: '심의·복기',
    description: '레드팀 반대 심문 후 최종 SwingPlan을 확정하고 주간 체결 복기를 남겨요.',
  },
];

export interface SwingSpecialist {
  order: number;
  id: string;
  species: string;
  desk: DeskId;
  deskLabel: string;
  role: string;
  book: string;
  tools: string[];
  systemPrompt: string;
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
  market: 'US' | 'KR';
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
  market?: 'US' | 'KR';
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
  market: 'US' | 'KR';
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
  market: 'US' | 'KR';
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
  market: 'US' | 'KR';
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

export interface SwingCommitteeServiceOptions {
  analyzerBaseUrl?: string;
  llm?: LlmClient;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}
