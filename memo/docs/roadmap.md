# 로드맵

## M0 — 설계 확정 (완료)

- [x] 요구사항/용어/시나리오 작성 (`spec.md`)
- [x] `reportist-ai-gateway` 실코드 기반 호출 계약 검증 (`architecture.md`)
- [x] 저장소 4파일(`raw.jsonl`, `patches.jsonl`, `graph.json`, `vault.json`) 및 패치/프롬프트 스키마 정렬 (`data-model.md`, `prompts.md`)
- [x] 핵심 설계 결정 확정 (`spec.md` 4절 — Pre-LLM 마스킹, `reasoning_effort: "none"`, `tempId`, 결정적 리트리버, 결정적 기본 뷰 + 온디맨드 AI 브리핑, atomic write + 결정적 replay)
- [x] 개인 데이터 유출 방지 `.gitignore` 선반영 (`data/`, `.env*`)

## M1 — 쓰기 경로 + 로컬 CLI (완료)

- [x] 프로젝트 스캐폴딩 (`package.json`, `tsconfig.json`, `biome.json`, `.env.example`, `bun.lock`)
- [x] `src/core/schemas.ts`: Zod 스키마 (Event, Node, Patch, Vault, Clarify, Graph, RenderCache)
- [x] `src/core/masker.ts`: Pre-LLM 로컬 마스커(`||...||`, `--sensitive`, API 키/비밀번호 패턴) + `data/vault.json` 연동
- [x] `src/core/store.ts`: `raw.jsonl` / `patches.jsonl` / `graph.json` / `vault.json` 읽기·쓰기, atomic write(`tmp → fsync → rename`), lockfile, All-or-Nothing 배치 적용, `replay` / `undo`
- [x] `src/core/retriever.ts`: 로컬 결정적 리트리버(키워드/2-gram + 태그·별칭 + 최근/마감 임박 → Top 12 1줄 요약) 및 전문 검색(`find`)
- [x] `src/core/gateway.ts`: `reportist-ai-gateway` 클라이언트
  - `x-text-only-models: 1`, `x-output-language: any`, `reasoning_effort: "none"`, `temperature: 0`
  - `<think>`·코드 펜스 제거 + balanced brace JSON 추출 + Zod 검증 + `finish_reason === "length"` 감지 시 `max_tokens` 상향 1회 재시도
  - 호출별 `prompt_tokens` / `completion_tokens` / 소요 시간 로그
- [x] `src/core/clarify.ts` + `src/core/patcher.ts`: 로컬 의도·모호함 휴리스틱(최대 1라운드, 스킵 지원), 태그 `aliases` 자동 정규화, `tempId` 해석, diff 미리보기
- [x] `src/core/renderer.ts` (기본 뷰): 결정적 표/체크리스트 뷰 (0토큰)
- [x] `src/core/prompts.ts` / `errors.ts` / `workflow.ts`: 프롬프트 템플릿·도메인 오류·쓰기 파이프라인 공유 모듈
- [x] `src/cli/`: `memo add [--quick] [--sensitive]`, `memo view [태그...]`, `memo find <검색어>`, `memo done <id>`, `memo edit <id>`, `memo retry`, `memo secret <@secret_N>`, `memo undo`, `memo replay` 외
- [x] `tests/`: 마스커·파서·리트리버·태그 정규화·`tempId` 해석·트랜잭션 롤백·결정적 리플레이 단위 테스트

**M1 검증 기준**:
1. 메모 10건 누적 후에도 매 패치 출력이 300 토큰 이하, 입력은 Top-K 요약만 전송 — `retriever`가 Top 12로 고정, `gateway`가 토큰 사용량을 로그.
2. `||비밀값||` 또는 API 키 패턴 입력 시 LLM 요청·`raw.jsonl`·`graph.json` 어디에도 평문이 나타나지 않고 `vault.json`에만 저장 — `tests/workflow.test.ts`.
3. `graph.json` 삭제 후 `memo replay` 실행 시 LLM 호출 0회로 100% 동일 상태 복원 — `tests/store.test.ts`, `tests/workflow.test.ts`.

## M2 — AI 브리핑 + 최소 웹 UI (로컬 BFF) (완료)

- [x] 태그 사전 CRUD, 유사 태그 병합 제안 (`buildVocabPatch`, `suggestTagMerges`)
- [x] 태그 단일/교집합 필터 + 결정적 기본 뷰(즉시 체크박스 완료 토글·수동 편집은 CLI/API 제공)
- [x] 온디맨드 AI 브리핑 렌더(`src/core/renderer.ts`)
  - `(정렬된 태그 + 활성 노드 id:revision + promptVersion)` 해시 캐시 (`data/render-cache.json`)
  - 입력 CJK 2연속·가나 감지 시 `x-output-language: any` 자동 전환 및 `GATEWAY_OUTPUT_LANGUAGE_REJECTED` 1회 폴백
- [x] 로컬 BFF API (`src/server/`, Elysia — `GATEWAY_SECRET` 서버 보관, 브라우저 노출 금지, 기본 `127.0.0.1`)
- [x] 최소 웹 UI (`src/server/public/`, 한국어 UX 기준 `toss-design` 적용): 입력창 / 질문 카드(건너뛰기 포함) / diff 미리보기 / 태그 필터 / 기본 뷰 + AI 브리핑 탭 / 민감값 클릭 확인

**M2 검증 기준**: 계정정보 태그를 기본 뷰·AI 브리핑으로 렌더해도 실제 비밀값이 화면 기본 상태나 AI 요청에 나타나지 않고, 명시적 로컬 볼트 확인 동작으로만 열람됨 — `tests/renderer.test.ts`, `tests/server.test.ts`.

## M3 — 그래프 & 다중 탭 동시성 (완료)

- [x] `relations` 방향/유형(`references`, `follows_up`, `duplicates`) + 양방향 인덱스 조회 (`memo relations`, `/api/relations/:id`)
- [x] 다중 탭 낙관적 동시성(`graphRevision` + 노드 `revision`) 충돌 감지 — 커밋 시 lockfile 안에서 재검증하고 `ConcurrencyError`로 안내
- [x] (선택) 임베딩 기반 유사 메모 검색으로 `retriever.ts` 고도화 — 외부 의존성 없는 로컬 TF-IDF 벡터 코사인 유사도(`findSimilar`)

## 보류 / 하지 않을 것

- 게이트웨이 `response_format` 확장 (MVP에서는 서비스 파서 + Zod + 1회 재시도로 충분)
- 브라우저에서 직접 게이트웨이 호출 (시크릿 유출 위험)
- LLM에 민감값 마스킹을 맡기는 방식 (전송 시 이미 유출)
- 메모 전체를 매번 AI에게 다시 쓰게 하거나 태그 클릭마다 무조건 LLM 렌더를 돌리는 방식 (비용·지연·유실 위험)
- 실제 임베딩 모델/벡터 DB 연동 (로컬 TF-IDF로 충분, 필요 시 교체 가능한 인터페이스)

## 검증 명령

```powershell
cd memo
bun run typecheck && bun test && bun run lint
```
