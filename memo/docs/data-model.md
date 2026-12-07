# 데이터 모델 — 저장소 파일과 JSON 스키마

저장소는 "사람이 읽는 문서"가 아니라 기계가 읽는 구조화 데이터다. 로컬 파일 4개(+ 선택 캐시 1개)로 구성하며 `data/` 전체는 `.gitignore` 대상이다.

| 파일 | 성격 | 역할 |
| :--- | :--- | :--- |
| `data/raw.jsonl` | append-only | 마스킹된 원문 입력과 질문-답변 기록, 처리 상태(`applied`/`patch_pending`) |
| `data/patches.jsonl` | append-only | 사용자가 승인한 확정 패치 이력 (LLM 호출 0회 결정적 리플레이·Undo 근거) |
| `data/graph.json` | atomic snapshot | `patches.jsonl`의 최신 프로젝션. 단일 진실 공급원(SSOT) |
| `data/vault.json` | local-only secret | `@secret_N` 별칭과 실제 비밀값 매핑 (LLM·`raw.jsonl`·`graph.json` 격리) |
| `data/render-cache.json` | ephemeral cache | 온디맨드 AI 브리핑 캐시 (삭제해도 무방) |

---

## 1. 원문 이벤트 로그 (`data/raw.jsonl`, append-only)

한 줄에 JSON 1개. 기존 줄은 수정·삭제하지 않는다. 상태 변경(예: `patch_pending → applied`)은 새 이벤트 줄로 추가한다.
비밀값이 감지된 경우 저장 전 로컬 마스커가 `@secret_N`으로 치환한 텍스트만 기록한다.

```json
{
  "eventId": "evt_001",
  "type": "raw_input",
  "maskedText": "김팀장님 계정 @secret_001 그거 내일까지 넘겨주기",
  "secretRefs": ["secret_001"],
  "clarifySkipped": false,
  "clarifyQA": [
    { "id": "q_1", "topic": "계정 종류", "question": "어떤 계정을 이관하셔야 하나요?", "answer": "AWS 루트 계정" },
    { "id": "q_2", "topic": "마감 시간", "question": "내일 몇 시까지 완료해야 하나요?", "answer": "오후 3시" }
  ],
  "status": "applied",
  "idempotencyKey": "idem_20261204_001",
  "createdAt": "2026-12-04T15:00:00+09:00"
}
```

- `status`: `"applied" | "patch_pending" | "cancelled"`
- `clarifyQA`를 별도 LLM 호출로 다시 문장화하지 않고, 패치 단계에 그대로 구조화해 넘긴다.

---

## 2. 패치 적용 이력 (`data/patches.jsonl`, append-only)

사용자가 승인했거나 수동 명령(`done`, `edit`, `undo`)으로 생성된 **확정 패치**(임시 ID `$new_N`이 실제 ID로 치환 완료된 상태)를 기록한다.

```json
{
  "patchId": "pat_001",
  "eventId": "evt_001",
  "source": "ai",
  "idempotencyKey": "idem_20261204_001",
  "baseGraphRevision": 11,
  "resultingGraphRevision": 12,
  "approvedNewTags": [],
  "ops": [
    {
      "op": "add",
      "id": "memo_104",
      "node": {
        "kind": "task",
        "status": "open",
        "content": "김팀장님께 AWS 루트 계정(@secret_001) 권한을 이관하고 보고",
        "deadline": "2026-12-05T15:00:00+09:00",
        "tags": ["남은 할일", "급한일", "계정정보"],
        "sensitive": true
      }
    },
    {
      "op": "link",
      "from": "memo_104",
      "to": "memo_082",
      "type": "references"
    }
  ],
  "revertedPatchId": null,
  "appliedAt": "2026-12-04T15:01:00+09:00"
}
```

- `source`: `"ai" | "manual" | "undo"`
- `memo replay`는 `patches.jsonl`을 처음부터 순차 재생해 `graph.json`을 **LLM 호출 0회로 100% 동일하게 재구축**한다.
- 동일 `idempotencyKey`가 이미 적용되어 있으면 중복 적용하지 않고 기존 결과를 반환한다.

---

## 3. 노드 그래프 (`data/graph.json`, SSOT 프로젝션)

```json
{
  "schemaVersion": 1,
  "graphRevision": 12,
  "nextNodeSeq": 105,
  "tags": {
    "남은 할일": { "aliases": ["할일", "todo", "남은할일"], "description": "미완료 작업" },
    "급한일": { "aliases": ["urgent", "긴급"], "description": "기한이 임박한 작업" },
    "계정정보": { "aliases": ["계정", "권한"], "description": "계정/권한 관련. 민감" }
  },
  "nodes": {
    "memo_104": {
      "id": "memo_104",
      "kind": "task",
      "status": "open",
      "content": "김팀장님께 AWS 루트 계정(@secret_001) 권한을 이관하고 보고",
      "deadline": "2026-12-05T15:00:00+09:00",
      "tags": ["남은 할일", "급한일", "계정정보"],
      "sensitive": true,
      "relations": [
        { "target": "memo_082", "type": "references" }
      ],
      "sourceEventIds": ["evt_001"],
      "revision": 1,
      "createdAt": "2026-12-04T15:01:00+09:00",
      "updatedAt": "2026-12-04T15:01:00+09:00"
    }
  }
}
```

### 설계 규칙

| 필드 / 규칙 | 이유 |
| :--- | :--- |
| 노드 1개 + `tags` 배열 | 같은 내용을 여러 태그에 복사 저장하면 수정 시 데이터가 꼬인다 |
| `kind`: `"task" \| "note" \| "credential"` | 할일과 단순 기록·계정정보를 구분해 불필요한 기한 질문을 막고 기본 뷰를 깔끔하게 표시 |
| `status`: `"open" \| "done" \| "archived"` | 완료 체크와 소프트 삭제를 명시적으로 표현(`delete` op 없음) |
| `content` 자체에 `@secret_N`만 저장 | 평문 `content`와 `maskedContent`를 같이 두면 한 번의 버그로 평문이 LLM에 유출될 수 있어 구조적으로 차단 |
| `graphRevision` + 노드 `revision` | 다중 탭 동시 `add`/태그 사전 수정과 노드 동시 수정을 모두 충돌 감지 |
| `createdAt` + `updatedAt` | 정렬·리트리버·감사 추적 기준 |
| `relations[].type` | 방향과 의미(`references \| follows_up \| duplicates`)가 있는 관계. MVP는 빈 배열 허용 |
| 태그 사전 `aliases` | LLM이나 사용자가 유사 표현을 써도 공식 태그로 자동 정규화 |

---

## 4. 로컬 시크릿 볼트 (`data/vault.json`, LLM·Git 격리)

```json
{
  "schemaVersion": 1,
  "nextSecretSeq": 2,
  "secrets": {
    "secret_001": {
      "ref": "@secret_001",
      "label": "김팀장님 계정 비밀번호",
      "value": "root-pw-1234",
      "createdAt": "2026-12-04T15:00:00+09:00"
    }
  }
}
```

- `vault.json`은 `masker.ts`와 명시적 로컬 조회 명령(`memo secret @secret_001`, M2 UI 개별 확인 API)에서만 읽는다.
- 게이트웨이 클라이언트(`gateway.ts`)는 `vault.json`에 접근 경로 자체가 없도록 모듈 의존성을 끊는다.

---

## 5. 질문 JSON (AI → UI, `(A)` 단계)

```json
{
  "status": "need_clarification",
  "questions": [
    {
      "id": "q_1",
      "topic": "계정 종류",
      "question": "어떤 계정을 이관하셔야 하나요?",
      "options": ["AWS 루트 계정", "구글 워크스페이스 관리자", "기타 (직접 입력)"],
      "allowFreeText": true
    },
    {
      "id": "q_2",
      "topic": "마감 시간",
      "question": "내일(12/05) 몇 시까지 완료해야 하나요?",
      "options": ["오전 10시", "오후 3시", "오후 6시", "시간 무관", "기타 (직접 입력)"],
      "allowFreeText": true
    }
  ]
}
```

- 명확하거나 단순 기록(`note`)이면 `{"status":"clear"}`를 반환한다.
- 질문은 **최대 2개**, **최대 1라운드**로 제한한다.

---

## 6. 패치 JSON (AI → 서비스, `(B)` 단계)

```json
{
  "status": "ok",
  "patches": [
    {
      "op": "add",
      "tempId": "$new_1",
      "node": {
        "kind": "task",
        "status": "open",
        "content": "김팀장님께 AWS 루트 계정(@secret_001) 권한을 이관하고 보고",
        "deadline": "2026-12-05T15:00:00+09:00",
        "tags": ["남은 할일", "급한일", "계정정보"],
        "sensitive": true
      }
    },
    {
      "op": "update",
      "id": "memo_082",
      "set": {
        "status": "done",
        "deadline": "2026-12-05T12:00:00+09:00"
      },
      "expectRevision": 2
    },
    {
      "op": "tag",
      "id": "memo_082",
      "add": ["급한일"],
      "remove": ["남은 할일"],
      "expectRevision": 2
    },
    {
      "op": "link",
      "from": "$new_1",
      "to": "memo_082",
      "type": "references"
    }
  ],
  "newTagSuggestions": ["권한이관"]
}
```

### 허용된 `op`

| `op` | 의미 | 필수 필드 | 제약 |
| :--- | :--- | :--- | :--- |
| `add` | 새 노드 생성 | `tempId` (`$new_N`), `node` | `tempId`는 배치 내 고유. 서비스가 실제 `memo_N` ID로 치환 |
| `update` | 기존 노드 필드 수정 | `id`, `set`, `expectRevision` | `set` 허용 키: `content`, `deadline`, `status`, `kind`, `sensitive` (`tags` 직접 수정 금지) |
| `tag` | 태그 추가/제거 | `id`, `add`, `remove`, `expectRevision` | 배열 중복 제거, `aliases` 자동 정규화 |
| `link` | 노드 간 관계 추가 | `from`, `to`, `type` | `from`/`to`는 기존 노드 ID 또는 같은 배치의 `$new_N`. 자기 참조(`from === to`) 금지 |

- `delete`는 두지 않는다. 삭제가 필요하면 `update`로 `status: "archived"`를 설정한다.
- 같은 배치에서 한 노드에 `update`와 `tag`를 함께 적용할 때는 둘 다 **적용 전 동일 `expectRevision`**을 기준으로 검증하고, 배치 커밋 시 노드의 `revision`을 `+1` 한 번만 증가시킨다.
- `newTagSuggestions`는 자동 반영하지 않고 diff 미리보기에서 사용자 승인 후 태그 사전에 추가한다.

---

## 7. 서비스 계층 정규화 및 검증 규칙

패치 적용 전 `src/core/patcher.ts`가 아래 순서로 검사한다(하나라도 실패하면 배치 전체 거부).

1. **Zod 구조 검증**: 모든 `op` enum, 필드 타입, ISO 8601 `deadline`(또는 `null`), `relation` type(`references | follows_up | duplicates`) 확인.
2. **태그 정규화**: 공백/해시(`#`) 제거 후 태그 사전의 공식명·`aliases`와 매칭해 공식 태그로 치환. 사전에 없고 `newTagSuggestions`에도 없는 태그는 거부.
3. **`tempId` 및 참조 검증**: `add.tempId` 중복 금지, `update`/`tag` 대상 `id` 존재 여부, `link`의 `from`/`to`가 기존 ID 또는 선언된 `tempId`인지 및 자기 참조 여부 확인.
4. **낙관적 동시성 검증**: `baseGraphRevision === graph.graphRevision` 및 모든 `update`/`tag`의 `expectRevision === node.revision` 확인.
5. **비밀값 유출 방지 검사**:
   - 입력에 포함됐던 `@secret_N` 토큰이 임의로 삭제·변조되지 않았는지 확인(경고/보존).
   - LLM 출력에 원문 비밀 패턴(`sk-`, `ghp_`, `AKIA`, JWT 등)이나 `vault.json`의 평문 값이 섞여 있지 않은지 검사.
6. **멱등성 확인**: `idempotencyKey`가 `patches.jsonl`에 이미 존재하면 중복 적용 차단.
