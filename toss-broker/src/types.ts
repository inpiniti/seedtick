// types.ts - AI 스윙 집행기 도메인 및 계약 타입 정의

export type MarketSeason = 'ICE_AGE' | 'THAW' | 'BOOM' | 'PULLBACK';
export type ExecutionMode = 'SHADOW' | 'LIVE';
export type SwingOrderAction = 'SELL_ALL' | 'TRIM_HALF' | 'NEW_BUY' | 'PYRAMID_ADD';
export type ExecutionAction = SwingOrderAction | 'STOP_LOSS';
export type SwingPlanStatus = 'PENDING' | 'CONSUMED' | 'EXPIRED' | 'REJECTED';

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

export interface PortfolioHolding {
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

export interface PortfolioSnapshot {
  account_id: string;
  mode: ExecutionMode;
  synced_at: string;
  total_equity_usd: number;
  total_equity_krw: number;
  cash_usd: number;
  cash_krw: number;
  fx_rate: number;
  exposure_pct: number;
  holdings: PortfolioHolding[];
  daily_start_equity_usd?: number;
}

export interface ExecutionRecord {
  plan_id: string | null;
  us_date: string;
  mode: ExecutionMode;
  symbol: string;
  side: 'BUY' | 'SELL';
  action: ExecutionAction;
  requested_usd: number;
  filled_qty: number;
  filled_price: number;
  order_id: string | null;
  client_order_id: string;
  reason: string;
  executed_at: string;
}

export interface SeasonHistoryPoint {
  us_date: string;
  market_season: MarketSeason;
}

export interface ApprovedOrderPlan {
  action: SwingOrderAction;
  symbol: string;
  sector: string;
  side: 'BUY' | 'SELL';
  targetWeightPct: number;
  requestedUsd: number;
  sellQuantityRatio?: number;
  effectiveStopPrice: number;
  clientOrderId: string;
  reason: string;
}

export interface ConstitutionViolation {
  rule: string;
  symbol?: string;
  code: string;
  message: string;
}

export interface ConstitutionDecision {
  accepted: boolean;
  effectiveSeason: MarketSeason;
  clampedExposurePct: number;
  approvedOrders: ApprovedOrderPlan[];
  skippedOrders: ConstitutionViolation[];
  updatedStops: Record<string, number>;
  rejectReason?: string;
}

export interface MarketSessionBlock {
  start: string;
  end: string;
  startHmKst: string;
  endHmKst: string;
}

export interface UsSessionDetails {
  date: string;
  dayMarket: MarketSessionBlock | null;
  preMarket: MarketSessionBlock | null;
  regularMarket: MarketSessionBlock | null;
  afterMarket: MarketSessionBlock | null;
  overnightSessionKst: [string, string] | null;
}
