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
`GET /jobs` 카탈로그의 스키마만으로 호출하거나 루트의 React Flow 에디터에서 연결할 수 있습니다.

## 잡 에디터 화면 (React Flow)

`GET /`가 `@xyflow/react` 기반 에디터를 서빙합니다 (`web/` 빌드 산출물, shadcn 스타일 컴포넌트).

- 왼쪽 팔레트에서 잡을 클릭해 노드를 추가합니다.
- 노드 오른쪽 핸들을 끌어 연결하면 앞 노드 출력이 다음 노드 입력으로 넘어갑니다.
- 노드를 클릭하면 잡 스키마로 만든 입력 폼에서 값을 설정합니다. 노드 안 폼은 스크롤 없이 내용만큼 커집니다.
- boolean 입력은 Switch, 노력도는 RadioGroup, 모델은 유형(텍스트 전용/이미지 입력 등)을 먼저 고른 뒤 검색해 고르는 Combobox로 설정합니다. 선택한 모델이 지원하는 노력도 단계·도구 호출·이미지 입력에 맞춰 폼 항목이 달라집니다.
- 연결을 클릭하면 출처 필드(`text`, `$.text` 등)와 대상 필드(`prompt` 등)를 매핑합니다.
- 저장한 워크플로는 다시 불러오거나 **그룹 노드**로 추가해 재귀적으로 실행할 수 있습니다.
- 실행은 브라우저가 위상 순서대로 노드를 실행합니다 (레벨별 병렬).
  워크플로 정의는 브라우저 `localStorage`에 저장합니다.
  서버 영속 실행기(run 이력 포함)는 후속 단계입니다.

## 실행 API

| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/` | React Flow 잡 에디터 UI (빌드 없을 때 JSON 요약 폴백) |
| GET | `/health` | 상태 확인 (공개) |
| GET | `/jobs` | 잡 카탈로그 (공개, 시크릿 미포함) |
| GET | `/models` | 게이트웨이 모델 목록 프록시 (공개, 에디터 모델 선택기용). `?provider=reportist\|orcarouter\|all` (기본 `reportist`) |
| GET | `/jobs/:jobId` | 잡 1개 상세 스키마 |
| POST | `/jobs/:jobId/execute` | 잡 실행 `{ "input": { ... } }` |
| POST | `/jobs/execute` | 잡 실행 `{ "jobId": "...", "input": { ... } }` |

실행 엔드포인트는 `Authorization: Bearer <API_GATEWAY_SECRET>` 인증이 필요합니다.
`NODE_ENV=production`에서 시크릿이 없으면 503으로 차단됩니다 (로컬 개발에서만 무인증 허용).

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

모든 `llm.*` 잡은 `provider` 입력으로 업스트림 제공사를 고를 수 있습니다.
`reportist`(기본, 비워 두면 이 값)는 Reportist AI Gateway를, `orcarouter`는 OrcaRouter
(`https://www.orcarouter.ai/api/v1`, OpenRouter 호환)를 호출하며 나머지 입력·출력 규약은 동일합니다.
OrcaRouter는 `ORCAROUTER_API_KEY`가 설정돼 있어야 실행할 수 있고(없으면 503 `CONFIG_MISSING`),
모델 목록은 `GET /models?provider=orcarouter` 또는 `llm.models` 잡에 `provider: "orcarouter"`로 조회합니다.

### 출력 규약

- `llm.chatCompletions`: `{ text, model, finishReason, message, usage?, raw }`로 정규화합니다.
  `stream: true`면 SSE를 끝까지 읽어 합산한 `{ streamed: true, text, toolCalls?, finishReason, chunkCount }`를 반환합니다
  (워크플로 하위 노드가 최종 텍스트를 받기 위한 기본값).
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
  반환값은 `{ snapshotDate, capturedAt, country, boardCount, entryCount, videoCount, summariesCreated, summariesFailed, summariesSkipped }`입니다.
  `HYPE_DAILY_COLLECT=1`이면 프로세스 내 스케줄러가 매일 23:50(KST)에 이 잡을 실행합니다.
  (HF Space가 잠든 경우 타이머가 누락될 수 있으니, 확실하게는 외부 cron이 `POST /jobs/youtube.hypeCollectDaily/execute`를 호출하세요.)

### Supabase 접속 정보

`url`/`key`를 잡 입력에 넣으면 그 프로젝트를 사용하고, 없으면 서버 환경변수
`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`를 사용합니다.
입력이 우선이라는 뜻은 호출자가 자격증명을 직접 전달할 수 있다는 것이므로,
저장되는 워크플로에서는 env 기본값을 쓰는 것을 권장하며 입력한 키는 응답에 되돌리지 않습니다.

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
`SUPABASE_SERVICE_ROLE_KEY`, OrcaRouter용 `ORCAROUTER_API_KEY`를 설정합니다.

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
(`.github/workflows/deploy-api-gateway-hf.yml`, analyzer 배포와 같은 패턴)가
타입체크·테스트·웹 빌드를 검증한 뒤 이 폴더 내용을 Space 저장소 루트로 동기화해 푸시합니다.
푸시하면 HF가 Dockerfile을 다시 빌드해 배포합니다 (Docker가 `web/`를 빌드해 UI를 포함합니다).
수동 배포가 필요하면 Actions 탭에서 워크플로를 `workflow_dispatch`로 실행하세요.
필요한 시크릿은 analyzer 배포와 공용인 `HF_TOKEN`(Space 쓰기 권한) 하나이며,
`API_GATEWAY_SECRET` 등 앱 시크릿은 Space 환경변수에 그대로 둡니다.

## 로드맵

1. **서버 영속 실행기**: 그래프(nodes/edges/매핑)를 서버에 저장하고 노드별 재시도/취소/이력을 남기는
   `workflows`/`runs` API. 현재 에디터 실행은 브라우저 오케스트레이션입니다.
2. **reportist-video 위임**: 현재 video 화면이 게이트웨이를 직접 호출하는 잡다한 로직
   (모델 선택, 프롬프트 조립, 크롭 사진 첨부, 스트리밍 파싱, TTS/자막 변환)을
   이 서버의 잡/그룹 잡으로 옮기고, 화면은 크롭한 사진(`imageBase64`)만 던지는 형태로 단순화.
3. **analyzer 래핑 잡**: screener/datapack/report 단계와 stock·swing 도구를 잡으로 등록해
   동일한 계약으로 연결.
