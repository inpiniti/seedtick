/** 게이트웨이 계약을 프런트엔드에서 그대로 옮긴 로컬 타입. */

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

export interface RelayMetaEvent {
  type: 'meta';
  query: string;
  symbol: string;
  market: Market;
  policy: ModelPolicy;
  total: number;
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

/** GET /v1/stock-stage/specialists 응답. */
export interface SpecialistInfo {
  order: number;
  id: string;
  species: string;
  role: string;
  book: string;
  tools: string[];
}

export interface SpecialistsResponse {
  specialists: SpecialistInfo[];
}
