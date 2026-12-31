# 하이프 아카이브 (hype-archive)

유튜브 하이프(Hype) 리더보드를 **일별 스냅샷**으로 저장하고, 날짜별 순위 변동과 영상의 AI 분석 요약을 보여주는 서비스입니다.

- 왼쪽: 날짜별 순위 목록 (전체 Top 100 + 주제별 보드, 전일 대비 ▲▼·NEW 표시)
- 오른쪽: 선택한 영상의 상세 분석 요약 (핵심 요약 / 타임라인별 전개 / 하이프 인기 요인 / 키워드) + 원본 영상 링크
- 모바일: 목록 → 상세 스택 레이아웃, URL 쿼리(`?date=&board=&video=`)로 상태 공유

## 구조

수집·스케줄·Supabase 연결은 전부 **api-gateway**가 맡습니다. 이 프론트엔드는 공개 조회 API만 읽고, Supabase 키는 클라이언트에 없습니다.

| 부분 | 위치 | 설명 |
|---|---|---|
| 프론트엔드 | `hype-archive/` (Vite + React 19) | `GET /hype/dates`, `GET /hype/snapshot` 조회. 게이트웨이가 닿지 않으면 `src/demoData.ts`(실제 수집 데모본)로 폴백 |
| 수집 잡 | api-gateway `youtube.hypeLeaderboard` / `youtube.videoTranscript` | Playwright 없이 `ytInitialData` 파싱. 전체 Top 100은 "모두 보기" 플레이리스트 우선 |
| 일괄 수집 잡 | api-gateway `youtube.hypeCollectDaily` | 리더보드 수집 → 전용 Supabase 저장 → 요약 없는 영상에 AI 요약 생성까지 서버에서 수행 |
| 요약 백필 잡 | api-gateway `youtube.hypeSummarize` | 리더보드 재수집·스냅샷 쓰기 없이 `videos`의 `summary_core is null` 영상만 골라 AI 요약을 생성·업데이트 (`limit` 최대 200, `videoIds` 선택) |
| 스케줄러 | api-gateway 프로세스 내 타이머 | 매일 23:50 KST. `HYPE_DAILY_COLLECT=1`일 때만 켜짐 (서버가 잠든 경우 누락될 수 있어 외부 cron이 잡을 호출하는 방식도 가능) |
| DB | `supabase/schema.sql` | 전용 Supabase 프로젝트용 `videos` / `snapshots` / `snapshot_entries` |
| 유튜브 릴레이 | `api/relay.js` (Vercel 서버리스 함수) | HF Space에서 YouTube 직접 접속이 차단될 때 `GET/POST /api/relay?url=<원본 URL>`로 대신 받아옵니다. 호스트·경로를 유튜브 수집 경로로만 제한해요 |

요약은 원문을 복제하지 않고 구조화 분석으로 재가공합니다. 자료가 자막이면 `captions`, 자막 본문을 못 가져오면 설명란 기반 `description`으로 출처를 표기합니다.

## 시작하기

### 1) 프론트엔드만 보기 (데모)

```bash
cd hype-archive
npm install
npm run dev   # http://localhost:5188
```

데모 데이터는 2026-12-17에 실제로 수집한 스냅샷(전체 100 + 주제별 16개씩)입니다.

### 2) 전용 Supabase 만들고 api-gateway에 연결

1. Supabase에서 새 프로젝트를 만들어요.
2. SQL Editor에서 `supabase/schema.sql`을 통째로 실행해요.
   이미 예전에 적용한 프로젝트에서 `/hype/dates`가 403(`permission denied for table snapshots`, 코드 42501)을
   돌려주면 `supabase/grant_service_role.sql`을 한 번 실행해 service_role 권한을 보완해요.
3. api-gateway(HF Space Secrets 또는 로컬 `.env`)에 전용 접속 정보를 넣어요. 기존 `SUPABASE_URL`은 다른 서비스용이므로 덮어쓰지 말고 `HYPE_` 변수를 따로 넣는 것을 권장해요.

```bash
# api-gateway 환경변수
HYPE_SUPABASE_URL=https://your-project.supabase.co
HYPE_SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
HYPE_DAILY_COLLECT=1            # 매일 23:50 자동 수집 켜기 (선택)
HYPE_SUMMARY_LIMIT=20           # 1회 수집당 요약 생성 상한 (선택, 기본 20)
HYPE_LLM_MODEL=                 # 요약 모델 고정 (선택)
```

4. api-gateway를 배포/재시작하면 `/health`의 `hypeSupabaseConfigured`가 true가 되고, 프론트엔드는 데모 대신 실제 스냅샷을 읽어요.

프론트엔드에서 게이트웨이를 바꾸려면 `hype-archive/.env.local`에 `VITE_API_GATEWAY_URL`을 넣어요. (기본값은 운영 게이트웨이)

### 3) 수동 수집/트리거

```bash
cd hype-archive
API_GATEWAY_SECRET=... bun scripts/collect.mjs --dry-run   # 리더보드만 확인 (DB 쓰기 없음)
API_GATEWAY_SECRET=... bun scripts/collect.mjs             # 일괄 수집 잡 실행
API_GATEWAY_SECRET=... bun scripts/collect.mjs --summary-limit=5
API_GATEWAY_SECRET=... bun scripts/collect.mjs --summarize-only --summary-limit=50   # 요약 백필만 실행
```

외부 cron을 쓰려면 매일 23:50 KST에 아래를 호출하면 됩니다 (스케줄러와 중복 실행돼도 같은 날짜 스냅샷을 덮어쓰므로 안전해요).

```bash
curl -X POST https://younginpiniti-api-gateway.hf.space/jobs/youtube.hypeCollectDaily/execute \
  -H "Authorization: Bearer $API_GATEWAY_SECRET" -H 'Content-Type: application/json' -d '{"input":{}}'
```

기존 스냅샷은 그대로 두고 비어 있는 AI 요약만 채우려면 요약 전용 백필 잡을 호출해요.

```bash
curl -X POST https://younginpiniti-api-gateway.hf.space/jobs/youtube.hypeSummarize/execute \
  -H "Authorization: Bearer $API_GATEWAY_SECRET" -H 'Content-Type: application/json' -d '{"input":{}}'

curl -X POST https://younginpiniti-api-gateway.hf.space/jobs/youtube.hypeSummarize/execute \
  -H "Authorization: Bearer $API_GATEWAY_SECRET" -H 'Content-Type: application/json' -d '{"input":{"limit":50}}'
```

응답의 `candidates`(요약 미보유 후보 수), `summariesCreated`/`summariesFailed`, `summariesFailedReasons`(최대 5건, `{videoId, stage, message}`)로 진행 상황과 실패 원인을 확인해요.

## 검증

```bash
npm run typecheck && npm run build
```

## 한계와 주의

- **스냅샷 시점**: 하루 1회 마감 순위 방식이라, 그날 잠깐 진입했다 빠진 영상은 기록에 남지 않을 수 있어요. (화면에 기준 시각을 명시합니다)
- **스케줄러**: HF Space 무료 티어는 잠들 수 있어 프로세스 내 타이머가 누락될 수 있어요. 확실하게 돌리려면 외부 cron으로 잡 엔드포인트를 호출하세요.
- **주제 보드**: 프론트 데모는 선반 초기 표시분(16개)이고, 수집 파이프라인은 플레이리스트 전체(주제별 최대 50)를 저장합니다.
- **자막**: timedtext 본문은 수집 IP 서명에 따라 비는 경우가 있어, 그때는 설명란 기반으로 요약을 만들고 출처를 표기합니다.
- **권리**: 영상 파일/스크립트 원문은 저장하지 않고 메타데이터와 링크, 구조화 요약만 저장합니다. 썸네일은 유튜브 CDN(`i.ytimg.com`) 이미지를 불러옵니다.
- 순위는 수집 시점의 유튜브 표시 순서 기준이며, 유튜브 내부 사정으로 순서가 흔들릴 수 있어요.
