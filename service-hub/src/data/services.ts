import type { IconName } from '../icons';

export type Category = 'reportist' | 'ai' | 'tools' | 'media' | 'local';
export type Runtime = 'vercel' | 'huggingface' | 'local' | 'external';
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
  note?: string;
}

export const CATEGORY_META: Record<Category, { label: string; description: string }> = {
  reportist: { label: 'Reportist 리서치', description: '미국·한국 주식 리서치와 AI 게임' },
  ai: { label: 'AI · API', description: 'LLM 게이트웨이와 AI 런타임' },
  tools: { label: '도구 · 에이전트', description: '학습·훈련·협업 도구' },
  media: { label: '미디어', description: '영상·음악·스토리 창작' },
  local: { label: '로컬 · 데스크탑', description: '내 PC에서만 도는 도구' },
};

export const CATEGORY_ORDER: Category[] = ['reportist', 'ai', 'tools', 'media', 'local'];

export const RUNTIME_META: Record<Runtime, { label: string; short: string }> = {
  vercel: { label: 'Vercel 배포', short: 'Vercel' },
  huggingface: { label: 'Hugging Face Spaces', short: 'HF Space' },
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
    tags: ['리포트', '스크리너', '구독'],
    diagram: true,
    tier: 0,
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
    tags: ['AI 채팅'],
    diagram: true,
    tier: 0,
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
    tags: ['게임', 'AI 대결'],
    diagram: true,
    tier: 0,
  },
  {
    id: 'reportist-ai-stock',
    name: 'AI Swing Research',
    role: '19마리 동물 위원회 스윙 분석',
    description:
      '24권 스윙 전략서를 학습한 19마리 동물 위원회가 시장 국면과 종목별 스윙 플랜을 제시하는 리서치 앱이에요. `/v1/swing/*` 요청은 AI Gateway로 전달돼요.',
    category: 'reportist',
    kind: 'service',
    runtime: 'vercel',
    icon: 'chart',
    accent: '#fb7185',
    url: 'https://ai-swing.vercel.app',
    localDev: 'npm run dev (5179)',
    repoPath: 'reportist-ai-stock',
    stack: ['Vite', 'React 19', '@seedtick/dialogue-engine'],
    tags: ['스윙', '포트폴리오'],
    diagram: true,
    tier: 0,
  },

  // ── AI · API ───────────────────────────────────────────────────────
  {
    id: 'reportist-ai-gateway',
    name: 'Seedtick AI Gateway',
    role: 'LLM · 영상 · 음악 통합 라우터',
    description:
      'OpenAI 규격 `/v1/*` 요청을 여러 제공사 키로 로테이션하고, 실패하면 다음 모델로 즉시 폴백하는 AI 게이트웨이예요. LTX-2.3 영상·ACE-Music 음악 생성과 콘솔 UI까지 제공해요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'route',
    accent: '#38bdf8',
    url: 'https://younginpiniti-ai-gateway.hf.space',
    localDev: 'bun run dev',
    repoPath: 'reportist-ai-gateway',
    stack: ['Bun', 'Elysia', 'HF Spaces (Docker)', 'Supabase'],
    tags: ['LLM', '영상 생성', '음악 생성'],
    diagram: true,
    tier: 1,
    note: 'Vercel에도 `seedtick-ai-gateway.vercel.app`으로 배포되어 있고, 현재 기본 배포본은 Hugging Face Spaces예요.',
  },
  {
    id: 'api-gateway',
    name: 'API Gateway',
    role: 'Job 실행 · Supabase CRUD 허브',
    description:
      'YouTube 수집·LLM 잡·비디오 잡·Supabase CRUD를 하나의 `/jobs/:id/execute` 인터페이스로 묶어 실행하는 잡 서버예요. React Flow 기반 웹 콘솔도 함께 제공해요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'server',
    accent: '#c084fc',
    url: 'https://younginpiniti-api-gateway.hf.space',
    localDev: 'bun run dev',
    repoPath: 'api-gateway',
    stack: ['Bun', 'Elysia', 'React Flow', 'HF Spaces (Docker)'],
    tags: ['잡 서버', '자동화'],
    diagram: true,
    tier: 1,
  },
  {
    id: 'reportist-analyzer',
    name: 'Reportist Analyzer',
    role: '스크리너 · 13인 거장 배치',
    description:
      '토스·DataRoma 스크리너로 종목을 추리고, 4단계 파이프라인으로 13인 거장 리포트를 생성해 Supabase에 저장하는 배치 서버예요. 타이밍 분석 API도 이 스페이스가 응답해요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'brain',
    accent: '#34d399',
    url: 'https://younginpiniti-coin-bridge.hf.space',
    repoPath: 'reportist-analyzer',
    stack: ['Python', 'FastAPI', 'APScheduler', 'HF Spaces (Docker)'],
    tags: ['스크리너', '배치', '리포트'],
    diagram: true,
    tier: 2,
  },
  {
    id: 'reportist-ai-model',
    name: 'AI Model Server',
    role: '모델 카탈로그 · 예측 API',
    description:
      '저장된 AI 모델 카탈로그를 보여주고 입력 데이터로 예측을 수행하는 별도 모델 서비스예요. 모델 학습은 analyzer와 persistent-lab이 맡아요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'flask',
    accent: '#06b6d4',
    url: 'https://younginpiniti-ai-model.hf.space',
    repoPath: 'reportist-ai-model',
    stack: ['Python', 'FastAPI', 'Gradio'],
    tags: ['ML', '예측'],
    diagram: true,
    tier: 2,
  },
  {
    id: 'hf-video',
    name: 'LTX-2.3 Space',
    role: 'ZeroGPU 영상 생성 모델',
    description:
      'AI Gateway의 영상 생성 제공사로 연결된 Hugging Face ZeroGPU 스페이스예요. 첫·끝 프레임 고정과 무한 반복 루프 옵션을 지원해요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'film',
    accent: '#f472b6',
    url: 'https://lightricks-ltx-2-3.hf.space',
    stack: ['ZeroGPU', 'LTX-2.3 Distilled'],
    tags: ['영상 생성'],
    diagram: true,
    tier: 2,
  },
  {
    id: 'hf-music',
    name: 'ACE-Music Space',
    role: 'ZeroGPU 음악 생성 모델',
    description:
      'AI Gateway의 `/v1/audio/music` 엔드포인트가 사용하는 음악 생성 스페이스예요. 키별 ZeroGPU 잔여 시간을 고려해 자동으로 선택해요.',
    category: 'ai',
    kind: 'service',
    runtime: 'huggingface',
    icon: 'music',
    accent: '#fbbf24',
    url: 'https://ace-music-ace-music-v1-flash.hf.space',
    stack: ['ZeroGPU', 'ACE-Music V1 Flash'],
    tags: ['음악 생성'],
    diagram: true,
    tier: 2,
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
    url: 'https://agent-board-web.vercel.app',
    localDev: 'bun run dev (web)',
    repoPath: 'agent-board',
    stack: ['Vite', 'React 19', 'Bun/Elysia', 'Supabase', 'Board MCP'],
    tags: ['에이전트', '오케스트레이션', 'MCP'],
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
    runtime: 'vercel',
    icon: 'graduation',
    accent: '#818cf8',
    url: 'https://knowledge-drill.vercel.app',
    repoPath: 'knowledge-drill',
    stack: ['Vite', 'React 19', 'Bun API', 'FSRS'],
    tags: ['학습', 'FSRS'],
    diagram: false,
  },
  {
    id: 'reportist-vault',
    name: 'Account Vault',
    role: '계정 · 비밀값 금고',
    description:
      '외부 서비스 계정·프로젝트 정보와 로그인 ID·비밀값을 AES-256-GCM으로 암호화해 보관하는 1인용 금고예요. Vercel 독립 프로젝트로 배포해요.',
    category: 'tools',
    kind: 'service',
    runtime: 'vercel',
    icon: 'key',
    accent: '#94a3b8',
    repoPath: 'reportist-vault',
    stack: ['Bun', 'Elysia', 'AES-256-GCM', 'Supabase'],
    tags: ['보안', '금고'],
    diagram: false,
    note: '공개 배포 주소는 아직 확인되지 않았어요. Vercel 프로젝트의 Domains에서 주소를 확인한 뒤 `src/data/services.ts`의 `url`을 채워주세요.',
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
    id: 'reportist-tales',
    name: 'Reportist Tales',
    role: '시각·청각 대본 인터랙티브 연극',
    description:
      '고전 이야기를 대본(SCENE/LINE/SOURCE)으로 옮겨 펭귄 캐릭터들이 무대 위에서 공연하는 인터랙티브 연극 앱이에요.',
    category: 'media',
    kind: 'service',
    runtime: 'local',
    icon: 'book',
    accent: '#e879f9',
    localDev: 'npm run dev (5178)',
    repoPath: 'reportist-tales',
    stack: ['Vite', 'React 19', 'dialogue-engine'],
    tags: ['스토리', '연극'],
    diagram: false,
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

  // ── 로컬 · 데스크탑 ────────────────────────────────────────────────
  {
    id: 'toss-broker',
    name: 'Toss Broker',
    role: '로컬 전용 스윙 주문 실행기',
    description:
      'AI Swing Research의 스윙 플랜을 읽어 R1~R10 리스크 헌법을 검증한 뒤 토스증권 주문을 실행하는 로컬 PC 전용 패키지예요. 퍼블릭 클라우드에는 배포하지 않아요.',
    category: 'local',
    kind: 'service',
    runtime: 'local',
    icon: 'shield',
    accent: '#fbbf24',
    localDev: 'bun run start (127.0.0.1:3100)',
    repoPath: 'toss-broker',
    stack: ['Bun', 'Elysia', 'Toss Securities API'],
    tags: ['로컬', '실거래', '보안'],
    diagram: true,
    tier: 0,
  },
  {
    id: 'partners',
    name: 'Partners Insights',
    role: '네이버 키워드 × 쿠팡 파트너스',
    description:
      '네이버 쇼핑인사이트 키워드 폴더 트리와 쿠팡 파트너스 상품을 엮어 보여주는 로컬 전용 도구예요.',
    category: 'local',
    kind: 'service',
    runtime: 'local',
    icon: 'handshake',
    accent: '#a3e635',
    localDev: 'bun run dev:web',
    repoPath: 'partners',
    stack: ['Vite', 'React 19', 'Bun API'],
    tags: ['로컬', '커머스'],
    diagram: false,
  },
  {
    id: 'persistent-lab',
    name: 'Persistent Lab',
    role: '지속 연구 루프 · 시퀀스 모델',
    description:
      'AI Gateway를 이용해 가설을 세우고 실험을 반복하는 지속 연구 루프와, 타이밍 시퀀스 모델을 분석·평가하는 파이썬 랩이에요. 배포하지 않는 분석 전용 도구예요.',
    category: 'local',
    kind: 'service',
    runtime: 'local',
    icon: 'microscope',
    accent: '#7dd3fc',
    repoPath: 'persistent-lab',
    stack: ['Python', 'pytest', 'Ruff'],
    tags: ['연구', '분석'],
    diagram: false,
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
