# 아키텍처 — 파이프라인, 게이트웨이 계약, 저장소 안정성

## 1. 전체 흐름

```text
[쓰기 — AI 경로]
원문 입력
  │
  ├─(0) 로컬 사전 마스킹 ── 비밀값 감지 시 ─→ @secret_N 치환 + data/vault.json 저장
  │
  ├─(A) 모호함 검사 (최대 1라운드, --quick 시 생략)
  │     ├─ 로컬 휴리스틱: note/명확한 문장 → 즉시 (B)로 이동
  │     └─ 모호한 task → LLM 질문 JSON (최대 2문항) → 사용자 선택/스킵 → [원문 + Q&A]
  │
  ├─(R) 로컬 결정적 리트리버 (0토큰)
  │     └─ 키워드/2-gram + 태그·별칭 + 최근 수정 + 마감 임박 open 노드 → Top 10~15 요약
  │
  └─(B) 패치 생성 ─→ JSON patch (add+tempId / update / tag / link)
                    ├─ 파서(<think>·펜스 제거 → balanced brace → Zod 검증)
                    ├─ 태그 별칭 정규화 + tempId 해석 + revision/비밀값 검증
                    ├─ 사람용 diff 미리보기 → 사용자 승인
                    └─ All-or-Nothing 적용: raw.jsonl + patches.jsonl append → graph.json atomic write

[쓰기 — 직접 조작 경로 (0토큰)]
done / edit / archive / tag / undo ─→ 패치 직접 생성 ─→ patches.jsonl append → graph.json atomic write

[읽기]
태그 선택 (교집합 지원, archived 기본 제외) 또는 로컬 키워드 검색(find)
  ├─(V) 결정적 기본 뷰 (0ms, 0토큰) ─→ 마감순 표 / 체크리스트 즉시 출력
  └─(C) 온디맨드 AI 브리핑 렌더 ─→ 캐시 조회(태그+노드 revision 해시) ─→ 미스 시 LLM 렌더
```

AI 호출 `(A)`, `(B)`, `(C)`는 반드시 별도 요청으로 분리한다. 한 요청에 몰아 넣지 않는다.

## 2. 게이트웨이 호출 계약 (`reportist-ai-gateway`)

OpenAI 호환 엔드포인트만 사용한다. 실제 게이트웨이 소스(`src/routes/chat.ts`, `ProxyService.ts`, `OutputLanguageGuard.ts`, `OpenAICompatAdapter.ts`) 기준으로 계약을 고정한다.

```http
POST {GATEWAY_BASE_URL}/v1/chat/completions
Authorization: Bearer {GATEWAY_SECRET}
Content-Type: application/json
x-text-only-models: 1
x-output-language: any        # JSON 호출은 항상 any. AI 렌더는 조건부 ko/any
```

요청 본문 기본값:

```json
{
  "temperature": 0,
  "max_tokens": 768,
  "reasoning_effort": "none",
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": "..." }
  ]
}
```

| 항목 | 값 / 제약 | 게이트웨이 코드 근거 |
| :--- | :--- | :--- |
| 인증 | `Authorization: Bearer ${GATEWAY_SECRET}` | `middleware/auth.ts` |
| `model` | 생략 (게이트웨이 자동 선택) | `ProxyService.ts:resolveTargetModels` |
| `x-text-only-models` | `1` (텍스트 전용 모델만 사용, 멀티모달·Gemini 폴백 제외) | `routes/chat.ts:20-21`, `ProxyService.ts:887` |
| `reasoning_effort` | **`"none"` 필수** — `x-text-only-models: 1`과 조합 시 `preferFastNonReasoning` 활성화(빠른 비추론 모델 우선). 추론 강제 모델 폴백 시 게이트웨이가 자동 제거 및 `max_tokens >= 1024` 보정 | `ProxyService.ts:407-430, 712-714` |
| `response_format` | **사용 불가** — body 스키마에 없음 | `routes/chat.ts:101-115` |
| `max_tokens` | clarify `512`, patch `768`(잘림 재시도 `1024`), render `1024` | `OpenAICompatAdapter.ts:28-36` (`max_completion_tokens` 매핑) |
| `temperature` | 구조화 출력 `0`, AI 브리핑 렌더 `0.2` 이하 | `routes/chat.ts:109` |
| `stream` | 미사용 (`false` 기본) | `routes/chat.ts:58-91` |
| 데드라인 | 논스트리밍 **18초 하드코딩** (`deadlineMs: 18_000`) | `routes/chat.ts:89` |
| `x-output-language` | JSON(`A`, `B`)은 항상 `any`. 렌더(`C`)는 입력 노드에 한자 2연속/가나가 없으면 `ko`, 있으면 `any`(거부 시 `any`로 1회 폴백) | `OutputLanguageGuard.ts:12-14, 34-39`, `ProxyService.ts:946-954` |
| `zdr` / `data_collection` | 의존하지 않음(무료 모델 거부 가능). 민감값은 Pre-LLM 마스킹으로 원천 차단 | `domain/types.ts:141-142` |

### 2.1 JSON 출력 보장 및 파싱 파이프라인

`response_format`이 없으므로 `src/core/jsonParser.ts`에서 결정적으로 방어한다.

1. 시스템 프롬프트 끝에 "유효한 JSON 1개만 출력, 설명·코드 펜스 금지" 규칙을 붙인다.
2. 응답의 `choices[0].finish_reason`을 먼저 확인한다.
   - `"length"`이면 JSON이 중간에 잘린 것이므로 파싱을 시도하지 않고 `max_tokens`를 한 단계 올려(`768 → 1024`) **1회 재시도**한다.
3. 텍스트 정제 및 추출:
   - `<think>...</think>` 추론 블록이 섞여 있으면 먼저 제거한다.
   - 마크다운 코드 펜스(```` ```json ... ``` ````)를 벗긴다.
   - 단순 첫 `{`~마지막 `}` 슬라이스 대신 **balanced brace 스캐너**로 최상위 JSON 객체를 추출한다(문자열 리터럴 내부의 `{`/`}` 무시).
4. `JSON.parse` → **Zod** 스키마 검증 → 도메인 불변성 검증(태그 별칭 정규화, `tempId` 해석, 대상 ID 존재 여부, `expectRevision`, 비밀값 패턴 미혼입).
5. 파싱·검증 실패 시 오류 메시지를 user 메시지에 붙여 `temperature: 0`으로 **1회만 재시도**한다.
6. 두 번째도 실패하면 원문을 `raw.jsonl`에 `status: "patch_pending"`으로 기록하고 중단한다. 절대 추측해 노드를 변경하지 않는다. 보류 건은 `memo retry`로 재처리한다.

## 3. 로컬 결정적 리트리버 (M1~M2, 0토큰)

`(B) 패치 생성`에 전체 노드를 직렬화해 보내는 것은 금지한다. M1~M2에서는 임베딩 없이 로컬에서 Top-K(최대 12개) 관련 노드를 추린다.

1. **후보 점수 합산** (대상: `status !== "archived"` 노드):
   - 확정 입력과 노드 `content`의 토큰/2-gram(한국어 공백 분리 + 조사 축약 + 2글자 바이그램) 겹침 점수
   - 입력에 등장한 태그 공식명 및 `aliases` 일치 가산점
   - 최근 수정 노드 상위 3개 기본 포함 (직전 맥락 이어쓰기 대응)
   - 마감 임박 `open` 노드 상위 3개 기본 포함 ("그거 끝냈어" 등 후속 업데이트 대응)
2. **1줄 압축 직렬화** (노드당 ~25토큰, 12개 합산 ~300토큰):
   ```text
   memo_082 | rev:2 | open | task | tags:계정정보,급한일 | due:2026-12-05T15:00+09:00 | AWS 권한 이관 절차 정리
   ```

## 4. 토큰 전략 및 읽기 캐시

| 단계 | 입력으로 보내는 것 | 출력 |
| :--- | :--- | :--- |
| `(A)` 모호함 검사 | 마스킹된 원문 + 오늘 날짜/요일 + 태그 사전(공식명만) + 최근 노드 제목 3개 | 질문 JSON (최대 2문항) |
| `(B)` 패치 생성 | 마스킹된 원문 + 선택적 `[질문-답변]` + 오늘 날짜/요일 + 관련 노드 1줄 요약 Top 10~15 + 태그 사전(공식명+별칭) | 패치 JSON (300토큰 이하 목표) |
| `(V)` 기본 뷰 | LLM 미호출 | 결정적 표/체크리스트 (0토큰) |
| `(C)` AI 브리핑 | 선택 태그 + 활성 노드 전체 필드(최대 30개 상한, 초과 시 마감 임박·최근 수정 우선 + 생략 건수 표기) | 사람용 마크다운 (800토큰 이하 목표) |

- **AI 브리핑 캐시 키**: `sha256(JSON.stringify({ tags: sortedTags, nodes: activeNodes.map(n => [n.id, n.revision]), promptVersion }))`.
- 포함 노드 중 하나라도 수정되거나 태그 구성이 바뀌면 캐시가 자동 무효화된다.

## 5. 저장소 내구성, 트랜잭션, 동시성

- **원자적 쓰기 (Atomic Write)**: `data/graph.json`과 `data/vault.json`은 절대 직접 덮어쓰지 않는다. 같은 디렉터리에 `<file>.tmp.<pid>` 작성 → `fsync` → `rename`으로 교체한다.
- **프로세스 락**: 쓰기 시작 시 `data/.write.lock`을 획득(만료 시간 포함)해 CLI/웹 API 동시 쓰기를 직렬화한다.
- **배치 트랜잭션 (All-or-Nothing)**: 패치 배열 `[add, update, tag, link]` 중 단 하나라도 검증·리비전 충돌이 나면 전체 배치를 거부하고 어떤 파일도 수정하지 않는다.
- **이중 낙관적 동시성**:
  - 노드 단위: `update`/`tag`의 `expectRevision === node.revision` 검사.
  - 그래프 단위: 패치 적용 시 `baseGraphRevision === graph.graphRevision` 검사(다중 탭에서 동시 `add` 또는 태그 사전 변경 시 Lost Update 방지).
- **결정적 리플레이 & Undo**: 승인된 모든 패치(실제 생성 ID로 확정된 상태)가 `data/patches.jsonl`에 append되므로, `graph.json`이 손상되거나 스키마를 마이그레이션할 때 **LLM 호출 0회로 100% 동일하게 재구축**할 수 있다. 직전 패치 취소(`memo undo`) 역시 역연산 패치를 `patches.jsonl`에 추가하는 방식으로 안전하게 처리한다.

## 6. 실패 처리

| 실패 유형 | 처리 |
| :--- | :--- |
| 게이트웨이 503 / 네트워크 오류 | 지수 백오프 1회 재시도 → 실패 시 원문을 `patch_pending`으로 보존 (`memo retry`로 재시도) |
| 18초 타임아웃 (`GATEWAY_REQUEST_ABORTED`) | `reasoning_effort: "none"` 유지 + 입력 노드 수 축소(12→6) 후 1회 재시도 → 실패 시 보류 |
| 출력 잘림 (`finish_reason === "length"`) | `max_tokens` 상향(예: `768 → 1024`)하여 1회 재시도 → 실패 시 보류 |
| 언어 가드 거부 (`GATEWAY_OUTPUT_LANGUAGE_REJECTED`) | AI 렌더에서 `x-output-language: any`로 1회 폴백 재시도 |
| JSON 파싱 / Zod 스키마 검증 실패 | 오류 내역을 붙여 `temperature: 0` 1회 재시도 → 실패 시 `patch_pending` 보류 |
| 도메인 검증 실패(존재하지 않는 ID, 비밀값 누락 등) | 패치 거부, 원문 보존 (`aliases` 변형은 오류가 아닌 자동 정규화로 흡수) |
| 낙관적 동시성 충돌 (`revision`/`graphRevision` 불일치) | 적용 중단, 최신 `graph.json` 재조회 후 diff 재생성하여 사용자 재확인 요청 |

## 7. 보안 경계 및 Pre-LLM 마스킹

- `GATEWAY_SECRET`은 서버/CLI 환경 변수에서만 읽는다. M2 웹 UI에서는 반드시 로컬 BFF API를 경유하며 브라우저 번들에 포함하지 않는다.
- `memo/.gitignore`에 `data/`와 `.env*`를 고정해 개인 메모와 `data/vault.json`이 모노레포 Git에 커밋·푸시되는 사고를 원천 차단한다.
- **Pre-LLM 마스킹 규칙**:
  1. 명시 구분자 `||비밀값||` 또는 `--sensitive` 입력은 무조건 볼트로 격리.
  2. 고신뢰 비밀 패턴(API 키 프리픽스 `sk-`, `ghp_`, `AKIA`, JWT, `password=/pw:` 뒤 토큰 등)을 자동 탐지해 `@secret_N`으로 치환.
  3. 치환 전 원문은 `data/vault.json`에만 저장하고, `raw.jsonl`·`graph.json`·LLM 요청 어디에도 평문 비밀값을 남기지 않는다.
  4. LLM 응답이 `@secret_N`을 변조·누락하거나 새 비밀값 패턴을 포함하면 패치 검증 단계에서 차단한다.

## 8. 모듈 경계 (M1 CLI → M2 웹 BFF 재사용)

런타임은 모노레포 기준에 맞춰 **Bun + TypeScript + Zod + Biome**을 사용한다.

```text
memo/
├── src/
│   ├── core/               # 순수 도메인/서비스 모듈 (CLI·웹 공용)
│   │   ├── schemas.ts      # Zod 스키마 (Event, Node, Patch, Vault, Clarify)
│   │   ├── masker.ts       # Pre-LLM 로컬 마스커 & vault 연동
│   │   ├── store.ts        # atomic write, lockfile, raw/patches/graph/vault I/O, replay
│   │   ├── retriever.ts    # 로컬 결정적 Top-K 관련 노드 검색 & find
│   │   ├── gateway.ts      # reportist-ai-gateway 클라이언트 + JSON 추출 + 재시도
│   │   ├── clarify.ts      # 로컬 휴리스틱 + (A) 질문 호출
│   │   ├── patcher.ts      # (B) 패치 생성, 별칭 정규화, tempId 해석, diff, 트랜잭션 적용
│   │   └── renderer.ts     # (V) 결정적 기본 뷰 + (C) 온디맨드 AI 브리핑 & 캐시
│   ├── cli/                # M1 CLI 진입점 (add, view, find, done, edit, retry, secret, undo, replay)
│   └── server/             # M2 로컬 BFF API (Elysia, GATEWAY_SECRET 서버 보관) + 웹 UI 연동
├── tests/                  # 핵심 불변성·마스커·파서·리트리버·트랜잭션·리플레이 단위 테스트
└── data/                   # .gitignore 대상 (raw.jsonl, patches.jsonl, graph.json, vault.json)
```
