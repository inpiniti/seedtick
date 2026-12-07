# memo — AI가 정리하는 개인 메모장

상태: **M0~M3 구현 완료** (Bun + TypeScript + Zod + Elysia). 설계 문서(`docs/`)와 실제 코드(`src/`, `tests/`)가 동기화돼 있다.

## 한 줄 요약

사용자가 자유롭게 메모를 입력하면, 로컬에서 민감값을 먼저 격리하고 AI가 **꼭 필요한 모호함만 1회 되물은 뒤** 구조화된 JSON 패치로 저장한다. 읽을 때는 **즉시 뜨는 결정적 기본 뷰**를 제공하고, 필요할 때만 태그별로 **AI 브리핑 렌더**를 생성한다.

## 핵심 설계 선택

| 문제 | 선택 |
| :--- | :--- |
| 메모가 커질수록 토큰 비용 폭증 | 전체 재작성 금지 → 로컬 리트리버(Top 10~15 요약) + **JSON 패치**(`add`/`update`/`tag`/`link`)만 저장·적용 |
| 같은 내용이 여러 태그에 걸림 | 원본은 **노드 1개**, 태그는 배열로 다중 연결 + 사전 `aliases` 자동 정규화 (중복 저장 금지) |
| 메모가 부실하면 나중에 해석 불가 | 실행할 일(`task`)이 진짜 모호할 때만 **질문 1라운드**(3~5지선다 + 직접입력 + 건너뛰기) |
| 계정정보 같은 민감 데이터 | **LLM 호출 전** 로컬 마스커가 `@secret_N` 치환 + 실제 값은 로컬 `data/vault.json`에만 격리 |
| 태그 클릭마다 AI 렌더 지연·환각 | **결정적 기본 뷰**(0ms, 0토큰) 기본 제공 + 온디맨드 **AI 브리핑**(노드 revision 해시 캐시) |
| 파일 손상·실수 패치 복구 | `raw.jsonl` + `patches.jsonl` append-only + `graph.json` atomic write → **LLM 0회 결정적 리플레이·Undo** |

## 스택 & 구조

모노레포 기준(`reportist-ai-gateway`, `toss-broker`)과 통일해 **Bun + TypeScript + Zod + Biome**을 사용한다. 핵심 로직은 `src/core/`에 분리해 CLI(`src/cli/`)와 웹 BFF(`src/server/`)가 그대로 재사용한다.

```text
memo/
├── src/core/     # schemas, masker, store, retriever, gateway, clarify, patcher, renderer, workflow, prompts, errors
├── src/cli/      # memo add / view / find / done / edit / undo / replay / secret / vocab / serve ...
├── src/server/   # Elysia BFF + public/ 웹 UI (GATEWAY_SECRET 서버 전용)
├── tests/        # 마스커·파서·리트리버·트랜잭션·리플레이·BFF 단위 테스트 (bun test)
└── data/         # .gitignore 대상 — raw/patches/graph/vault/render-cache
```

## 실행

```powershell
cd memo
bun install
bun run check            # typecheck + test + lint
bun src/cli/index.ts help
bun src/cli/index.ts add "김팀장 계정 ||root-pw-1234|| 내일까지" --quick
bun src/cli/index.ts view
bun src/cli/index.ts serve   # http://127.0.0.1:8787
```

AI 호출(`add`, `retry`, `view --ai`, AI 브리핑 탭)은 `GATEWAY_BASE_URL`과 `GATEWAY_SECRET` 환경 변수가 필요하다. 직접 조작(`done`, `edit`, `tag`, `undo`, `replay`, `find`, `secret`)은 토큰 없이 동작한다.

## 문서 맵

AI가 읽기 좋은 순서로 정리했다. [`llms.txt`](./llms.txt)가 전체 인덱스다.

| 문서 | 역할 |
| :--- | :--- |
| [`docs/spec.md`](./docs/spec.md) | 용어 사전, 쓰기/직접조작/읽기 시나리오, 요구사항, 확정 설계 결정(ADR) |
| [`docs/architecture.md`](./docs/architecture.md) | 파이프라인, `reportist-ai-gateway` 실코드 기반 호출 계약, 리트리버, 저장소 안정성, 보안 경계 |
| [`docs/data-model.md`](./docs/data-model.md) | `raw.jsonl` / `patches.jsonl` / `graph.json` / `vault.json` 및 질문·패치 JSON 스키마 |
| [`docs/prompts.md`](./docs/prompts.md) | 단계별 시스템 프롬프트, 템플릿 변수, 응답 스키마, 재시도 규칙 |
| [`docs/roadmap.md`](./docs/roadmap.md) | M0(완료) → M1(로컬 CLI) → M2(AI 브리핑 + 최소 웹 UI) → M3(그래프 & 동시성) |

## 게이트웨이

AI 호출은 [`reportist-ai-gateway`](../reportist-ai-gateway)의 OpenAI 호환 `POST /v1/chat/completions`만 사용한다. 직접 LLM API 키를 이 프로젝트에 두지 않는다. 인증은 `Authorization: Bearer ${GATEWAY_SECRET}`이며, **시크릿은 서버/CLI 환경 변수에서만** 읽는다.

## 구현 상태

1. M1 완료: `src/core/` 11개 모듈 + 로컬 CLI(모든 명령) + 단위 테스트
2. M2 완료: 온디맨드 AI 브리핑(revision 해시 캐시), Elysia BFF, 한국어 최소 웹 UI(토스 디자인 토큰)
3. M3 완료: 양방향 관계 조회, 이중 낙관적 동시성(`graphRevision` + 노드 `revision`), 로컬 TF-IDF 벡터 기반 유사 메모 검색

> 검증 기준 3건(300토큰 이하 패치, 평문 비밀값 비전송, LLM 0회 결정적 리플레이)은 `tests/`의 통합 테스트로 확인한다.

> `memo/data/`와 `.env*`는 [`.gitignore`](./.gitignore)로 차단되어 있다. 모든 변경은 한국어 Conventional Commit 규칙(`docs/rules/git-convention.md`)을 따른다.
