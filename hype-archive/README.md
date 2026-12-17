# 하이프 아카이브 (hype-archive)

유튜브 하이프(Hype) 리더보드를 **일별 스냅샷**으로 저장하고, 날짜별 순위 변동과 영상의 AI 분석 요약을 보여주는 서비스입니다.

- 왼쪽: 날짜별 순위 목록 (전체 Top 100 + 주제별 보드, 전일 대비 ▲▼·NEW 표시)
- 오른쪽: 선택한 영상의 상세 분석 요약 (핵심 요약 / 타임라인별 전개 / 하이프 인기 요인 / 키워드) + 원본 영상 링크
- 모바일: 목록 → 상세 스택 레이아웃, URL 쿼리(`?date=&board=&video=`)로 상태 공유

## 구조

| 부분 | 위치 | 설명 |
|---|---|---|
| 프론트엔드 | `hype-archive/` (Vite + React 19) | Supabase anon 키로 읽기만 해요. 미설정 시 `src/demoData.ts`(실제 수집 데모본)로 동작해요 |
| 수집/AI 잡 | `api-gateway`의 `youtube.hypeLeaderboard`, `youtube.videoTranscript` | Playwright 없이 `ytInitialData` 파싱. 전체 Top 100은 "모두 보기" 플레이리스트를 우선 사용 |
| 수집 파이프라인 | `hype-archive/scripts/collect.mjs` | 잡 실행 → 스냅샷/엔트리 저장 → 요약 없는 영상에 자막·설명란 기반 AI 요약 생성 |
| 스케줄 | `.github/workflows/hype-archive-collect.yml` | 매일 23:50 KST 자동 수집 |
| DB | `supabase/schema.sql` | 전용 Supabase 프로젝트용 `videos` / `snapshots` / `snapshot_entries` |

요약은 원문을 복제하지 않고 구조화 분석으로 재가공합니다. 자료가 자막이면 `captions`, 자막 본문을 못 가져오면 설명란 기반 `description`으로 출처를 표기합니다.

## 시작하기

### 1) 프론트엔드만 보기 (데모)

```bash
cd hype-archive
npm install
npm run dev   # http://localhost:5188
```

데모 데이터는 2026-12-17에 실제로 수집한 스냅샷(전체 100 + 주제별 16개씩)입니다.

### 2) 전용 Supabase 연결

1. Supabase에서 새 프로젝트를 만들어요.
2. SQL Editor에서 `supabase/schema.sql`을 통째로 실행해요.
3. `hype-archive/.env.local`에 아래를 넣고 프론트엔드를 다시 켜요.

```bash
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_ANON_KEY=your-anon-key
```

### 3) 수집 파이프라인 실행

api-gateway가 먼저 배포돼 있어야 합니다 (`main` 푸시 시 HF Space 자동 배포).

```bash
cd hype-archive
API_GATEWAY_SECRET=... SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... bun scripts/collect.mjs --dry-run
API_GATEWAY_SECRET=... SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... bun scripts/collect.mjs
```

- `--dry-run`: 리더보드만 긁어 보드별 개수를 출력해요 (DB 쓰기 없음, 시크릿 없어도 게이트웨이 공개 잡 범위에서 시도)
- `--no-summary`: 스냅샷만 저장해요
- `--summary-limit=30`: 한 번에 만들 요약 개수 상한 (기본 100)

### 4) GitHub Actions 자동 수집

레포 Secrets에 `API_GATEWAY_SECRET`, `HYPE_ARCHIVE_SUPABASE_URL`, `HYPE_ARCHIVE_SUPABASE_SERVICE_ROLE_KEY`를 넣으면 매일 23:50 KST에 자동 실행됩니다. 모델을 고정하려면 Variables에 `HYPE_ARCHIVE_LLM_MODEL`을 넣어요.

## 검증

```bash
npm run typecheck && npm run build
```

## 한계와 주의

- **스냅샷 시점**: 하루 1회 마감 순위 방식이라, 그날 잠깐 진입했다 빠진 영상은 기록에 남지 않을 수 있어요. (화면에 기준 시각을 명시합니다)
- **주제 보드**: 프론트 데모는 선반 초기 표시분(16개)이고, 수집 파이프라인은 플레이리스트 전체(주제별 최대 50)를 저장합니다.
- **자막**: timedtext 본문은 수집 IP 서명에 따라 비는 경우가 있어, 그때는 설명란 기반으로 요약을 만들고 출처를 표기합니다.
- **권리**: 영상 파일/스크립트 원문은 저장하지 않고 메타데이터와 링크, 구조화 요약만 저장합니다. 썸네일은 유튜브 CDN(`i.ytimg.com`) 이미지를 불러옵니다.
- 순위는 수집 시점의 유튜브 표시 순서 기준이며, 유튜브 내부 사정으로 순서가 흔들릴 수 있어요.
