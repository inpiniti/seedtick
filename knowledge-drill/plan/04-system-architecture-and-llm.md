# 04. 시스템 아키텍처, SQLite 데이터 스키마 & 플러그형 LLM 설계

본 문서는 **"화면도 필요하고, LLM만 붙이면 바로 동작하는"** 로컬 퍼스트 시스템의 기술 스택, 플러그형 LLM 어댑터, SQLite 전체 데이터 스키마, 그리고 API 명세를 정의한다.

---

## 1. 기술 스택 선정 (`seedtick` 모노레포 일관성)

`seedtick` 모노레포에 이미 검증된 스택(`reportist-ai-gateway`, `toss-broker`, `timing-drill`)을 그대로 채택해 설치 마찰과 학습 비용을 0으로 만든다.

| 계층 | 기술 선택 | 선정 이유 |
| :--- | :--- | :--- |
| **런타임 & 백엔드 API** | **Bun + Elysia + TypeScript** | `reportist-ai-gateway`, `toss-broker`와 동일 스택. 네이티브 `bun:sqlite` 내장, 초고속 실행, SSE 스트리밍 기본 지원 |
| **데이터베이스** | **SQLite (`bun:sqlite`, WAL 모드 + FTS5)** | 별도 Postgres/Docker 설치 없이 단일 파일(`data/drill.sqlite`)로 백과 전문검색(FTS5)·FSRS 상태·오답 이력·질문 캐시 모두 해결. 추후 원하면 Supabase 동기화 어댑터만 추가 가능 |
| **프론트엔드 UI** | **Vite + React 19 + TypeScript** | `timing-drill`과 동일 스택. 빠른 HMR, 깔끔한 SPA, 오프라인/로컬 구동 최적화 |
| **FSRS 스케줄러** | **`ts-fsrs` (TypeScript 네이티브)** | 공식 FSRS v5 구현체, 순수 함수형으로 단위 테스트 100% 가능 |
| **마크다운/코드 렌더링** | `react-markdown` + `remark-gfm` + `shiki`(또는 `prism`) + `mermaid` | 백과사전 문서·코드 스니펫·다이어그램 깔끔 렌더링 |
| **검증/린트** | **Zod** (LLM JSON 출력 검증) + **Biome** (린트/포맷) + **`bun test`** | 모노레포 표준 준수 |

---

## 2. "LLM만 붙이면 바로 동작": 플러그형 `ILLMProvider` 아키텍처

사용자가 어떤 LLM을 쓰든(무료 게이트웨이, OpenAI, Claude, Gemini, OpenRouter, 로컬 Ollama) **코드 수정 없이 설정값(또는 웹 UI 설정 화면)만 입력하면 즉시 동작**하도록 얇고 견고한 어댑터 계층을 둔다.

### 2.1 통합 인터페이스 (`server/src/llm/types.ts`)

```typescript
export type LLMTaskTier = 'fast' | 'smart';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMResponse {
  content: string;
  model: string;
  usage?: { promptTokens: number; completionTokens: number; totalTokens: number };
  latencyMs: number;
}

export interface ILLMProvider {
  readonly name: string;
  ping(): Promise<{ ok: boolean; latencyMs: number; model: string; error?: string }>;
  complete(messages: ChatMessage[], options?: {
    tier?: LLMTaskTier;
    temperature?: number;
    maxTokens?: number;
  }): Promise<LLMResponse>;
  completeJSON<T>(messages: ChatMessage[], schema: ZodType<T>, options?: {
    tier?: LLMTaskTier;
    maxRetries?: number; // 스키마 불일치 시 자동 보정 재시도 (기본 2회)
  }): Promise<{ data: T; raw: LLMResponse }>;
  streamChat(messages: ChatMessage[], options?: {
    tier?: LLMTaskTier;
    temperature?: number;
  }): AsyncIterable<string>;
}
```

### 2.2 지원 프로바이더 매트릭스 (Zero-Code Switching)

사실상 대부분이 **OpenAI 호환 `/v1/chat/completions`** 규격을 따르므로, 공통 `OpenAICompatibleAdapter` 1개 + `AnthropicAdapter` 1개만으로 6개 환경을 전부 커버한다!

| `LLM_PROVIDER` 값 | 기본 Base URL | 특징 및 추천 용도 |
| :--- | :--- | :--- |
| **`seedtick-gateway`** (기본 권장!) | `http://localhost:3000/v1` (또는 배포된 `reportist-ai-gateway` URL) | **기존 모노레포의 `reportist-ai-gateway` 그대로 재사용!** `GATEWAY_SECRET`만 넣으면 OpenRouter 다중 키 로테이션으로 **비용 0원** 대량 수집·퀴즈 생성 가능 |
| `openai` | `https://api.openai.com/v1` | `fast`: `gpt-4.1-mini` / `smart`: `gpt-4.1` 또는 `o4-mini` |
| `anthropic` | `https://api.anthropic.com/v1` | `fast`: `claude-haiku` / `smart`: `claude-sonnet` (주관식 튜터 설명 품질 최상) |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` | Gemini OpenAI 호환 엔드포인트 그대로 사용! `fast`: `gemini-2.5-flash` / `smart`: `gemini-2.5-pro` |
| `openrouter` | `https://openrouter.ai/api/v1` | 키 1개로 모든 상용/무료 모델 자유 선택 |
| `ollama` / `custom` | `http://localhost:11434/v1` (또는 임의 URL) | 완전 로컬 오프라인 LLM (`qwen2.5:14b`, `llama3.3` 등) 또는 사내 프록시 연결 |

### 2.3 역할별 2-Tier 라우팅 & 비용·속도 최적화

| 작업 종류 | 사용 Tier | 캐싱 전략 | 비고 |
| :--- | :---: | :--- | :--- |
| 소스 필터링 (Stage 3 Gatekeeper) | `fast` | URL + `content_hash` 키로 영구 캐시 | 재실행 시 토큰 0 |
| Atom 추출 & 중복 병합 | `fast` (복잡 논문만 `smart`) | 청크 해시 기반 체크포인트 | 중단 후 재개 가능 |
| 5지선다/단답 문제 생성 | `fast` | Atom당 3~5개 문제 사전 생성 후 SQLite `questions` 테이블 캐시 | **드릴 시작 지연 < 50ms!** |
| 주관식 루브릭 채점 | `smart` | 동일 답안 해시 캐시 (디버깅용) | 정확도 최우선 |
| 이해할 때까지 튜터 대화 (SSE 스트리밍) | `smart` | 세션 대화 이력 DB 저장 | 스트리밍으로 즉각 체감 응답(<0.5s) |

> **보안 원칙**: API 키는 로컬 `.env.local`(gitignored) 또는 로컬 SQLite 설정(서버 사이드 전용)에만 보관하며, 프론트엔드 번들이나 브라우저 `localStorage`에는 절대 평문 노출하지 않는다.

---

## 3. SQLite 데이터 스키마 (`data/drill.sqlite`)

```sql
-- 1. 10대 소스 레포지토리 & 사용자 추가 소스
CREATE TABLE sources (
  id TEXT PRIMARY KEY,               -- 예: 'huihut/interview'
  tier TEXT NOT NULL,                -- 'A' | 'B' | 'C' | 'USER'
  repo_url TEXT NOT NULL,
  default_branch TEXT NOT NULL,
  last_commit_sha TEXT,
  last_synced_at TEXT,
  status TEXT NOT NULL DEFAULT 'idle', -- 'idle'|'syncing'|'done'|'error'
  stats_json TEXT                    -- { totalSections, atomsCreated, droppedNoise, coveragePct }
);

-- 2. 크롤링 큐 & 원문 스냅샷 (Idempotent & Resumable)
CREATE TABLE raw_documents (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  url_or_path TEXT NOT NULL UNIQUE,
  depth INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL,
  title TEXT,
  raw_markdown TEXT NOT NULL,
  gatekeeper_status TEXT NOT NULL,   -- 'pending'|'kept'|'dropped'
  gatekeeper_score INTEGER,          -- 0 ~ 5
  gatekeeper_reason TEXT,
  fetched_at TEXT NOT NULL
);

-- 3. 커버리지 감사용 원문 목차 (누락 0% 검증)
CREATE TABLE source_outlines (
  id TEXT PRIMARY KEY,
  raw_doc_id TEXT NOT NULL REFERENCES raw_documents(id),
  heading_path TEXT NOT NULL,        -- 'C/C++ > 虚函数 > 虚函数表'
  status TEXT NOT NULL DEFAULT 'unmapped', -- 'unmapped'|'mapped'|'dropped_noise'
  mapped_atom_ids_json TEXT,
  drop_reason TEXT
);

-- 4. Layer 2: 원자적 지식 카드 (SSOT)
CREATE TABLE knowledge_atoms (
  id TEXT PRIMARY KEY,               -- 예: 'js.event-loop-microtask-macrotask'
  title TEXT NOT NULL,
  english_term TEXT NOT NULL,
  domain TEXT NOT NULL,              -- '05-javascript-typescript'
  subdomain TEXT NOT NULL,
  difficulty INTEGER NOT NULL,       -- 1 ~ 5
  frequency INTEGER NOT NULL DEFAULT 1, -- 다중 소스 빈출도 1 ~ 5
  elevator_pitch TEXT NOT NULL,
  why_needed TEXT NOT NULL,
  mechanism_md TEXT NOT NULL,
  comparison_md TEXT,
  code_example_md TEXT,
  misconceptions_json TEXT NOT NULL, -- [{ wrong, actual, whyConfusing }]
  edge_cases_md TEXT,
  rubric_json TEXT NOT NULL,         -- 체크포인트 문자열 배열 (3~5개)
  sources_json TEXT NOT NULL,        -- [{ repo, path, commit, anchor }]
  tags_json TEXT NOT NULL,
  verified_grounding INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 5. FTS5 전문 검색 가상 테이블 (백과사전 즉시 검색)
CREATE VIRTUAL TABLE knowledge_atoms_fts USING fts5(
  atom_id UNINDEXED,
  title,
  english_term,
  elevator_pitch,
  mechanism_md,
  tags_text,
  tokenize='unicode61'
);

-- 6. 지식 그래프 (선수 개념 / 연관 개념 / 대조 개념)
CREATE TABLE atom_relations (
  from_atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id),
  to_atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id),
  relation_type TEXT NOT NULL,       -- 'prerequisite_of' | 'related_to' | 'contrasts_with'
  weight REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (from_atom_id, to_atom_id, relation_type)
);

-- 7. 사전 생성·캐시된 문제 은행
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id),
  stage INTEGER NOT NULL,            -- 1(MCQ5) | 2(Short/Trace) | 3(OpenEnded) | 4(Scenario)
  question_type TEXT NOT NULL,       -- 'mcq5' | 'cloze' | 'code_trace' | 'open_ended' | 'scenario'
  stem TEXT NOT NULL,
  code_snippet TEXT,
  choices_json TEXT,                 -- MCQ5 전용 (distractorReason 포함)
  correct_answer TEXT,
  hint TEXT,
  rubric_json TEXT NOT NULL,
  times_served INTEGER NOT NULL DEFAULT 0,
  times_correct INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- 8. FSRS v5 학습 상태 (Atom별 기억 곡선 & 숙달 사다리)
CREATE TABLE review_states (
  atom_id TEXT PRIMARY KEY REFERENCES knowledge_atoms(id),
  fsrs_state INTEGER NOT NULL DEFAULT 0, -- 0:New, 1:Learning, 2:Review, 3:Relearning
  difficulty REAL NOT NULL DEFAULT 5.0,
  stability REAL NOT NULL DEFAULT 0.0,
  elapsed_days REAL NOT NULL DEFAULT 0.0,
  scheduled_days REAL NOT NULL DEFAULT 0.0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  mastery_stage INTEGER NOT NULL DEFAULT 1, -- 1 ~ 4
  is_leech INTEGER NOT NULL DEFAULT 0,
  is_mastered INTEGER NOT NULL DEFAULT 0,   -- S >= 180일 자동 졸업 플래그
  is_suspended INTEGER NOT NULL DEFAULT 0,  -- 사용자 수동 제외
  due_at TEXT NOT NULL,
  last_review_at TEXT,
  intra_session_due_at TEXT                 -- 오답 교정 후 10분 뒤 세션 내 재검증 시각
);
CREATE INDEX idx_review_states_due ON review_states(is_suspended, is_mastered, due_at);
CREATE INDEX idx_review_states_leech ON review_states(is_leech, lapses DESC);

-- 9. 개별 복습 로그 (통계, 망각 곡선 보정, 히트맵)
CREATE TABLE review_logs (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id),
  question_id TEXT REFERENCES questions(id),
  stage INTEGER NOT NULL,
  user_answer TEXT NOT NULL,
  is_correct INTEGER NOT NULL,
  score_percent INTEGER,
  fsrs_rating INTEGER NOT NULL,      -- 1:Again, 2:Hard, 3:Good, 4:Easy
  response_ms INTEGER NOT NULL,
  used_hint INTEGER NOT NULL DEFAULT 0,
  did_not_know INTEGER NOT NULL DEFAULT 0,
  grader_feedback_json TEXT,
  reviewed_at TEXT NOT NULL
);

-- 10. "이해할 때까지" 튜터 세션 & 대화 기록
CREATE TABLE tutor_sessions (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id),
  review_log_id TEXT REFERENCES review_logs(id),
  fsm_state TEXT NOT NULL,           -- 'DIAGNOSE'|'EXPLAIN'|'INTERACTIVE_QA'|'MICRO_CHECK'|'CONSOLIDATE'|'DEFERRED'
  messages_json TEXT NOT NULL,       -- [{ role, content, gear?, timestamp }]
  micro_check_json TEXT,             -- 확인 문제 & 통과 여부
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  resolved_at TEXT
);

-- 11. 개인화 오개념 노트 (자주 틀리는 이유 누적 추적)
CREATE TABLE user_misconceptions (
  id TEXT PRIMARY KEY,
  atom_id TEXT NOT NULL REFERENCES knowledge_atoms(id),
  description TEXT NOT NULL,         -- 예: "setTimeout(0)을 즉시 실행으로 혼동"
  occurrences INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0
);

-- 12. 앱 & LLM & FSRS 설정
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
```

---

## 4. 백엔드 REST & SSE API 명세 (`server/`)

| 영역 | 메서드 & 경로 | 설명 |
| :--- | :--- | :--- |
| **대시보드** | `GET /api/dashboard` | 오늘 복습 예정 수, 취약(Leech) 수, 도메인별 숙달도/기억력, 연속 학습 스트릭, 최근 오개념 Top 5 |
| **드릴 세션** | `POST /api/drill/next` | FSRS 우선순위(세션 내 재검증 > Leech > 기한 도래 > 선수개념 보강 > 신규 카드)로 다음 문제 1건 반환 (도메인/모드 필터 가능) |
| **답안 제출** | `POST /api/drill/submit` | MCQ 즉시 채점 또는 주관식 LLM 루브릭 채점 → FSRS 상태 갱신 → 오답 시 `tutorSessionId` 자동 생성 후 반환 |
| **등급 보정/스킵** | `POST /api/drill/override` | "사실 찍었어요(Again)" / "이미 완벽히 앎(Easy/Mastered)" / "이 카드 숨기기(Suspend)" |
| **AI 튜터 (SSE)** | `POST /api/tutor/:sessionId/message` | 사용자 질문 또는 원클릭 기어(`analogy`/`trace`/`compare`/`prereq`) 전송 → **SSE 스트리밍**으로 실시간 답변 |
| **이해 검증** | `POST /api/tutor/:sessionId/micro-check` | 확인 문제 생성 및 답안 검증 → 통과 시 `CONSOLIDATE` 전환 + 10분 뒤 세션 재검증 예약 |
| **지식 백과** | `GET /api/kb/domains` / `GET /api/kb/atoms/:id` / `GET /api/kb/search?q=` | 도메인 트리, 원자 카드 전체 원문 + 나의 FSRS 기억력(`R%`), FTS5 즉시 검색, 선수/연관 개념 그래프 |
| **취약 클리닉** | `GET /api/clinic/leeches` / `POST /api/clinic/start` | 자주 틀리는 개념 목록, 누적 오개념 패턴 조회, 취약점 집중 세션 시작 |
| **수집 파이프라인** | `GET /api/sources` / `POST /api/sources/:id/sync` / `GET /api/sources/stream` | 10개 레포 수집·필터·정리 실행, 실시간 진행률(SSE), 누락 감사(Coverage) 리포트, 제외 목록 복구 |
| **LLM 설정** | `GET /api/settings/llm` / `PUT /api/settings/llm` / `POST /api/settings/llm/ping` | 프로바이더·Base URL·API Key·모델 설정 및 **원클릭 연결 테스트** |

---

## 5. 실행 방식 (One-Command Local Experience)

```bash
# knowledge-drill/ 루트에서
cp .env.example .env.local   # LLM_PROVIDER & API 키(또는 reportist-ai-gateway 연결)만 입력
bun install
bun run dev                  # 백엔드(:4100) + 웹 UI(:4101) 동시 기동, 브라우저 자동 오픈
```

- 별도의 Docker, PostgreSQL, Redis 설치 불필요!
- LLM을 아직 연결하지 않아도 **이미 수집·정리된 지식 백과 열람 + 사전 생성된 5지선다 드릴**은 오프라인으로 즉시 동작하며, LLM을 연결하는 순간 주관식 채점·무한 변형 문제 생성·이해할 때까지 튜터가 활성화된다.
