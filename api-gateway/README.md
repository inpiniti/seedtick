---
title: Reportist API Gateway
emoji: 🧩
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# Reportist API Gateway

Reportist AI Gateway의 LLM API와 Supabase CRUD를 **잡(Job)** 단위로 래핑해 실행하는 서버입니다.
모든 잡은 동일한 계약(`{ id, inputSchema, outputSchema, run(input) }`)을 따르며,
`GET /jobs` 카탈로그의 스키마만으로 호출할 수 있습니다. 클라이언트(reportist-video 등)는
프롬프트를 만들지 않고 필요한 데이터만 보내고, 프롬프트 구성과 AI 게이트웨이 호출은 서버가 합니다.

## API 뷰어 화면

`GET /`가 읽기 전용 뷰어를 서빙합니다 (`web/` 빌드 산출물). 화면에서는 아무것도 조작하지 않아요.

- 왼쪽에 API 목록이 그룹별로 쭉 나열됩니다. 클릭하면 오른쪽에 상세가 나타나요.
- 상세에는 설명, 로직 흐름 다이어그램(클라이언트 → 게이트웨이 처리 → AI 게이트웨이 호출 → 응답),
  입력/출력 필드 표, 원본 스키마 JSON, 호출 예시(curl)가 표시됩니다.
- 상세의 테스트 실행 폼에서 입력을 채워 바로 실행하고 응답을 볼 수 있습니다 (Swagger의 Try it out 방식).
  실행 시크릿은 상단 바 입력란에 저장해 두면 브라우저(localStorage)에만 남아요. 실행 자체는 `POST /jobs/:jobId/execute`로 합니다.

## 실행 API

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/` | API 뷰어 UI (읽기 전용, 빌드 없을 때 JSON 요약 폴백) |
| GET | `/health` | 상태 확인 (공개) |
| GET | `/jobs` | 잡 카탈로그 (공개, 시크릿 미포함, `flow` 로직 단계 포함) |
| GET | `/models` | 게이트웨이 모델 목록 프록시 (공개) |
| GET | `/jobs/:jobId` | 잡 1개 상세 스키마 |
| POST | `/jobs/:jobId/execute` | 잡 실행 `{ "input": { ... } }` |
| POST | `/jobs/execute` | 잡 실행 `{ "jobId": "...", "input": { ... } }` |

실행 엔드포인트는 `Authorization: Bearer <API_GATEWAY_SECRET>` 인증이 필요합니다.
`NODE_ENV=production`에서 시크릿이 없으면 503으로 차단됩니다 (로컬 개발에서만 무인증 허용).

## 분석 엔진(`engine/`) 내장

기존 `reportist-analyzer`의 활성 기능(스크리너·13인 거장 리포트·타이밍 드릴·배치 스케줄러·에러 로그)을
`engine/`(Python FastAPI)으로 흡수해 같은 컨테이너에서 함께 띄웁니다.

| 메서드 | 경로 | 설명 |
|---|---|---|
| ANY | `/api/*` | 내장 엔진(`127.0.0.1:8000`)으로 그대로 프록시 (스크리너·리포트·타이밍·스케줄러) |
| GET | `/health` | 게이트웨이 헬스 + 엔진 헬스(`status`, `env`, `dry_run`, `us_market_today`, `kr_market_today`, `engine`) 병합. 엔진 다운 시 503(`ok:false`, `engine:"down"`, `status:"unhealthy"`) |

- 로컬 개발: `bun run dev:engine`(엔진, 8000) + `bun run dev`(게이트웨이, 7860)
- 엔진 테스트: `bun run test:engine` (= `cd engine && pytest -q`)
- 컨테이너: `docker-entrypoint.sh`가 엔진과 게이트웨이를 함께 실행 (`ANALYZER_ENGINE_URL=http://127.0.0.1:8000`)
- 엔진 API 문서(Swagger)는 내부 전용이라 로컬에서는 `http://localhost:8000/docs`로만 볼 수 있어요.

## 잡 목록

| 잡 ID | 업스트림 | 핵심 입력 |
|---|---|---|
| `llm.chatCompletions` | `POST /v1/chat/completions` | `prompt`/`messages`, `system`, `model`, `reasoningEffort`, `stream`, `tools`, 이미지 첨부(`imageUrl`/`imageBase64`/`images`) |
| `llm.messages` | `POST /v1/messages` | Anthropic `messages`, `system`, `model`, `maxTokens`, `tools`, `stream` |
| `llm.imageGenerations` | `POST /v1/images/generations` | `prompt`, `model`, `n`, `aspectRatio`/`size`, `responseFormat` |
| `llm.imagesLegacy` | `POST /v1/images` | 위와 동일, 응답은 data URL |
| `llm.speech` | `POST /v1/audio/speech` | `text`, `model`, `voice`, `language`, `responseFormat`, `speed` |
| `llm.speechModels` | `GET /v1/audio/speech/models` | `model` |
| `llm.transcriptions` | `POST /v1/audio/transcriptions` | `fileBase64` 또는 `fileUrl`, `language`, `responseFormat` |
| `llm.models` | `GET /v1/models` | `refresh` (선택) → 정규화된 모델 목록 `{ data, total }` |
| `stock.quote` | Yahoo 차트 → Nasdaq 폴백 | `symbol` → 현재가·변동률·고저·거래량·52주 고저 (`source` 포함) |
| `stock.historical` | Yahoo 차트 → Nasdaq 폴백 | `symbol`, `range`(또는 `from`/`to`), `limit` → 일별 OHLCV 행 (날짜 오름차순) |
| `stock.financials` | SEC EDGAR XBRL company facts | `symbol`, `statement`(income/balance/cashflow/all), `limit` → 연례(10-K) 재무제표 행 |
| `stock.filings` | SEC EDGAR submissions | `symbol`, `form`(선택), `limit` → 최근 공시 목록 (원문 링크 포함) |
| `stock.news` | Yahoo RSS 헤드라인 | `symbol`, `limit` → 최신 뉴스 제목/링크/발행 시각 |
| `macro.fredSeries` | FRED (`FRED_API_KEY` 필수) | `seriesId`(예: DGS10), `startDate`, `endDate`, `limit` → 관측치 |
| `macro.eiaSeries` | EIA v2 (`EIA_API_KEY` 필수) | `seriesId`(예: PET.RWTC.D), `frequency`, `limit` → 에너지 지표 |
| `macro.blsSeries` | BLS v2 (`BLS_API_KEY` 선택) | `seriesIds`(예: LNS14000000), `startYear`, `endYear` → 노동·물가 지표 |
| `macro.cftcCot` | CFTC 공개보고 Socrata (`CFTC_API_KEY_ID`+`CFTC_API_KEY_SECRET` Basic 인증 선택) | `reportType`(disaggregated/financial), `commodity`, `limit` → 최신 COT 포지션 행 |
| `macro.congressBills` | Congress.gov v3 (`CONGRESS_API_KEY` 필수) | `limit`, `offset`, `fromDateTime`, `toDateTime` → 최신 법안 목록 |
| `cboe.historical` | Cboe 지연 시세 (`cdn.cboe.com`) | `symbol`(예: AAPL, _SPX), `from`/`to`, `limit` → 일별 OHLCV |
| `cboe.optionsChains` | Cboe 지연 옵션 (`cdn.cboe.com`) | `symbol`, `limit` → 옵션체인 스냅샷(행사가·그리스크·IV) |
| `deribit.instruments` | Deribit 공개 API | `currency`, `kind`(future/option/spot/future_combo), `expired` → 상품 목록 |
| `deribit.marketData` | Deribit 공개 API | `method`(ticker/order_book/trades/book_summary), `instrumentName`/`currency` → 시장 데이터 |
| `deribit.volatilityIndex` | Deribit 공개 API | `currency`, `resolution`, `startDate`/`endDate` → 변동성 지수 히스토리 |
| `macro.sdmxData` | ECB SDMX | `source`(ecb), `flowRef`, `key`, 기간 → SDMX 관측치 펼침 |
| `famafrench.factors` | Kenneth French Library | `frequency`(daily/monthly), `startDate`/`endDate`, `limit` → Mkt-RF/SMB/HML/RMW/CMA/RF |
| `macro.fredSearch` | FRED (`FRED_API_KEY` 필수) | `query`, `limit`, `offset` → 시리즈 검색 결과 |
| `macro.eiaRoutes` | EIA v2 (`EIA_API_KEY` 필수) | (입력 없음) → v2 카테고리 경로 목록 |
| `macro.cftcCotHistory` | CFTC 공개보고 Socrata | `reportType`, `commodity`, `startDate`/`endDate`, `limit` → 기간 COT 행 |
| `sec.fullTextSearch` | SEC EDGAR FTS | `query`, `forms`, `startDate`/`endDate`, `limit`/`offset` → 공시 본문 검색 히트 |
| `congress.members` | Congress.gov v3 (`CONGRESS_API_KEY` 필수) | `limit`, `offset` → 의원 목록 |
| `congress.committees` | Congress.gov v3 (`CONGRESS_API_KEY` 필수) | `limit`, `offset` → 위원회 목록 |
| `treasury.fiscalData` | 미 재무부 FiscalData | `endpoint`(debt_to_penny/avg_interest_rates), `startDate`/`endDate`, `limit` → 재정 데이터 행 |
| `usda.quickStats` | USDA QuickStats (`USDA_API_KEY` 필수) | 품목/주/연도 조건 → 농업 통계 행 |
| `fdc.foods` | USDA FoodData Central (`FDC_API_KEY` 필수, `USDA_API_KEY` 폴백) | `operation`(search/list/get/multiple), `query`/`fdcId`/`fdcIds` → 식품 검색·조회 |
| `video.analyzeHighlights` | `POST /v1/chat/completions` (비전) | `frames[{timestamp,dataUrl}]`, `videoDuration`, `highlightMode`(story/quick-cut), `model`, `locale` → 정제된 `segments` + 추천 제목/썸네일. reportist-video가 로컬 추출 프레임만 보냅니다 |
| `video.refineSubtitles` | `POST /v1/chat/completions` | `segments[{id,originalText,...}]`, `tone`, `locale`, `highlightMode` → `subtitles` 맵 (20컷 청크 병렬, 실패 시 룰 폴백) |
| `video.synthesizeSpeech` | `GET /v1/audio/speech/models` + `POST /v1/audio/speech` | `text`, `model`, `voice`, `language`, `speed` → 카탈로그로 음성·형식(mp3 우선)·타임스탬프 지원을 골라 합성 (타임스탬프 거절 시 재시도). 바이너리는 `audioBase64`, 단어 구간은 `raw` |
| `supabase.crud` | PostgREST `/rest/v1/:table` | `operation`(select/insert/upsert/update/delete), `table`, `rows`/`values`, `filters` |
| `youtube.hypeLeaderboard` | `GET youtube.com/feed/hype` + 플레이리스트 | `country`(기본 KR), `locale`(기본 ko), `scope`(overall/topics/all), `includePlaylists` |
| `youtube.videoTranscript` | `GET youtube.com/watch?v=` | `videoId`, `locale`, `maxCaptionChars` |
| `youtube.hypeCollectDaily` | 리더보드 수집 + Supabase 저장 + AI 요약 | `country`, `locale`, `url`/`key`(선택 오버라이드), `summaryLimit`, `model` |

하이프 아카이브 공개 조회 API도 제공합니다 (인증 불필요, service_role 키는 서버 env에만 둡니다).

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/hype/dates` | 수집된 스냅샷 날짜 목록 (최신순) |
| GET | `/hype/snapshot?date=YYYY-MM-DD` | 날짜 스냅샷(`boards`) + 전일 순위 맵(`previousRanks`). 없으면 404, DB 미설정이면 503 |

입력 필드는 camelCase가 기본이고 snake_case 별칭(`max_tokens`, `reasoning_effort` 등)도 받습니다.

### 출력 규약

- `llm.chatCompletions`: `{ text, model, finishReason, message, usage?, raw }`로 정규화합니다.
  `stream: true`면 SSE를 끝까지 읽어 합산한 `{ streamed: true, text, toolCalls?, finishReason, chunkCount }`를 반환합니다.
- `llm.messages`: 텍스트 블록을 합친 `text`와 원본을 함께 반환합니다. 스트림도 합산합니다.
- `llm.speech`: 바이너리 음성은 `{ audioBase64, mimeType, format, bytes }`로 반환합니다.
  `outputDelivery: "url"` 등 JSON 응답이면 `{ url?, raw }`입니다.
- `llm.transcriptions`: JSON이면 `{ text, raw }`, `text`/`srt`/`vtt` 형식이면 본문을 `text`로 반환합니다.
  파일은 base64(최대 32MB) 또는 공개 URL(`fileUrl`)로 받으며, 사설망(localhost 등) URL은 SSRF 방지로 거부합니다.
- `supabase.crud`: `{ operation, table, status, count?, data }`를 반환합니다.
  `filters`는 동등(eq) 조건이며 `null`은 `is.null`입니다.
- `youtube.hypeLeaderboard`: `{ sourceUrl, country, locale, capturedAt, entryCount, boards }`를 반환합니다.
  각 보드는 `{ board('overall'|'topic'), topic, title, playlistId, source('playlist'|'shelf'), entries }`이고,
  엔트리는 `{ rank, videoId, title, channelName, channelId, viewCountText, publishedTimeText, durationText, badgeLabel, thumbnailUrl, watchUrl }`입니다.
  Playwright 없이 `ytInitialData`를 파싱하며, 플레이리스트 수집에 실패하면 선반 초기 표시분으로 폴백합니다.
- `youtube.videoTranscript`: `{ videoId, title, channelName, channelId, description, durationSeconds, captionLanguage, captionText, source }`를 반환합니다.
  자막 본문이 비면 `source`는 `description`이고 `captionText`는 빈 문자열입니다.
- `youtube.hypeCollectDaily`: 리더보드를 수집해 전용 Supabase(`HYPE_SUPABASE_*` 우선, 없으면 `SUPABASE_*`)에
  `videos`/`snapshots`/`snapshot_entries`로 저장하고, 요약 없는 영상에 자막·설명란 기반 AI 요약을 생성해 저장합니다.
  반환값은 `{ snapshotDate, capturedAt, country, boardCount, entryCount, videoCount, summariesCreated, summariesFailed, summariesSkipped, transport? }`입니다.
  `HYPE_DAILY_COLLECT=1`이면 프로세스 내 스케줄러가 매일 23:50(KST)에 이 잡을 실행합니다.
  (HF Space가 잠든 경우 타이머가 누락될 수 있으니, 확실하게는 외부 cron이 `POST /jobs/youtube.hypeCollectDaily/execute`를 호출하세요.)
  유튜브 fetch는 직접 연결(`direct`)이 실패하면 `curl` → 릴레이(`relay`) 순으로 자동 폴백하고
  (`YOUTUBE_FETCH_MODE=auto`), 성공한 방식을 `transport`로 돌려줍니다. 기본 릴레이는 `hype-archive` Vercel
  프로젝트의 `api/relay.js`(`https://hype-archive.vercel.app/api/relay?url={url}`)입니다.
  직접 fetch/curl이 되는 환경에서는 릴레이를 쓰지 않고, 릴레이를 끄려면 `YOUTUBE_RELAY_URL=off`로 설정하세요.
  Jina Reader처럼 경로 뒤에 URL을 붙이는 릴레이도 `YOUTUBE_RELAY_URL=https://r.jina.ai/`로 쓸 수 있습니다(GET 전용).

### Supabase 접속 정보

`url`/`key`를 잡 입력에 넣으면 그 프로젝트를 사용하고, 없으면 서버 환경변수
`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`를 사용합니다.
입력이 우선이라는 뜻은 호출자가 자격증명을 직접 전달할 수 있다는 것이므로,
env 기본값을 쓰는 것을 권장하며 입력한 키는 응답에 되돌리지 않습니다.

## 사용 예

```bash
curl -s -X POST https://<api-gateway>/jobs/llm.chatCompletions/execute \
  -H "Authorization: Bearer $API_GATEWAY_SECRET" \
  -H 'Content-Type: application/json' \
  -d '{"input":{"prompt":"이 사진 설명해줘","imageBase64":"<base64>","model":"<model>","reasoningEffort":"high","stream":true}}'

curl -s -X POST https://<api-gateway>/jobs/supabase.crud/execute \
  -H "Authorization: Bearer $API_GATEWAY_SECRET" \
  -H 'Content-Type: application/json' \
  -d '{"input":{"operation":"upsert","table":"tickers","rows":[{"ticker":"NVDA"}],"onConflict":"ticker"}}'
```

## 환경 변수

`.env.example` 참고. HF Spaces Secrets에 `API_GATEWAY_SECRET`,
`REPORTIST_AI_GATEWAY_SECRET`(또는 `GATEWAY_SECRET`), 필요 시 `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`를 설정합니다.

## 개발 / 검증

```bash
bun install
bun run dev        # http://localhost:7860 (UI는 web 빌드 후 서빙)
bun run typecheck && bun test
bunx biome check ./src ./tests
bun run build:web  # web/ 설치 + 빌드 → web/dist 생성
cd web && bun run dev   # http://localhost:5173 (API 프록시 → 7860)
```

## 배포 (Hugging Face Space)

대상 Space: `younginpiniti/api-gateway` (Docker SDK, 포트 7860).
seedtick `main`에 `api-gateway/**` 변경이 push되면 GitHub Actions
(`.github/workflows/deploy-api-gateway-hf.yml`)가
TS 타입체크·테스트·웹 빌드와 엔진 `pytest`·`ruff`를 검증한 뒤 이 폴더 내용을 Space 저장소 루트로 동기화해 푸시합니다.
푸시하면 HF가 Dockerfile을 다시 빌드해 배포합니다 (Docker가 `web/`를 빌드해 UI를 포함합니다).
수동 배포가 필요하면 Actions 탭에서 워크플로를 `workflow_dispatch`로 실행하세요.
필요한 시크릿은 `HF_TOKEN`(Space 쓰기 권한) 하나이며,
`API_GATEWAY_SECRET` 등 앱 시크릿은 Space 환경변수에 그대로 둡니다.

## 로드맵

1. **서버 영속 실행기**: 그래프(nodes/edges/매핑)를 서버에 저장하고 노드별 재시도/취소/이력을 남기는
   `workflows`/`runs` API.
2. **reportist-video 위임 (완료)**: video 화면이 게이트웨이를 직접 호출하던 프롬프트 조립·스트리밍 파싱·자막 변환을
   `video.analyzeHighlights` / `video.refineSubtitles` 잡으로 옮겼고, 화면은 로컬 추출 프레임과 컷 원문만 던집니다.
   모델 목록은 공개 프록시 `GET /models`, 음성 합성은 `video.synthesizeSpeech` 잡(카탈로그 확인·형식/음성 선택·재시도 서버 수행)으로 옮겼고, 설정 화면의 음성 목록 조회는 `llm.speechModels` 잡을 씁니다.
3. **분석 엔진 래핑 잡**: screener/datapack/report 단계를 잡으로 등록해
   동일한 계약으로 연결.
