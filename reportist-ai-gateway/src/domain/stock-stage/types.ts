// types.ts - 12동물 주식 릴레이 이벤트·도메인 타입

export type ModelPolicy = 'fast' | 'deep' | 'auto';
export type Market = 'KR' | 'US' | 'AUTO';
export type TraderProfile = 'beginner' | 'active' | 'office';
export type Verdict = '우호' | '중립' | '경계';
export type Anchor = 'center' | 'left' | 'right' | 'front' | 'back' | 'spread' | 'gather';

export interface RelayRequest {
  // 빈 문자열 또는 'AUTO'는 자동 발굴(오늘의 주도주) 요청을 의미한다.
  query: string;
  market?: Market;
  policy?: ModelPolicy;
  profile?: TraderProfile;
}

export interface MoversCandidate {
  symbol: string;
  name: string;
  change_rate: number | null;
  turnover: number | null;
  has_news: boolean;
  score: number;
  reason: string;
}

export interface MoversTopPick {
  symbol: string;
  name: string;
  market: string;
  change_rate: number | null;
  reason: string;
}

export interface MoversResponse {
  market: 'KR' | 'US';
  candidates: MoversCandidate[];
  topPick: MoversTopPick | null;
  available: boolean;
  summary: string;
}

export interface Specialist {
  order: number;
  id: string;
  species: string;
  role: string;
  book: string;
  tools: string[];
  systemPrompt: string;
}

export interface RelayStepEvent {
  type: 'step';
  order: number;
  animal: string;
  species: string;
  role: string;
  book: string;
  tool: string;
  line: string;
  anchor: Anchor;
  addressee: string;
  handoffNote: string;
  verdict: Verdict;
  model: string;
  elapsedMs: number;
}

export interface RelayMetaEvent {
  type: 'meta';
  query: string;
  symbol: string;
  market: string;
  policy: ModelPolicy;
  total: number;
  autoPicked?: boolean;
  pickReason?: string;
}

export interface RelayDoneEvent {
  type: 'done';
  summary: string;
  steps: number;
}

export interface RelayErrorEvent {
  type: 'error';
  message: string;
}

export type RelayEvent = RelayMetaEvent | RelayStepEvent | RelayDoneEvent | RelayErrorEvent;

export interface LlmCall {
  model: string;
  messages: Array<{ role: string; content: string }>;
  signal?: AbortSignal;
  reasoningEffort: 'none' | 'low';
  /** 게이트웨이 자동 선택으로 실제 응답한 모델을 스텝 이벤트에 남기기 위한 콜백. */
  onModel?: (model: string) => void;
}

export type LlmClient = (call: LlmCall) => Promise<string>;
