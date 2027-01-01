import type { IconName } from '../icons';

export type Category = 'reportist' | 'ai' | 'tools' | 'media' | 'local';
export type Runtime = 'vercel' | 'huggingface' | 'railway' | 'local' | 'external';
export type Tier = 0 | 1 | 2 | 3;

export interface Service {
  id: string;
  name: string;
  role: string;
  description: string;
  category: Category;
  kind: 'service' | 'infra';
  runtime: Runtime;
  icon: IconName;
  /** 타일·노드 강조 색 (hex) */
  accent: string;
  url?: string;
  localDev?: string;
  repoPath?: string;
  stack: string[];
  tags: string[];
  /** 아키텍처 맵에 노출할지 여부 */
  diagram: boolean;
  tier?: Tier;
  /** 현재 서비스가 중지된 상태인지 여부 */
  stopped?: boolean;
  note?: string;
}

export const CATEGORY_META: Record<Category, { label: string; description: string }> = {
  reportist: { label: 'Reportist 리서치', description: '미국·한국 주식 리서치와 AI 게임' },
  ai: { label: 'AI · API', description: 'LLM 게이트웨이와 AI 런타임' },
  tools: { label: '도구 · 에이전트', description: '학습·훈련·협업 도구' },
  media: { label: '미디어', description: '영상·음악·스토리 창작' },
  local: { label: '로컬 · 데스크탑', description: '내 PC에서만 도는 도구' },
};

export const CATEGORY_ORDER: Category[] = ['ai', 'tools', 'media', 'local', 'reportist'];

export const RUNTIME_META: Record<Runtime, { label: string; short: string }> = {
  vercel: { label: 'Vercel 배포', short: 'Vercel' },
  huggingface: { label: 'Hugging Face Spaces', short: 'HF Space' },
  railway: { label: 'Railway 배포', short: 'Railway' },
  local: { label: '로컬 실행', short: '로컬' },
  external: { label: '외부 인프라', short: '외부' },
};

export const TIER_META: Record<Tier, { label: string; hint: string }> = {
  0: { label: '사용자 접점', hint: '브라우저·데스크탑 앱' },
  1: { label: '게이트웨이', hint: '요청을 모아 라우팅하는 허브' },
  2: { label: 'AI 런타임', hint: '모델·배치·생성 스페이스' },
  3: { label: '데이터 · 외부', hint: '공유 데이터와 외부 제공사' },
};

export const SERVICES: Service[] = [
  // ── AI · API ───────────────────────────────────────────────────────
  {
    id: 'reportist-ai-gateway',
    name: 'AI Gateway',
    role: 'LLM 키 로테이션 · 폴백 라우터',
    description:
      'OpenAI 규격 `/v1/*` 요청을 여러 제공사 키로 로테이션하고, 실패하면 다음 모델로 즉시 폴백하는 AI 게이트웨이예요. 게이트웨이 콘솔 UI도 함께 제공해요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'route',
    accent: '#38bdf8',
    url: 'https://younginpiniti-ai-gateway.hf.space/gateway',
    localDev: 'bun run dev',
    repoPath: 'reportist-ai-gateway',
    stack: ['Bun', 'Elysia', 'HF Spaces (Docker)', 'Supabase'],
    tags: ['LLM', '키 로테이션', '폴백', 'Auth 로그인으로 인증'],
    diagram: true,
    tier: 1,
    note: 'Vercel에도 별도 배포본이 있고, 현재 기본 배포본은 Hugging Face Spaces예요.',
  },
  {
    id: 'api-gateway',
    name: 'API Gateway',
    role: 'Job 실행 · 분석 API · Supabase CRUD 허브',
    description:
      'YouTube 수집·LLM 잡·비디오 잡·Supabase CRUD를 하나의 `/jobs/:id/execute` 인터페이스로 묶어 실행하는 잡 서버예요. 내장 분석 엔진(스크리너·13인 거장 리포트 배치·타이밍 드릴)이 `/api/*`로 함께 응답하고, React Flow 기반 웹 콘솔도 제공해요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'server',
    accent: '#c084fc',
    url: 'https://younginpiniti-api-gateway.hf.space',
    localDev: 'bun run dev (+ bun run dev:engine)',
    repoPath: 'api-gateway',
    stack: ['Bun', 'Elysia', 'Python FastAPI (engine)', 'React Flow', 'HF Spaces (Docker)'],
    tags: ['잡 서버', '자동화', '스크리너', '리포트', '타이밍 드릴', 'Auth 로그인으로 인증'],
    diagram: true,
    tier: 1,
  },
  // ── 도구 · 에이전트 ────────────────────────────────────────────────
  {
    id: 'agent-board',
    name: 'Agent Board',
    role: 'PM · 서브에이전트 협업 게시판',
    description:
      '사람이 요청을 올리면 자율 PM(`pm-chief`)이 계획·분해·서브에이전트 생성·실행·검증까지 총괄하는 협업 게시판이에요. 웹 UI는 Vercel, 데몬과 Board MCP는 로컬에서 돌아요.',
    category: 'tools',
    kind: 'service',
    runtime: 'vercel',
    icon: 'bot',
    accent: '#2dd4bf',
    url: 'https://web-alpha-silk-vpgst9ht7z.vercel.app/',
    localDev: 'bun run dev (web)',
    repoPath: 'agent-board',
    stack: ['Vite', 'React 19', 'Bun/Elysia', 'Supabase', 'Board MCP'],
    tags: ['에이전트', '오케스트레이션', 'MCP', 'Auth 로그인으로 인증'],
    diagram: true,
    tier: 0,
  },
  {
    id: 'timing-drill',
    name: 'Timing Drill',
    role: '블라인드 차트 타이밍 훈련',
    description:
      '과거 차트를 한 봉씩 넘기며 매수·매도 타이밍을 훈련하고, 완료 거래 분포로 피드백을 주는 트레이딩 훈련 게임이에요.',
    category: 'tools',
    kind: 'service',
    runtime: 'vercel',
    icon: 'crosshair',
    accent: '#facc15',
    url: 'https://timing-drill.vercel.app',
    localDev: 'npm run dev',
    repoPath: 'timing-drill',
    stack: ['Vite', 'React 19', 'lightweight-charts'],
    tags: ['트레이딩 훈련', '차트'],
    diagram: true,
    tier: 0,
  },
  {
    id: 'hype-archive',
    name: '하이프 아카이브',
    role: '유튜브 하이프 리더보드 스냅샷',
    description:
      '유튜브 인기 영상 순위를 매일 스냅샷으로 저장하고 날짜별 추이·AI 요약·키워드를 보여주는 아카이브예요. 수집과 조회는 api-gateway를 거쳐요.',
    category: 'tools',
    kind: 'service',
    runtime: 'vercel',
    icon: 'flame',
    accent: '#f87171',
    url: 'https://hype-archive.vercel.app',
    localDev: 'npm run dev (5188)',
    repoPath: 'hype-archive',
    stack: ['Vite', 'React 19', 'api-gateway', 'Supabase'],
    tags: ['유튜브', '트렌드'],
    diagram: true,
    tier: 0,
  },
  {
    id: 'knowledge-drill',
    name: 'Knowledge Drill',
    role: 'CS 지식 드릴 · FSRS 복습',
    description:
      'CS·개발 지식 카드 94개와 도메인 백과사전을 FSRS 간격 반복으로 학습하는 로컬 퍼스트 학습 도구예요.',
    category: 'tools',
    kind: 'service',
    runtime: 'railway',
    icon: 'graduation',
    accent: '#818cf8',
    url: 'https://seedtick-production.up.railway.app/',
    repoPath: 'knowledge-drill',
    stack: ['Vite', 'React 19', 'Bun API', 'FSRS'],
    tags: ['학습', 'FSRS'],
    diagram: false,
  },
  {
    id: 'seedtick-auth',
    name: 'Seedtick Auth',
    role: '한 번 로그인으로 모든 Seedtick 서비스를 인증하는 중앙 OAuth 인증 서비스',
    description:
      '구글·카카오 로그인처럼 Seedtick 전 서비스의 중앙 로그인(IdP)을 담당해요. 한 번 로그인하면 팝업 또는 OAuth 2.0 리다이렉트로 v1 토큰을 발급해 모든 서비스에 별도 계정 없이 바로 로그인할 수 있어요.',
    category: 'tools',
    kind: 'service',
    runtime: 'vercel',
    icon: 'shield',
    accent: '#3182f6',
    url: 'https://auth-lilac-sigma.vercel.app',
    repoPath: 'seedtick-auth',
    stack: ['Bun', 'Elysia', 'Vercel', 'HMAC-SHA256', 'OAuth 2.0'],
    tags: ['Auth', '로그인', '토큰', 'SSO'],
    diagram: false,
  },
  {
    id: 'reportist-vault',
    name: 'Account Vault',
    role: '계정 · 비밀값 금고',
    description:
      '외부 서비스 계정·프로젝트 정보와 로그인 ID·비밀값을 AES-256-GCM으로 암호화해 보관하는 1인용 금고예요. Auth 로그인으로 인증할 수 있어요.',
    category: 'tools',
    kind: 'service',
    runtime: 'vercel',
    icon: 'key',
    accent: '#94a3b8',
    url: 'https://reportist-vault-sigma.vercel.app/vault',
    repoPath: 'reportist-vault',
    stack: ['Bun', 'Elysia', 'AES-256-GCM', 'Supabase'],
    tags: ['보안', '금고', 'Auth 로그인으로 인증'],
    diagram: false,
  },
  {
    id: 'partners',
    name: 'Partners Insights',
    role: '네이버 키워드 × 쿠팡 파트너스',
    description:
      '네이버 쇼핑인사이트 키워드 폴더 트리와 쿠팡 파트너스 상품을 엮어 보여주는 커머스 키워드 인사이트 대시보드예요. Vercel 서버리스 API로 네이버·쿠팡 데이터를 조회해요.',
    category: 'tools',
    kind: 'service',
    runtime: 'vercel',
    icon: 'handshake',
    accent: '#a3e635',
    url: 'https://seedtick.vercel.app/',
    localDev: 'bun run dev:web',
    repoPath: 'partners',
    stack: ['Vite', 'React 19', 'Bun API', 'Vercel'],
    tags: ['커머스', '키워드', 'Auth 로그인으로 인증'],
    diagram: false,
  },

  // ── 미디어 ────────────────────────────────────────────────────────
  {
    id: 'reportist-video',
    name: 'PenguinCut',
    role: '브라우저 영상 하이라이트 편집',
    description:
      '긴 영상을 브라우저 안에서 1분 하이라이트로 잘라내는 AI 영상 편집기예요. 자막·비율 변환·내보내기는 로컬 캔버스로 처리하고, AI 잡은 api-gateway에 요청해요.',
    category: 'media',
    kind: 'service',
    runtime: 'vercel',
    icon: 'scissors',
    accent: '#f97316',
    url: 'https://penguincut.com',
    localDev: 'npm run dev',
    repoPath: 'reportist-video',
    stack: ['Vite', 'React 19', 'Canvas/MediaRecorder', 'api-gateway'],
    tags: ['영상', 'AI 편집'],
    diagram: true,
    tier: 0,
  },
  {
    id: 'kids-music-studio',
    name: 'Kids Music Studio',
    role: '만 2세 키즈 음악 · 영상 스튜디오',
    description:
      '동요와 이미지 슬라이드쇼 영상을 만드는 Tauri 데스크탑 앱이에요. Rust(axum) 백엔드와 FFmpeg를 번들해 로컬에서 동작해요.',
    category: 'media',
    kind: 'service',
    runtime: 'local',
    icon: 'baby',
    accent: '#f9a8d4',
    localDev: 'cargo run -p kids-music-backend',
    repoPath: 'kids-music-studio',
    stack: ['Tauri 2', 'Rust', 'React 19', 'FFmpeg'],
    tags: ['데스크탑', '음악'],
    diagram: false,
  },

  // ── Reportist 리서치 ────────────────────────────────────────────────
  {
    id: 'reportist-admin',
    name: 'Reportist Research',
    role: '13인 거장 리포트 · 스크리너',
    description:
      '매일 12시 KST 배치로 만들어지는 13인 투자 거장 합의 리포트를 읽고, 미국·한국 가치주 스크리너와 종목 페이지를 살펴보는 본진 서비스예요. 구독·결제와 관리자 화면도 함께 담당해요.',
    category: 'reportist',
    kind: 'service',
    runtime: 'vercel',
    icon: 'newspaper',
    accent: '#60a5fa',
    url: 'https://www.reportist.kr',
    localDev: 'npm run dev',
    repoPath: 'reportist-admin',
    stack: ['Next.js 16', 'React 19', 'Supabase', 'Vercel'],
    tags: ['리포트', '스크리너', '구독', 'Auth 로그인으로 인증'],
    diagram: true,
    tier: 0,
    stopped: true,
    note: '현재 서비스가 중지되어 공개 링크를 제공하지 않아요.',
  },
  {
    id: 'reportist-chat',
    name: 'Reportist Chat',
    role: '종목 맞춤 AI 채팅',
    description:
      '종목·시장 질문에 AI가 차트와 데이터를 근거로 답해주는 채팅 서비스예요. AI Gateway의 `/v1/*` 경로를 그대로 프록시해서 키를 브라우저에 노출하지 않아요.',
    category: 'reportist',
    kind: 'service',
    runtime: 'vercel',
    icon: 'chat',
    accent: '#22d3ee',
    url: 'https://chat.reportist.kr',
    localDev: 'bun run dev',
    repoPath: 'reportist-chat',
    stack: ['Vite', 'React 19', 'AI Gateway rewrite'],
    tags: ['AI 채팅', 'Auth 로그인으로 인증'],
    diagram: true,
    tier: 0,
    stopped: true,
    note: '현재 서비스가 중지되어 공개 링크를 제공하지 않아요.',
  },
  {
    id: 'reportist-game',
    name: 'Reportist Game',
    role: 'AI 공룡 점프 게임',
    description:
      '크롬 공룡 점프 게임을 직접 플레이하거나 AI 의사결정 모델에게 자율주행을 맡겨 인간 vs AI 대결을 즐기는 가벼운 게임이에요.',
    category: 'reportist',
    kind: 'service',
    runtime: 'vercel',
    icon: 'game',
    accent: '#a3e635',
    url: 'https://game.reportist.kr',
    localDev: 'bun run dev',
    repoPath: 'reportist-game',
    stack: ['Vite', 'React 19', 'Canvas'],
    tags: ['게임', 'AI 대결', 'Auth 로그인으로 인증'],
    diagram: true,
    tier: 0,
    stopped: true,
    note: '현재 서비스가 중지되어 공개 링크를 제공하지 않아요.',
  },
  // ── 인프라 (아키텍처 전용) ─────────────────────────────────────────
  {
    id: 'supabase',
    name: 'Supabase',
    role: 'Postgres · Auth · Realtime · Storage',
    description:
      '리포트·구독·게시판·매매 플랜 등 여러 서비스가 공유하는 데이터 계층이에요. 서비스별로 프로젝트를 나눠 쓰고 Realtime·Storage도 함께 사용해요.',
    category: 'ai',
    kind: 'infra',
    runtime: 'external',
    icon: 'database',
    accent: '#3ecf8e',
    url: 'https://supabase.com',
    stack: ['PostgreSQL', 'Auth', 'Realtime', 'Storage'],
    tags: ['데이터베이스'],
    diagram: true,
    tier: 3,
  },
  {
    id: 'llm-providers',
    name: 'LLM 제공사',
    role: 'OpenRouter · Gemini · OpenAI 등',
    description:
      'AI Gateway 뒤에 붙은 외부 LLM·모델 제공사 풀이에요. 키 로테이션과 모델 폴백으로 쿼터 소진과 장애에 대응해요.',
    category: 'ai',
    kind: 'infra',
    runtime: 'external',
    icon: 'cloud',
    accent: '#cbd5e1',
    stack: ['OpenRouter', 'Gemini', 'OpenAI', 'Anthropic'],
    tags: ['외부 API'],
    diagram: true,
    tier: 3,
  },
];

export const SERVICE_BY_ID: Record<string, Service> = Object.fromEntries(
  SERVICES.map((service) => [service.id, service]),
);
