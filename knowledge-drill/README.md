# Knowledge Drill — 원문 근거가 붙은 CS·개발 지식 백과

> **목표**: 10개의 핵심 GitHub 오픈소스 지식 저장소를 수집·정제해 **"탁 치면 억 하고 나오는"** 지식 베이스로 만들고, **지식 백과 홈**에서 원문 근거가 붙은 개념 카드를 바로 찾아 읽는 로컬 퍼스트 지식 백과. FSRS 학습 엔진과 문제·튜터 API는 서버에 유지해 두었다가 필요할 때 화면에 다시 붙일 수 있다.

---

## 1. 현재 상태 (2026-12-08 기준 구현 완료)

| 항목 | 상태 |
| :--- | :--- |
| 수집 파이프라인 (10개 소스) | ✅ 완료 — 원자 **1,775개**(큐레이션 94 + 수집 1,681), 문서 1,049개 |
| 지식 베이스 | ✅ `kb/domains/` 11개 도메인 백과사전 (총 ~8.5MB) + `kb/atoms.jsonl.gz` (1.9MB) |
| 감사 로그 | ✅ 섹션 커버리지 **42.7%**, 노이즈 2,560개를 사유와 함께 `dropped_items`에 기록 |
| FSRS v5 스케줄러 | ✅ 기한 도래·신규·취약(Leech)·세션 재검증(10분) 우선순위 큐 |
| 4단계 숙달 사다리 | ✅ 5지선다 → 단답/빈칸 → 주관식(루브릭) → 설계·디버깅 시나리오 |
| AI 튜터 | ✅ 오답 시 자동 세션 생성, 멀티턴 대화, Micro-Check 통과까지 교정 |
| 취약 클리닉 | ✅ Leech + 오개념 + 선수 개념 병목 역추적 |
| 웹 UI | ✅ 지식 백과 홈(`/`) / 개념 상세(`/kb/:id`) / 검색 팔레트(`Ctrl K`) / 설정(`/settings`, 소스 동기화·LLM) — 지식 백과 중심으로 단순화(예전 `/read`, `/drill`, `/clinic`, `/dashboard`, `/tutor` 경로는 지식 백과로 리다이렉트) |
| 원천 자동 동기화 | ✅ `kb/sources-state.json` 기준선 + 24시간마다 head SHA 확인 → 바뀐 소스만 재수집 (`docs/source-automation.md`) |
| LLM 연동 | ✅ `ILLMProvider` 어댑터(키 없으면 규칙 기반 fallback으로 전체 기능 동작) |
| 품질 게이트 | ✅ `typecheck` · `test` · `lint`(경고 0) · `build` · `smoke` 통과 |

### 소스별 수집 결과

| 소스 | Tier | 원자 | 비고 |
| :--- | :---: | ---: | :--- |
| `Chalarangelo/30-seconds-of-code` | A | 476 | 코드 스니펫 → 개념 카드 |
| `freeCodeCamp/freeCodeCamp` | A | 478 | 커리큘럼 문서 |
| `leonardomso/33-js-concepts` | A | 528 | JS 심화 개념 |
| `yangshun/front-end-interview-handbook` | A | 77 | FE 시스템 디자인 포함 |
| `florinpop17/app-ideas` | A | 77 | 프로젝트 요구사항 → 설계 시나리오 |
| `huihut/interview` | A | 29 | C/C++ 원문(zh) |
| `papers-we-love/papers-we-love` | B | 15 | 논문 요약만 유지 |
| `trimstray/the-book-of-secret-knowledge` | B | 1 | 대부분 툴 목록이라 Gatekeeper가 제외 |
| `DopplerHQ/awesome-interview-questions` | C | 0 | 링크 목록 — 의도적 제외 |
| `sindresorhus/awesome` | C | 0 | 링크 목록 — 의도적 제외 |

> `awesome` 계열 0개는 버그가 아니라 **"단순 링크·툴 디렉터리는 지식이 아니다"**라는 Gatekeeper 정책의 결과다. 제외 사유는 `kb/audit/`와 `/api/sources/dropped`에서 전부 확인할 수 있다.

---

## 2. 빠른 시작

```bash
cd knowledge-drill
bun install
bun run dev          # API :4100 + Vite :4101
```

- 웹 UI: <http://localhost:4101> — 첫 화면(`/`)이 **지식 백과**이고, 개념 상세는 `/kb/:atomId`에서 본다. 상단에는 `지식 백과` 메뉴만 두고, 소스 동기화·LLM 설정은 헤더의 톱니바퀴(`/settings`)로 들어간다.
- API: <http://localhost:4100/api/health>
- 첫 실행 시 `kb/atoms.jsonl.gz`에서 1,775개 카드를 자동으로 시드한다. 별도 DB 설치 불필요(`bun:sqlite`).

배포/단일 포트로 띄우려면:

```bash
bun run build        # 서버 번들 + 웹 정적 빌드
bun run server:start # http://localhost:4100 에서 UI와 API를 함께 서빙
```

### 데이터 파이프라인

```bash
bun run seed         # 큐레이션 카드 + kb/atoms.jsonl.gz 시드 로드
bun run ingest:all   # 10개 소스 전체 재수집 (GITHUB_TOKEN 권장)
bun run ingest --source=Chalarangelo/30-seconds-of-code
bun run audit        # 소스별 문서·섹션·원자·커버리지 리포트
bun run export       # SQLite → kb/domains/*.md + kb/atoms.jsonl.gz + kb/sources-state.json 재생성
bun run import:file ./my-atoms.jsonl  # JSONL 카드 추가·병합
```

새 개념 카드를 직접 쓰거나, 새 저장소를 붙이거나, JSONL로 대량 추가하는 방법은 **[docs/adding-knowledge.md](./docs/adding-knowledge.md)**에, 지식 원천 목록과 원천 변경 시 자동 전파 방식은 **[docs/source-automation.md](./docs/source-automation.md)**에 정리되어 있다.

GitHub API는 토큰 없이 시간당 60회 제한이 있으므로 재수집 시 아래를 권장한다.

```powershell
$env:GITHUB_TOKEN = (gh auth token)
bun run ingest:all
```

### 검증

```bash
bun run typecheck
bun test
bun run lint
bun run build
bun run smoke        # 임시 DB로 서버를 띄워 32개 API/UI 시나리오 검증
```

---

## 3. LLM 설정 — "붙이기만 하면 동작"

키가 없어도 **규칙 기반 채점·튜터 fallback**으로 전체 루프가 돌아간다. 키를 넣는 순간부터 LLM 채점, 오개념 진단, 튜터 설명, 문제 생성이 활성화된다.

### 방법 A. 웹 설정 화면

`설정 → LLM`에서 제공자·Base URL·API Key·모델을 입력하고 **연결 테스트**를 누른다.

지원 제공자: `seedtick-gateway`(기본), `openai`, `anthropic`, `gemini`, `openrouter`, `ollama`, `custom`(OpenAI 호환), `none`.

### 방법 B. 환경변수

```bash
KD_LLM_PROVIDER=openai
KD_LLM_BASE_URL=https://api.openai.com/v1
KD_LLM_API_KEY=sk-...
KD_LLM_FAST_MODEL=gpt-4.1-mini
KD_LLM_SMART_MODEL=gpt-4.1
```

기존 `reportist-ai-gateway`를 붙일 때는 `GATEWAY_SECRET` 또는 `AI_GATEWAY_SECRET`을 설정하면 된다.

### 방법 C. 로컬 Ollama

```bash
KD_LLM_PROVIDER=ollama
KD_LLM_BASE_URL=http://localhost:11434/v1
KD_LLM_FAST_MODEL=qwen2.5:7b
KD_LLM_SMART_MODEL=qwen2.5:14b
```

> API 키는 `data/drill.sqlite`의 `app_settings`에만 저장되며 `data/`는 `.gitignore` 대상이다. 화면에는 마스킹된 값만 노출된다.

---

## 4. 학습 루프 (백엔드 유지)

> 현재 웹 UI는 지식 백과만 노출한다. 아래 FSRS·문제·튜터 루프는 서버 API(`/api/drill/*`, `/api/tutor/*`, `/api/clinic`, `/api/dashboard`)와 스모크 테스트로 유지되고 있다.

```text
[새 개념]  정의 → 메커니즘 → 왜 필요한가 → 오개념 → 예시/엣지케이스
    │
    ▼
[5지선다]  함정 선지 포함. 오답이면 즉시 오개념 태깅
    │ 통과
    ▼
[단답/빈칸]  키워드 누락·부분 점수 확인
    │ 통과
    ▼
[주관식]  루브릭 기준 채점 + 빠진 항목 피드백
    │ 통과
    ▼
[설계/디버깅 시나리오]  실제 문제 상황에 개념 적용
    │
    ├─ 틀림 → AI 튜터 세션 자동 생성
    │           오개념 진단 → 원리/반례 설명 → 멀티턴 질문
    │           → Micro-Check 통과 → 10분 뒤 재검증 예약
    │
    └─ 맞음 → FSRS가 다음 복습일을 기하급수적으로 늘림
```

- **자주 틀리는 카드**: Leech로 승격되어 드릴 큐 최상단 + 취약 클리닉에 노출.
- **잘 맞추는 카드**: 복습 간격이 늘어나 자연스럽게 졸업.
- **선수 개념 병목**: 반복 오답 시 prerequisite 그래프를 역추적해 뿌리 개념부터 다시 출제.

---

## 5. 시스템 구조

```mermaid
flowchart LR
    subgraph S["10 Repos"]
        S1["Tier A 직독형"]
        S2["Tier B 하이브리드/논문"]
        S3["Tier C 메타리스트"]
    end

    subgraph P["수집·정제"]
        P1["Git / Crawler / PDF"]
        P2["3-Stage Gatekeeper"]
        P3["Dedup + Atom Extractor"]
    end

    subgraph KB["2-Layer KB"]
        KB1["kb/domains/*.md<br/>(도메인 백과사전)"]
        KB2["SQLite 원자 카드<br/>(SSOT + FTS5 + Graph)"]
    end

    subgraph L["학습 엔진"]
        L1["FSRS v5 + Leech"]
        L2["4단계 문제 생성·채점"]
        L3["소크라테스 튜터 + Micro-Check"]
    end

    subgraph UI["웹"]
        UI1["Vite + React 19"]
        LLM["ILLMProvider"]
    end

    S --> P1 --> P2 --> P3 --> KB
    KB --> L1 --> L2 --> UI1
    UI1 -->|오답| L3
    L3 -->|통과 + 재검증| L1
    LLM <--> P3
    LLM <--> L2
    LLM <--> L3
```

### 핵심 설계 원칙

1. **Signal over Directory** — 라이브러리·CLI 툴·채용 공고·링크 목록은 기계적/의미적으로 제거하고 원리·메커니즘·트레이드오프만 남긴다.
2. **2계층 지식** — 사람이 읽는 `kb/domains/` 백과사전 + 기계가 채점하는 SQLite 원자 카드. 모든 퀴즈·튜터는 원자 카드를 SSOT로 삼아 환각을 차단한다.
3. **능동 인출 강제** — 읽기만으로 끝나지 않는다. 4단계 사다리를 통과해야 숙달로 인정한다.
4. **이해할 때까지** — "정답은 3번"으로 끝내지 않고 오개념 → 원리 → 반례 → 확인 문제까지 닫는다.
5. **로컬 퍼스트** — Bun + Elysia + `bun:sqlite` + Vite + React 19. 외부 DB·서비스 없이 단일 명령으로 실행된다.

---

## 6. 폴더 구조

```text
knowledge-drill/
├── plan/                  # 상세 설계 문서 01 ~ 06
├── docs/                  # 운영 가이드 (지식 추가·원천 자동화·배포)
├── kb/                    # 정제된 지식 베이스 (커밋 대상)
│   ├── domains/           # 11개 도메인 백과사전 마크다운
│   ├── audit/             # 소스별 수집·제외 감사 리포트
│   ├── atoms.jsonl.gz     # 1,775개 원자 카드 시드 (1.9MB)
│   ├── sources-state.json # export 시점 소스별 commit 기준선 (export 시 생성)
│   └── README.md          # KB 인덱스
├── pipeline/src/          # 수집·Gatekeeper·추출·감사·export CLI
├── server/src/
│   ├── db/                # SQLite 스키마·FTS5·리포지토리
│   ├── srs/               # FSRS v5 + Leech
│   ├── quiz/              # 문제 템플릿·채점·LLM 생성
│   ├── services/          # drill / tutor / clinic / dashboard
│   ├── llm/               # ILLMProvider (OpenAI 호환·Anthropic)
│   └── seed/              # 도메인별 큐레이션 카드 94개
├── web/src/
│   ├── pages/             # Knowledge / Settings
│   └── components/        # Markdown, SearchPalette, Toast, Icons
├── shared/types.ts        # 서버·웹 공용 타입
├── scripts/               # dev 러너, smoke 테스트
└── data/                  # SQLite·원본 미러 (.gitignore)
```

---

## 7. API 요약

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| GET | `/api/health` | 상태·원자 수·LLM 가용성 |
| GET | `/api/dashboard` | 오늘 할 일·도메인 현황·최근 로그 |
| POST | `/api/drill/next` | 다음 카드 출제 (`domain`, `atomId`, `clinicOnly`, `mode`) |
| POST | `/api/drill/submit` | 채점 + FSRS 예약 + 오답 시 튜터 세션 생성 |
| POST | `/api/drill/override` | 카드 일시정지/숙달 처리 |
| GET/POST | `/api/tutor/:id/message` | 소크라테스 튜터 대화 |
| GET/POST | `/api/tutor/:id/micro-check` | 확인 문제 출제·채점 |
| GET | `/api/kb/domains` | 도메인별 통계 |
| GET | `/api/kb/atoms` | 카드 목록 (`domain`, `quality`, `limit`, `offset`, `orderBy=frequency|title|recent`) |
| GET | `/api/kb/atoms/:atomId` | 카드 상세(글 본문·근거·선수/관련 개념) |
| GET | `/api/kb/search?q=` | FTS5 검색 |
| GET | `/api/clinic` | Leech·오개념·선수 병목 |
| GET/PUT | `/api/settings`, `/api/settings/llm`, `/api/settings/learning` | LLM·학습 설정 |
| GET | `/api/sources`, `/api/sources/audit`, `/api/sources/dropped` | 수집 현황·감사 (`autoSync` 상태 포함) |
| POST | `/api/sources/:id/sync`, `/api/sources/sync-all` | 재수집 |
| POST | `/api/sources/check-updates` | 원천 head SHA 확인 후 바뀐 소스만 재수집 |

---

## 8. 설계 문서

| 번호 | 문서 | 핵심 내용 |
| :--- | :--- | :--- |
| 01 | [source-inventory-and-filter](./plan/01-source-inventory-and-filter.md) | 10개 레포 실측, Tier A/B/C 전략, 3단계 Gatekeeper, 중복 병합 |
| 02 | [knowledge-base-and-pipeline](./plan/02-knowledge-base-and-pipeline.md) | 수집 파이프라인, 2계층 KB 스키마, 용어 표준화, 환각 방지 |
| 03 | [learning-engine-and-tutor](./plan/03-learning-engine-and-tutor.md) | FSRS v5 정책, 4단계 사다리, 튜터 상태 머신, 프롬프트 계약 |
| 04 | [system-architecture-and-llm](./plan/04-system-architecture-and-llm.md) | 로컬 퍼스트 아키텍처, `ILLMProvider`, SQLite ERD, REST/SSE 명세 |
| 05 | [ui-ux-wireframes](./plan/05-ui-ux-wireframes.md) | 토스 기반 UI 토큰, 6대 화면 와이어프레임, 인터랙션 |
| 06 | [execution-roadmap-and-risks](./plan/06-execution-roadmap-and-risks.md) | Phase 0~5 로드맵, 비용, 리스크, 의사결정 체크리스트 |

---

## 9. 알려진 제약

- `huihut/interview` 원문이 중국어라 29개 카드가 `zh`로 유지된다. 번역 파이프라인은 LLM을 붙이면 `export` 단계에서 확장 가능하다.
- `papers-we-love`는 링크 목록 비중이 높아 15개만 유지했다. PDF 본문 수집은 `data/repos`에 PDF를 내려받은 뒤 `pipeline`의 PDF 추출기를 확장하면 된다.
- 수집 커버리지 42.7%는 "문서 전체를 다 카드로 만들지 않고, 의미 있는 섹션만 남긴다"는 정책의 결과다. 나머지는 `dropped_items`에 사유가 남아 있어 언제든 복구·재검토할 수 있다.

---

## 10. 배포 (Railway)

UI와 API를 **단일 Docker 서비스**로 올리고, SQLite는 Railway 볼륨 `/data`에 보존한다. Free 플랜(카드 등록 없이 월 $5 크레딧) 기준이다.

```text
Railway Service (Dockerfile)
├── Bun + Elysia : PORT (Railway 주입)
│   ├── /api/*   API
│   └── /*       web/dist (React SPA)
└── Volume /data
    └── drill.sqlite
```

### 최소 설정

| 항목 | 값 |
| :--- | :--- |
| Root Directory | `knowledge-drill` |
| Volume mount | `/data` — **캔버스 우클릭 → Volume**에서 생성 |
| `KD_DB_PATH` | `/data/drill.sqlite` |
| `KD_DATA_DIR` | `/data` |
| `KD_AUTH_USER` / `KD_AUTH_PASS` | 선택 — 공개 URL 보호용 Basic Auth |
| `KD_LLM_*` | 선택 — 없으면 규칙 기반 fallback |
| `GITHUB_TOKEN` | 선택 — 소스 재수집 API 제한 회피 |
| `KD_AUTO_SYNC_HOURS` | 선택 — 원천 변경 확인 주기(기본 `24`, `0`이면 끔) |
| `KD_AUTO_SYNC_BOOT_DELAY_MS` | 선택 — 부팅 후 첫 확인까지 대기(기본 `30000`) |

- `PORT`는 Railway가 주입하므로 직접 설정하지 않는다. 앱은 `KD_PORT` → `PORT` → `4100` 순으로 읽고 `0.0.0.0`에 바인딩한다.
- `railway.json`에는 **healthcheck를 넣지 않았다.** Free 플랜의 유휴 sleep을 유지하기 위한 의도된 설정이다.
- 첫 부팅 시 `kb/atoms.jsonl.gz`에서 1,775개 카드를 자동 시드한다. 재배포해도 볼륨의 DB가 유지된다.

### 로컬 Docker 검증

```bash
docker build -t knowledge-drill:local .
docker run --rm -p 4100:4100 \
  -v kd-data:/data \
  -e KD_DB_PATH=/data/drill.sqlite \
  -e KD_DATA_DIR=/data \
  knowledge-drill:local
```

또는 `docker compose up --build`.

단계별 대시보드 절차·환경변수·문제 해결은 **[docs/deploy-railway.md](./docs/deploy-railway.md)**에 정리되어 있다.
