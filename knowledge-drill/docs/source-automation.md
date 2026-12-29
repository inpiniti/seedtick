# 지식 원천과 자동 전파 (Source Automation)

> Knowledge Drill의 지식은 어디에서 오고, 원천 저장소가 바뀌면 어떻게 다시 반영할 수 있는지 정리한 분석·운영 문서예요.
> 2026-12-29 기준이며, **A안(서버 내장 주기 확인)** 은 실제로 구현되어 있고 **B안(GitHub Actions.cron)**·**C안(Webhook)** 은 설계와 예시만 담았어요.

---

## 1. 한눈에 보기

| 질문 | 답 |
| :--- | :--- |
| 지식 원천은 어디에 있나요? | GitHub 공개 레포 **10개**(`pipeline/src/registry.ts`의 `SOURCE_REGISTRY`) + 손으로 쓴 큐레이션 카드 **94개**(`server/src/seed/atoms-*.ts`) |
| 무엇이 저장소에 커밋되나요? | `kb/atoms.jsonl.gz`(시드), `kb/domains/*.md`(백과), `kb/audit/*`(감사), `kb/sources-state.json`(원천 기준선) |
| 무엇이 커밋되지 않나요? | `data/drill.sqlite`(런타임 DB, `.gitignore`), `data/repos`(원문 미러) |
| 서버는 어떻게 채워지나요? | 부팅 시 `seedAll()`이 `kb/atoms.jsonl.gz`를 SQLite로 시드하고, `kb/sources-state.json`의 commit SHA를 기준선으로 기록 |
| 원천이 바뀌면 지금은? | 기본 **24시간마다** 서버가 각 레포의 `head` commit SHA를 확인하고, 기준선과 다른 소스만 다시 수집 |
| 자동 수집 결과는 커밋되나요? | 아니요. 서버 런타임 DB(`/data/drill.sqlite`)와 UI/API에만 반영돼요. Git 산출물(`kb/`)까지 갱신하려면 B안 워크플로우가 필요해요 |

---

## 2. 지식 원천 지도

### 2-1. GitHub 레포 10개 (`SOURCE_REGISTRY`)

| # | 소스 ID | Tier | 기본 브랜치 | 도메인 | 추출 방식 | 현재 카드 수 |
| :-: | :--- | :-: | :--- | :--- | :--- | ---: |
| 1 | `huihut/interview` | A | `master` | `01-cs-os-architecture` | 섹션 | 29 |
| 2 | `leonardomso/33-js-concepts` | A | `master` | `05-javascript-typescript` | 섹션 | 528 |
| 3 | `yangshun/front-end-interview-handbook` | A | `main` | `06-frontend-browser-web` | 섹션 | 77 |
| 4 | `Chalarangelo/30-seconds-of-code` | A | `master` | `09-software-design-patterns` | 섹션 | 476 |
| 5 | `freeCodeCamp/freeCodeCamp` | A | `main` | `06-frontend-browser-web` | fcc(블록당 2개) | 478 |
| 6 | `florinpop17/app-ideas` | A | `master` | `07-backend-distributed-systems` | 문서 요구사항 | 77 |
| 7 | `papers-we-love/papers-we-love` | B | `main` | `11-classic-cs-papers` | 섹션 | 15 |
| 8 | `trimstray/the-book-of-secret-knowledge` | B | `master` | `10-linux-shell-devops` | 섹션 | 1 |
| 9 | `sindresorhus/awesome` | C | `main` | — | 섹션(대부분 Gatekeeper 제외) | 0 |
| 10 | `DopplerHQ/awesome-interview-questions` | C | `master` | — | 섹션(대부분 Gatekeeper 제외) | 0 |

- 각 소스의 `include`/`exclude`/`priorityPrefixes`/`maxDocs`/`extractMode`가 수집 범위를 결정해요.
- `huihut/interview`는 원문이 중국어(`zh`)라 카드 언어도 `zh`로 유지돼요.
- `sindresorhus/awesome`·`DopplerHQ/awesome-interview-questions`의 0개는 버그가 아니라 "링크·툴 디렉터리는 지식이 아니다"라는 Gatekeeper 정책의 결과예요. 제외 사유는 `dropped_items`와 `kb/audit/`에 남아요.

### 2-2. 큐레이션 시드 (`server/src/seed/atoms-*.ts`)

GitHub에 없는 핵심 개념은 도메인별 TypeScript 파일에 손으로 작성된 카드 94개로 보완해요. 이 카드들은 `quality: "curated"`로 표시되고 `sourceCount`가 0일 수 있어요.

### 2-3. 합계

- 원자 카드 **1,775개** = 큐레이션 94 + 수집 1,681 (시드 파일 `kb/atoms.jsonl.gz`, gzip JSONL, 약 1.9MB)
- 도메인 백과 **11개** (`kb/domains/*.md`)
- 수집 문서 1,049개, 섹션 커버리지 약 42.7%, 노이즈 2,560건은 사유와 함께 감사 기록

---

## 3. 데이터 흐름

```mermaid
flowchart LR
    subgraph UP["원천 (GitHub 10 repos)"]
        R1["default branch<br/>head commit SHA"]
    end

    subgraph ING["수집 파이프라인 (pipeline/src)"]
        G["github.ts<br/>tree + raw markdown"]
        EX["extractor.ts<br/>섹션 → 카드 후보"]
        GK["gatekeeper<br/>링크·툴·노이즈 제외"]
        MD["dedup + upsertAtom<br/>기존 카드와 병합"]
    end

    subgraph DB["SQLite (data/drill.sqlite 또는 /data)"]
        D1["raw_documents · source_outlines"]
        D2["atoms"]
        D3["sources.last_commit_sha"]
        D4["dropped_items · ingest_jobs"]
    end

    subgraph OUT["커밋 산출물 (kb/)"]
        O1["atoms.jsonl.gz"]
        O2["domains/*.md"]
        O3["sources-state.json"]
        O4["audit/*"]
    end

    R1 --> G --> GK --> EX --> MD --> D2
    G --> D1
    GK --> D4
    MD --> D3
    D2 --> O1
    D2 --> O2
    D3 --> O3
    D4 --> O4
    O1 -->|"서버 부팅 seedAll()"| D2
    O3 -->|"기준선 적용"| D3
```

### 3-1. 수집 한 번의 흐름 (`bun run ingest --source=...` 또는 API)

1. `fetchRepoTree` → sparse 경로 기준으로 마크다운 후보 수집, `selectDocumentPaths`가 우선순위대로 `maxDocs`개 선택
2. `fetchRawMarkdown` → 기존 `raw_documents.content_hash`와 같으면 스킵(캐시)
3. Gatekeeper 3단계 → 버린 항목은 `dropped_items`에 사유 기록
4. `extractAtomsFromDocument` → 섹션을 카드 후보로 변환
5. `upsertAtom` → 같은 주제의 기존 카드가 있으면 필드를 병합하고 `sources` 배열에 근거를 추가
6. `sources.last_commit_sha`·`last_synced_at` 갱신, `ingest_jobs`에 진행 기록

### 3-2. 저장소에 남기는 산출물 (`bun run export`)

- `kb/atoms.jsonl.gz` — DB의 카드 전체 덤프
- `kb/domains/*.md` — 사람이 읽는 도메인 백과
- `kb/audit/*` — 소스별 수집·제외 리포트
- **`kb/sources-state.json`** — 소스별 `commitSha`·`syncedAt` 스냅샷 (이번에 추가). 배포 서버가 "시드가 어느 시점 원천으로 만들어졌는지"를 알 수 있게 해요.

### 3-3. 서버 부팅 시 (`server/src/index.ts`)

```text
registerSources()            # registry → sources 테이블 upsert
applySourceStateSnapshot()   # kb/sources-state.json의 commitSha를 DB 빈칸에만 기록
seedAll()                    # kb/atoms.jsonl.gz를 마커 비교 후 필요 시 시드
startAutoSync()              # 주기 원천 확인 타이머 시작 (기본 24h)
```

`seedAll()`은 `seed_marker_v1` 마커로 "같은 시드 파일을 이미 넣었는지"를 비교해요. 즉 **`kb/atoms.jsonl.gz`와 큐레이션 해시가 바뀐 새 배포에서만** 다시 시드돼요.

---

## 4. 원천이 바뀌면 생기는 일 — 현재 빈틈

자동화를 설계하기 전에 알아 둬야 할 현재 동작의 한계예요.

1. **시드 시점과 원천의 연결 고리가 없었음**
   이전에는 DB의 `sources.last_commit_sha`가 비어 있어서 "원천이 바뀌었는지" 판단할 기준이 없었어요. → `kb/sources-state.json` 기준선으로 보완했어요.
2. **카드 병합은 더하기만 하고 빼지 않음**
   `upsertAtom`은 새 근거를 추가하고 내용을 병합하지만, **원문 섹션이 사라졌을 때 해당 카드를 삭제(prune)하지 않아요.** 상위 원천에서 문서가 삭제돼도 기존 카드는 남아요.
3. **강제 재수집도 고아 카드를 지우지 않음**
   `force: true`는 문서 해시 캐시를 무시하고 다시 받지만, 원천에서 없어진 카드를 정리하지는 않아요.
4. **배포는 시드 해시가 바뀔 때만 다시 시드**
   원천 레포가 바뀌어도 `kb/atoms.jsonl.gz`가 그대로면 다음 배포에서도 카드 내용은 그대로예요.
5. **수집은 GitHub API 호출을 많이 씀**
   토큰 없이 시간당 60회 제한이라 주기적으로 전체 재수집을 돌리기엔 부족해요. 그래서 주기 확인은 "head SHA만 10회"로 가볍게 하고, **바뀐 소스만** 수집하는 전략이 필요해요.

---

## 5. 자동 전파 3가지 옵션

| 옵션 | 방식 | 장점 | 단점 | 상태 |
| :--- | :--- | :--- | :--- | :--- |
| **A. 서버 내장 주기 확인** | 부팅 후 N시간마다 head SHA 확인 → 바뀐 소스만 수집 | 추가 인프라 0, 배포만 하면 동작, 런타임 DB에 즉시 반영 | 런타임 DB만 갱신(커밋 산출물은 그대로), 서버가 떠 있을 때만 동작 | ✅ 구현됨 |
| **B. GitHub Actions 예약 실행** | cron으로 `ingest:all` + `export` 실행 후 `kb/` 변경을 커밋/PR | 저장소 산출물(`kb/`)까지 자동 갱신, 오프라인에서도 동작, 무료 | 커밋 산출물이 바뀌어야 배포 재시드, Actions 분·토큰 사용 | 📄 문서화 |
| **C. GitHub Webhook** | 레포 push 이벤트를 서버 엔드포인트가 수신해 해당 소스만 수집 | 실시간에 가까운 반영, API 호출 최소 | 공개 HTTPS 엔드포인트, 서명 검증·레포별 매핑 필요, 10개 레포에 각각 등록 | 📄 문서화 |

**권장 조합**

- 지금처럼 단일 Railway 서버만 쓴다면 **A안**만으로 충분해요. 사용자는 설정 화면에서 "원천 업데이트 확인"을 눌러 즉시 점검할 수도 있어요.
- 카드 원문을 PR로 리뷰하고 저장소 산출물로 남기고 싶다면 **B안**을 추가하세요. A와 B는 서로 충돌하지 않아요(B가 `kb/sources-state.json`을 갱신하면 다음 배포의 기준선이 최신이 됨).
- 실시간성이 꼭 필요하고 서버가 상시 공개돼 있을 때만 **C안**을 고려하세요.

---

## 6. A안 구현 상세 (서버 내장 자동 동기화)

### 6-1. 환경변수 (`server/src/config.ts`)

| 변수 | 기본값 | 설명 |
| :--- | :--- | :--- |
| `KD_AUTO_SYNC_HOURS` | `24` | 원천 head SHA 확인 주기(시간). `0`이면 주기 확인 꺼짐 |
| `KD_AUTO_SYNC_BOOT_DELAY_MS` | `30000` | 부팅 직후 첫 확인까지 대기(ms). 시드·서버 기동이 끝난 뒤 가볍게 시작 |
| `GITHUB_TOKEN` | 없음 | 있으면 API 제한이 시간당 5,000회로 올라감(10개 확인에는 토큰 없이도 충분하지만 수집 시 강력 권장) |

### 6-2. 변경 감지 규칙 (`server/src/services/source-sync.ts`)

`classifySourceHead(저장된 기준선, 원격 head)` 결과는 4가지예요.

| 결과 | 조건 | 동작 |
| :--- | :--- | :--- |
| `unknown` | 원격 head를 확인하지 못함(네트워크/제한) | 상태만 `error`로 기록, 기준선 유지 |
| `baseline` | DB에 기준선이 없음 | 현재 head를 기준선으로 **기록만** 하고 수집은 하지 않음 |
| `up-to-date` | 기준선 == head | 아무것도 안 함 |
| `changed` | 기준선 != head | 해당 소스를 `ingestSource()`로 다시 수집 |

- 한 소스를 수집 중이면 그 소스는 건너뛰고, 자동 확인 전체가 겹치지 않도록 `checking` 잠금을 둬요.
- 타이머는 `unref()`되어 서버 종료를 막지 않아요. 종료 시 `stopAutoSync()`로 정리해요.
- 수동 API 호출(`POST /api/sources/:id/sync`, `POST /api/sources/sync-all`)과 같은 `activeSyncs` 잠금을 공유해 동시 수집을 막아요.

### 6-3. 시드 기준선 (`kb/sources-state.json`)

```json
{
  "generatedAt": "2026-12-29T00:00:00.000Z",
  "sources": {
    "leonardomso/33-js-concepts": {
      "commitSha": "<export 시점의 마지막 수집 commit>",
      "syncedAt": "2026-12-08T00:00:00.000Z"
    }
  }
}
```

- `bun run export`가 DB의 `sources.last_commit_sha`를 읽어 자동으로 함께 써요.
- 서버 부팅 시 `applySourceStateSnapshot()`이 **DB에 기준선이 비어 있는 소스에만** 이 값을 채워요. 나중에 DB가 이미 최신 SHA를 가지고 있으면 덮어쓰지 않아요.
- 최초 배포에서 모든 소스가 `baseline`로 기록되면, 그다음 확인부터 실제 변경 여부를 비교할 수 있어요.

### 6-4. API·UI

| 경로 | 설명 |
| :--- | :--- |
| `GET /api/sources` | 기존 응답에 `autoSync` 객체 추가: `enabled`, `intervalHours`, `running`, `lastCheckAt`, `nextCheckAt`, `lastCheck[]`(`{ id, state, headSha, detail? }`), `lastSyncedAt`, `lastError` |
| `POST /api/sources/check-updates` | 즉시 확인 시작(이미 확인 중이면 409). 바뀐 소스만 수집 |
| 설정 → 지식 소스 수집 | 자동 확인 주기·마지막 확인·최근 결과(변경 반영/최신/실패 개수) 표시와 "원천 업데이트 확인" 버튼 |

---

## 7. B안: GitHub Actions 예약 실행 (설계 + 예시)

저장소 산출물(`kb/`)까지 자동으로 갱신하고 싶을 때 추가하는 워크플로우예요. `export` 후 diff가 있으면 커밋하고, 커밋 산출물이 바뀌면 배포 시 `seedAll()`이 다시 시드해요.

```yaml
# .github/workflows/knowledge-drill-ingest.yml (예시 — 아직 추가되지 않음)
name: knowledge-drill-ingest

on:
  schedule:
    - cron: '0 18 * * 0' # 매주 일요일 03:00 KST
  workflow_dispatch:

permissions:
  contents: write

jobs:
  ingest:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: knowledge-drill
    env:
      GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
      KD_DB_PATH: ${{ github.workspace }}/knowledge-drill/data/drill.sqlite
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: bun run seed
      - run: bun run ingest:all
      - run: bun run audit
      - run: bun run export
      - name: kb 변경 커밋
        run: |
          git config user.name "knowledge-drill-bot"
          git config user.email "bot@users.noreply.github.com"
          git add kb/
          git diff --cached --quiet || git commit -m "chore(knowledge-drill): 원천 수집 산출물 갱신"
          git push
```

- 원천이 그대로면 `ingest:all`이 문서 해시로 대부분 스킵되고, `export` 결과도 같아 커밋이 생기지 않아요.
- 기본 `GITHUB_TOKEN`으로 공개 레포를 읽을 수 있고 API 제한도 충분해요.
- 커밋 대신 PR을 열어 사람이 카드 변경을 리뷰하는 방식으로 바꿀 수도 있어요.
- `data/`는 `.gitignore` 대상이므로 산출물은 오직 `kb/`만 커밋해요.

---

## 8. C안: GitHub Webhook (설계만)

- 서버에 `POST /api/webhooks/github` 같은 공개 엔드포인트를 만들고, GitHub의 `X-Hub-Signature-256`(HMAC-SHA256)을 `GITHUB_WEBHOOK_SECRET`으로 검증해요.
- `push` 이벤트의 `repository.full_name`을 `SOURCE_REGISTRY`의 `repo`와 매핑해 해당 소스만 `syncSourceInBackground`로 수집해요.
- 레포 10곳에 각각 웹훅을 등록해야 하고, Railway 서버가 sleep 상태면 응답이 늦을 수 있어요.
- 보안상 서명 검증과 레포 화이트리스트 없이 열지 마세요. 이번 작업에서는 구현하지 않았어요.

---

## 9. 운영 체크리스트

1. **기준선 만들기**: 원천을 최신으로 한 번 수집한 뒤 `bun run export` → `kb/sources-state.json`이 갱신되고 함께 커밋돼요.
2. **토큰 설정**: 서버 환경에 `GITHUB_TOKEN`을 넣으면 수집 중 403 제한을 크게 줄여요.
3. **주기 조정**: `KD_AUTO_SYNC_HOURS=12`처럼 바꾸면 더 자주 확인해요. 테스트/스모크에서는 `0`으로 꺼요.
4. **확인 결과 보기**: 설정 화면의 자동 동기화 바 또는 `GET /api/sources`의 `autoSync.lastCheck`에서 소스별 `baseline`·`up-to-date`·`changed`·`synced`·`error`를 확인해요.
5. **변경이 반영되지 않을 때**:
   - `autoSync.lastCheck`에 `error`가 있으면 GitHub API 제한/네트워크를 확인해요.
   - `upsertAtom`이 기존 카드를 병합만 하므로, 원천에서 삭제된 카드는 자동으로 사라지지 않아요. 필요하면 해당 카드를 수동 정리하거나 향후 prune 기능을 추가해야 해요.
   - 저장소 산출물까지 갱신하려면 B안 워크플로우를 돌린 뒤 배포하세요.

---

## 10. 관련 파일

| 역할 | 경로 |
| :--- | :--- |
| 원천 정의 | `pipeline/src/registry.ts` |
| 수집·병합 | `pipeline/src/ingest.ts`, `pipeline/src/extractor.ts`, `pipeline/src/github.ts` |
| 산출물 export | `pipeline/src/export.ts` |
| 자동 동기화 | `server/src/services/source-sync.ts`, `server/src/services/source-sync.test.ts` |
| 부팅·설정 | `server/src/index.ts`, `server/src/config.ts` |
| 소스 API | `server/src/app.ts` |
| 큐레이션 시드 | `server/src/seed/atoms-*.ts`, `server/src/seed/index.ts` |
| 기준선 스냅샷 | `kb/sources-state.json` (export 시 생성) |
| 화면 | `web/src/pages/SettingsPage.tsx`, `web/src/pages/ReadPage.tsx`, `web/src/pages/ArticlePage.tsx` |
