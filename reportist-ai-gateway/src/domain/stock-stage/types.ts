// types.ts - 12동물 주식 릴레이 이벤트·도메인 타입

export type ModelPolicy = 'fast' | 'deep' | 'auto';
export type Market = 'KR' | 'US' | 'AUTO';
export type TraderProfile = 'beginner' | 'active' | 'office';
export type Verdict = '우호' | '중립' | '경계';
export type Anchor = 'center' | 'left' | 'right' | 'front' | 'back' | 'spread' | 'gather';

export interface RelayRequest {
  query: string;
  market?: Market;
  policy?: ModelPolicy;
  profile?: TraderProfile;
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
}

export type LlmClient = (call: LlmCall) => Promise<string>;
