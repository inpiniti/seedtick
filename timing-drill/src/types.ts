export interface Bar {
  /** epoch 초 */
  time: number;
  /** 거래소 현지 시간 라벨 (분봉: MM-DD HH:MM, 일봉: YYYY-MM-DD) */
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type Interval = "1m" | "5m" | "1d";

/** 봉 진행 방식: 1s/3s/5s는 자동, manual은 플레이어가 직접 봉을 넘긴다. */
export type TimingMode = "1s" | "3s" | "5s" | "manual";

export type Tone = "good" | "ok" | "miss";
export type DecisionAction = "SELL" | "PASS" | "AUTO_SELL" | "AUTO_PASS";
export type UserAction = "BUY" | "SELL" | "PASS";

export interface RoundIdentity {
  symbol: string;
  name: string;
  market: "KR" | "US";
  decision_time: string;
}

export interface DecisionResult {
  action: DecisionAction;
  identity: RoundIdentity | null;
  entry_price: number | null;
  entry_time: number | null;
  exit_price: number;
  /** 슬리피지 반영 체결가. 차트 마커는 원래 가격(entry_price/exit_price)을 쓴다. */
  entry_fill_price: number | null;
  exit_fill_price: number | null;
  exit_time: number;
  pnl_pct: number;
  pnl_krw: number;
  holding_bars: number;
  best_price: number;
  worst_price: number;
  best_return_pct: number;
  worst_return_pct: number;
  future_days: number;
  /** 이 라운드에서 진행한 거래일 수. 누적 일수에 더해 10년 완주를 판단한다. */
  game_days: number;
  verdict: string;
  tone: Tone;
  auto_closed: boolean;
  future_bars: Bar[];
  reveal_bars: Bar[];
}

export interface RoundCreated {
  round_id: string;
  interval: Interval;
  interval_label: string;
  mode: TimingMode;
  decision_price: number;
  context_bars: Bar[];
  daily_bars: Bar[];
  speed_ms: number;
  capital_krw: number;
  fx_rate: number;
  replay_bars: number;
  total_bars: number;
  slippage_pct: number;
}

export interface BenchmarkInfo {
  symbol: string;
  name: string;
  years: number;
  return_pct: number;
  start_date: string;
  end_date: string;
}

export interface ViewResponse {
  status: "playing" | "long" | "revealed";
  new_bars: Bar[];
  current_price: number;
  current_time: string;
  elapsed_bars: number;
  remaining_bars: number;
  entry_price: number | null;
  result: DecisionResult | null;
}
