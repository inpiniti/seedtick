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

/** 전 세계 주요 증시. 미국·한국뿐 아니라 아시아·유럽·아메리카·오세아니아를 포함한다. */
export type Market =
  | "US" | "KR" | "JP" | "CN" | "HK" | "TW" | "IN" | "SG" | "AU" | "DE" | "GB" | "FR"
  | "CH" | "NL" | "IT" | "ES" | "SE" | "CA" | "BR" | "MX" | "ZA" | "ID" | "TR" | "NZ";

/** 봉 진행 방식: 1s/3s/5s는 자동, manual은 플레이어가 직접 봉을 넘긴다. */
export type TimingMode = "1s" | "3s" | "5s" | "manual";

/** 챌린지 기간. 연 250거래일 기준 250 / 750 / 1250 / 2500일. */
export type ChallengeYears = 1 | 3 | 5 | 10;

/** 등급은 티어명으로 표시한다. */
export type Tier = "챌린저" | "마스터" | "다이아몬드" | "플래티넘" | "골드" | "실버" | "브론즈";

export type LeaderboardPeriod = "today" | "week" | "month" | "all";

export type Tone = "good" | "ok" | "miss";
export type DecisionAction = "SELL" | "PASS" | "AUTO_SELL" | "AUTO_PASS";
export type UserAction = "BUY" | "SELL" | "PASS";

export interface RoundIdentity {
  symbol: string;
  name: string;
  market: Market;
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
  /** 이번 라운드에 걸었던 마틴게일 배팅금(원). 구버전 서버 응답에는 없을 수 있다. */
  bet_krw?: number;
  holding_bars: number;
  best_price: number;
  worst_price: number;
  best_return_pct: number;
  worst_return_pct: number;
  future_days: number;
  /** 라운드 시작부터 매수·매도·패스 확정까지 실제로 플레이한 거래일 수. */
  game_days: number;
  verdict: string;
  tone: Tone;
  auto_closed: boolean;
  /** 최근 시점이라 플레이 없이 바로 자동 매도된 라운드. */
  instant?: boolean;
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
  /** 이번 라운드의 마틴게일 배팅금(원). 구버전 서버 응답에는 없을 수 있다. */
  bet_krw?: number;
  fx_rate: number;
  replay_bars: number;
  total_bars: number;
  slippage_pct: number;
  /** 일봉 라운드의 결정 시점 52주 최저·최고가. 구버전 서버에서는 없을 수 있다. */
  week52_low?: number | null;
  week52_high?: number | null;
  /** 최근 시점이 뽑히면 생성 즉시 자동 매도된 해답이 함께 온다. */
  result: DecisionResult | null;
  /** 유효한 게임 토큰을 보냈으면 갱신된 세션이 함께 온다. */
  game?: GameSession | null;
}

export interface BenchmarkInfo {
  symbol: string;
  name: string;
  years: number;
  return_pct: number;
  start_date: string;
  end_date: string;
}

export interface BenchmarksResponse {
  items: BenchmarkInfo[];
}

export interface GameSession {
  game_id: string;
  challenge_years: ChallengeYears;
  mode: TimingMode;
  initial_capital_krw: number;
  capital_krw: number;
  target_days: number;
  cumulative_days: number;
  rounds_played: number;
  trades_count: number;
  win_trades_count: number;
  /** 다음 라운드에 걸 배팅금(원). 10,000원부터 시작해 패배하면 2배, 승리하면 리셋한다. */
  bet_krw?: number;
  /** 연속 패배 횟수. 다음 라운드 배팅금을 결정한다. */
  bet_streak?: number;
  game_token: string;
}

export interface ViewResponse {
  status: "playing" | "long" | "revealed";
  new_bars: Bar[];
  current_price: number;
  current_time: string;
  elapsed_bars: number;
  remaining_bars: number;
  /** 이번 라운드의 마틴게일 배팅금(원). 구버전 서버 응답에는 없을 수 있다. */
  bet_krw?: number;
  entry_price: number | null;
  /** 플레이 중 가린 시간 기준 진입 봉(보유 중 라이브 마커용). 구 서버에서는 없을 수 있다. */
  entry_time?: number | null;
  /** 자동 진행 시계가 정지했는지. 일시정지 중에는 매매가 막힌다. */
  paused: boolean;
  /** 봉 진행에 따라 롤링되는 52주 최저·최고가(일봉만 해당). */
  week52_low?: number | null;
  week52_high?: number | null;
  game?: GameSession | null;
  result: DecisionResult | null;
  /** AI 플레이어(ai-step)가 방금 내린 판단. 일반 폴링 응답에서는 없을 수 있다. */
  ai_action?: string | null;
  /** 판단에 쓴 모델 ID (예: "ratio5_lgbm"). 구 서버 응답에는 없을 수 있다. */
  ai_model?: string | null;
  ai_prob_profit_20d?: number | null;
  ai_expected_ret_20d_net?: number | null;
  /** ratio5_lgbm의 5일 기대수익률(%). 다른 모델이 판단했거나 구 서버면 없을 수 있다. */
  ai_expected_ret_5d_pct?: number | null;
  /** LLM 감사 게이트(TIMING_LLM_GATE)가 낸 IR 판정. 게이트 OFF면 없을 수 있다. */
  ai_llm_verdict?: string | null;
  ai_llm_trace?: string[] | null;
}

export interface LivePaperTrade {
  date: string;
  symbol: string;
  action: "BUY" | "SELL";
  price_usd: number;
  units: number;
  prob: number;
  exp_ret: number;
  pnl_pct?: number;
}

export interface LivePaperStatus {
  running: boolean;
  progress: string;
  cash_krw: number;
  equity_krw: number;
  total_return_pct: number;
  position: {
    symbol: string;
    entry_price_usd: number;
    units: number;
    entry_date: string;
    entry_prob: number;
    runs_held: number;
  } | null;
  trades_count: number;
  recent_trades: LivePaperTrade[];
  last_run_at: string | null;
  model_available: boolean;
}

/** 라운드 확정 1건. 처분 효과·자산 곡선·공유 카드가 모두 이 기록에서 계산된다. */
export interface RoundSummary {
  gameId: string;
  roundId: string;
  action: DecisionAction;
  pnlPct: number;
  pnlKrw: number;
  /** 매수 후 매도까지의 봉 수. 처분 효과의 보유 기간으로 쓴다. */
  holdingBars: number;
  gameDays: number;
  capitalAfter: number;
  cumulativeDaysAfter: number;
}

export interface TimingRecord {
  game_id: string;
  nickname: string;
  challenge_years: ChallengeYears;
  target_days: number;
  cumulative_days: number;
  speed_mode: TimingMode;
  initial_capital_krw: number;
  final_capital_krw: number;
  total_return_pct: number;
  benchmark_return_pct: number;
  alpha_pct: number;
  cagr_pct: number;
  excess_cagr_pct: number;
  is_win: boolean;
  tier: Tier;
  rounds_played: number;
  trades_count: number;
  win_trades_count: number;
  created_at: string;
  /** Level A: 아래 필드는 업그레이드 배포 이후 완주한 판부터 채워진다. */
  mdd_pct?: number;
  min_capital_krw?: number | null;
  peak_capital_krw?: number | null;
  sum_win_pct?: number;
  sum_loss_pct?: number;
  max_win_pct?: number | null;
  max_loss_pct?: number | null;
  sum_win_hold_days?: number;
  sum_loss_hold_days?: number;
  archetype?: string | null;
  pass_count?: number;
  pass_good_count?: number;
  pass_miss_count?: number;
  auto_close_count?: number;
  max_win_streak?: number;
  max_loss_streak?: number;
  sum_wait_days?: number;
  pause_count?: number;
  play_duration_sec?: number | null;
  client_id?: string | null;
}

export interface MyRank {
  rank: number;
  total: number;
  /** 상위 N% */
  percentile: number;
}

export interface LeaderboardEntry {
  rank: number;
  game_id: string;
  nickname: string;
  tier: Tier;
  is_win: boolean;
  total_return_pct: number;
  challenge_years: ChallengeYears;
  speed_mode: TimingMode;
  trades_count: number;
  cumulative_days: number;
  target_days: number;
  created_at: string;
  is_mine: boolean;
}

export interface LeaderboardStats {
  count: number;
  avg_return_pct: number;
  win_rate_pct: number;
}

export interface LeaderboardResponse {
  years: ChallengeYears;
  period: LeaderboardPeriod;
  entries: LeaderboardEntry[];
  stats: LeaderboardStats;
  me: MyRank | null;
}

export interface RecordResponse {
  record: TimingRecord;
  my_rank: MyRank | null;
  /** 누적 티어에 반영된 이번 판 결과. 디폴트 닉네임이면 null. */
  tier_update?: TierUpdate | null;
  /** 디폴트 닉네임이라 반영을 보류한 이번 판 미리보기. */
  pending_tier_preview?: TierPreview | null;
  /** 닉네임 최초 등록 시 1회만 내려주는 복구 코드. */
  recovery_code?: string | null;
}

// ── 누적 티어 / LP ────────────────────────────────────────────────
export type MatchGrade = "압승" | "대승" | "우수" | "승리" | "석패" | "패배" | "완패";

export interface TierUpdate {
  grade: MatchGrade;
  tier_before: Tier;
  tier_after: Tier;
  rating_before: number;
  rating_after: number;
  lp_delta: number;
  lp_chips: string[];
  lp_in_tier: number;
  lp_to_next: number | null;
  tier_floor: number;
  total_players: number;
  win_streak: number;
  max_win_streak: number;
  promoted: boolean;
  demoted: boolean;
  at_risk: boolean;
  peak_tier: Tier;
  games_played: number;
  wins: number;
  tier_rank: number | null;
}

export interface TierPreview {
  message: string;
  tier_before: Tier;
  rating_before: number;
  lp_delta: number;
  tier_after: Tier;
  grade: MatchGrade;
}

export interface RankProfile {
  registered: boolean;
  nickname: string | null;
  tier: Tier;
  rating: number;
  lp_in_tier: number;
  lp_to_next: number | null;
  tier_floor: number;
  peak_tier: Tier;
  win_streak: number;
  max_win_streak: number;
  games_played: number;
  wins: number;
  at_risk: boolean;
  tier_rank: number | null;
  total_players: number;
  recovery_code: string | null;
}

export interface MyProfileResponse {
  profile: RankProfile;
}

export interface NicknameCheckResponse {
  available: boolean;
  reason: string | null;
  is_default: boolean;
}

export interface NicknameRecoveryResponse {
  ok: boolean;
  message: string;
  profile: RankProfile | null;
}

export interface TierLeaderboardEntry {
  rank: number;
  nickname: string;
  tier: Tier;
  rating: number;
  lp_in_tier: number;
  win_streak: number;
  games_played: number;
  wins: number;
  peak_tier: Tier;
  is_mine: boolean;
}

export interface TierLeaderboardResponse {
  entries: TierLeaderboardEntry[];
  total: number;
}

/** 개발자 피드백 유형. */
export type FeedbackType = "bug" | "idea" | "other";

export interface FeedbackRequest {
  type: FeedbackType;
  message: string;
  /** 답장을 받을 이메일 (선택). */
  email?: string;
  nickname?: string;
  /** 진행 중 화면·모드 정도의 진단 정보. 종목·날짜는 담지 않는다. */
  context?: Record<string, string | number | boolean | null>;
  /** 봇 filtering용 honeypot. 화면에 노출하지 않는다. */
  website?: string;
}

export interface FeedbackResponse {
  ok: boolean;
  /** 메일이 실제로 발송됐는지. 키 미설정 환경에서는 false일 수 있다. */
  delivered: boolean;
  message: string;
}

// ── 닉네임별 공개 통계 ────────────────────────────────────────────
export interface PlayerSummary {
  records: number;
  wins: number;
  win_rate_pct: number;
  best_tier: Tier | null;
  recent_tier: Tier | null;
  best_return_pct: number;
  avg_excess_cagr_pct: number;
  /** 전체 기록의 연환산 초과수익률 기준 상위 N% (작을수록 잘한다) */
  percentile: number | null;
  total_trades: number;
  payoff_ratio: number | null;
  archetype: string | null;
  mdd_pct: number | null;
  pass_dodge_rate_pct: number | null;
  level_a_count: number;
}

export interface PlayerTrendPoint {
  created_at: string;
  years: ChallengeYears;
  total_return_pct: number;
  excess_cagr_pct: number;
  rolling_avg_pct: number;
}

export interface PlayerModeStat {
  mode: TimingMode;
  records: number;
  wins: number;
  win_rate_pct: number;
  avg_excess_cagr_pct: number;
}

export interface PlayerYearStat {
  years: ChallengeYears;
  records: number;
  wins: number;
  win_rate_pct: number;
  avg_return_pct: number;
  tiers: Record<string, number>;
}

export interface PlayerRecordPoint {
  game_id: string;
  created_at: string;
  years: ChallengeYears;
  total_return_pct: number;
  excess_cagr_pct: number;
  trades_count: number;
  rounds_played: number;
  participation_pct: number;
  tier: Tier;
  is_win: boolean;
}

export interface PlayerGroupStat {
  label: string;
  rounds: number;
  wins: number;
  win_rate_pct: number;
  avg_pnl_pct: number;
}

export interface PlayerLevelB {
  rounds: number;
  avg_mfe_pct: number | null;
  avg_mae_pct: number | null;
  capture_ratio_pct: number | null;
  markets: PlayerGroupStat[];
  contexts: PlayerGroupStat[];
}

export interface PlayerStatsResponse {
  nickname: string;
  summary: PlayerSummary;
  trend: PlayerTrendPoint[];
  modes: PlayerModeStat[];
  years: PlayerYearStat[];
  scatter: PlayerRecordPoint[];
  recent: PlayerRecordPoint[];
  level_b: PlayerLevelB;
  rank_profile?: RankProfile | null;
  note: string | null;
}
