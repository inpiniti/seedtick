export type ConnectionKind = 'http' | 'llm' | 'data' | 'job';

export interface Connection {
  from: string;
  to: string;
  label: string;
  kind: ConnectionKind;
}

export const CONNECTION_KIND_META: Record<ConnectionKind, { label: string; color: string }> = {
  http: { label: 'HTTP 프록시', color: '#38bdf8' },
  llm: { label: 'LLM · 모델 생성', color: '#a78bfa' },
  data: { label: '데이터 읽기/쓰기', color: '#34d399' },
  job: { label: 'Job · 배치 호출', color: '#fbbf24' },
};

export const CONNECTIONS: Connection[] = [
  // 클라이언트 → 게이트웨이
  { from: 'reportist-chat', to: 'reportist-ai-gateway', label: '/v1/* rewrite', kind: 'http' },
  { from: 'reportist-game', to: 'reportist-ai-gateway', label: '/v1/* rewrite', kind: 'http' },
  { from: 'reportist-ai-stock', to: 'reportist-ai-gateway', label: '/v1/swing/*', kind: 'http' },
  { from: 'agent-board', to: 'reportist-ai-gateway', label: '/v1/chat/completions', kind: 'http' },
  { from: 'reportist-video', to: 'api-gateway', label: '/jobs/* rewrite', kind: 'job' },
  { from: 'hype-archive', to: 'api-gateway', label: '/hype/* 조회', kind: 'http' },

  // 클라이언트 → 배치·분석
  { from: 'reportist-admin', to: 'reportist-analyzer', label: '분석 API 호출', kind: 'job' },
  { from: 'timing-drill', to: 'reportist-analyzer', label: 'coin-bridge 분석', kind: 'http' },

  // 게이트웨이 → AI 런타임 / 외부
  { from: 'api-gateway', to: 'reportist-ai-gateway', label: 'LLM 잡 위임', kind: 'llm' },
  { from: 'reportist-ai-gateway', to: 'hf-video', label: 'LTX-2.3 영상 생성', kind: 'llm' },
  { from: 'reportist-ai-gateway', to: 'hf-music', label: 'ACE-Music 생성', kind: 'llm' },
  { from: 'reportist-ai-gateway', to: 'llm-providers', label: '키 로테이션 · 폴백', kind: 'llm' },
  { from: 'reportist-analyzer', to: 'reportist-ai-gateway', label: '13인 거장 요약', kind: 'llm' },

  // 데이터 계층
  { from: 'reportist-admin', to: 'supabase', label: '리포트 · 구독 데이터', kind: 'data' },
  { from: 'reportist-analyzer', to: 'supabase', label: 'guru_reports 저장', kind: 'data' },
  { from: 'agent-board', to: 'supabase', label: '게시글 · 에이전트 상태', kind: 'data' },
  { from: 'reportist-video', to: 'supabase', label: '프로젝트 · 사용 기록', kind: 'data' },
  { from: 'api-gateway', to: 'supabase', label: '잡 데이터 CRUD', kind: 'data' },
  { from: 'toss-broker', to: 'supabase', label: 'swing_plans 읽기', kind: 'data' },
  { from: 'toss-broker', to: 'reportist-ai-gateway', label: '판단 · 리포트 조회', kind: 'llm' },
];

export function connectionsFor(serviceId: string): Connection[] {
  return CONNECTIONS.filter((c) => c.from === serviceId || c.to === serviceId);
}
