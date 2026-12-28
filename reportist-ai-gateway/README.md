---
title: Reportist AI Gateway
emoji: 🤖
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
---

# Reportist AI-Gateway

OpenRouter 기반 고성능 무료 LLM 통합 게이트웨이입니다.
여러 개의 OpenRouter API 키를 하나의 OpenAI 호환 엔드포인트(`/v1/chat/completions`)로 서비스하며, 동시 요청(동접)에 대해 **유휴 키 우선(Idle-First) 및 실시간 인플라이트(In-Flight) 추적**을 통해 키 간 충돌 없이 효율적인 병렬 처리를 보장합니다.

## 주요 특징

- **단일 주력 제공사 (OpenRouter Primary)**: 빈번한 쿨다운과 지연을 유발하는 불안정한 무료 제공사 체인을 제거하고 신뢰성 높은 OpenRouter 무료 모델(`openrouter/free`)로 즉각적인 응답 제공
- **지능형 동시성 스케줄링**:
  - 각 키별 현재 처리 중인 활성 요청 수(`activeRequests`) 실시간 추적
  - 1번키 사용 중이면 2번키, 2번키 사용 중이면 3번키로 자동 배정 (등록 순서 기반 결정론적 라우팅)
  - 요청 완료 즉시 키 반환(`acquireKey` / `releaseKey`)
  - 5개~10개 이상의 다중 키 풀 확장 지원
- **422 Unprocessable Entity 에러 원천 차단**:
  - OpenRouter 내부 서브 모델 응답의 불완전한 필드(`finish_reason: null`, `usage` 누락 등)를 OpenAI 표준 규격으로 안전하게 정규화
  - Elysia 응답 검증 스키마를 유연하게 완화하여 유효한 응답 거부 방지
- **초고속 무대기 페일오버**: 429(Rate Limit) 감지 시 해당 키 60초 쿨다운 등록 후 즉시 다음 유휴 키로 투명하게 전환
- **일일 소진(RPD) 인메모리 추적**: RPD 소진 키는 소진 시점 + 24시간(또는 제공사 리셋 시각)까지 차단
- **모델 미지정 요청 자동 선택**: `model` 없이 요청해도 입력 모달리티와 데이터 정책(미학습 우선)을 기준으로 최적 무료 모델 자동 선택
- **모델 지정 요청 엄격 모드**: `model`을 명시하면 그 모델만 시도하고, 실패하면 자동 후보나 다른 모델로 대체하지 않고 에러를 반환
- **외부 DB 의존 없음**: 쿨다운/소진/에러 로그는 모두 인메모리·콘솔로 처리

## 기술 스택

- **Runtime**: Bun
- **Framework**: Elysia.js
- **State**: In-memory (쿨다운/일일 소진)
- **Deployment**: Hugging Face Space (Docker, `bun run src/index.ts` 롱런 모드 + OpenCode shim 동거 프로세스). Vercel 번들(`api/index.js`)은 레거시 폴백으로 유지

## 환경 변수 설정 (`.env.local`)

```env
# AI Gateway Secret (인증 헤더: Authorization: Bearer {GATEWAY_SECRET})
GATEWAY_SECRET=your-gateway-secret

# Supabase (제공자 키 스토어 + 로그 영속화, 필수)
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
```

제공자 API 키(OpenRouter/Kilo/Gemini/OpenCode/OrcaRouter/Vaaya/SandBase/TokenHarbor/MoonMath/xKiro/ElectronHub/Hugging Face)는 env로 넣지 않습니다. 키의 유일한 출처는
Supabase `gateway_api_keys` 테이블이며, 관리 UI(`/gateway`)에서 등록합니다.

## 실행 및 테스트

```bash
# 개발 서버 실행
bun run dev

# 빌드
bun run build

# 단위 및 통합 테스트 실행 (KeyRotator 동시성 테스트 포함)
bun test

# 타입 검사
bun run typecheck
```

## API 엔드포인트

- `POST /v1/chat/completions`: OpenAI 규격 챗 완성 엔드포인트
  - `tools` / `tool_choice`를 upstream으로 그대로 전달하고, 응답의 `tool_calls`와 `finish_reason: "tool_calls"`를 보존합니다. VS Code Copilot·OpenCode 같은 OpenAI 호환 에이전트 클라이언트를 Custom Endpoint로 붙일 수 있습니다.
  - `messages`의 `tool_call_id` / `tool_calls`도 유지되어 tool 결과를 포함한 멀티턴 루프가 동작합니다.
  - 도구가 포함된 요청은 자동 모델 선택 시 도구 지원 모델을 우선합니다. (직접 지정한 모델은 그대로 사용)
- `POST /v1/messages`: Anthropic Claude Messages 규격 엔드포인트
  - `system` / content blocks(text, image, tool_use, tool_result) / `tools` / `tool_choice` / `top_p` / `stop_sequences`를 내부 OpenAI 호환 호출로 번역하고, 응답과 SSE 스트림(`stream: true`)을 Anthropic 이벤트 형식으로 변환합니다.
  - Claude의 `thinking`(disabled/enabled/adaptive)과 `output_config.effort`는 내부 `reasoning_effort`로 보수적으로 매핑되며, DeepSeek 등의 `reasoning_content`/`reasoning` 출력은 응답의 thinking 블록과 스트림의 `thinking_delta`/`signature_delta`로 변환합니다.
  - 인증은 `Authorization: Bearer <GATEWAY_SECRET>` 또는 Anthropic 표준 `x-api-key: <GATEWAY_SECRET>`를 받습니다. `max_tokens`가 없으면 1024로 기본값을 씁니다.
- `POST /v1/messages/count_tokens`: Claude Code가 호출하는 토큰 수 추정 엔드포인트. 인증이 필요하며 `{ input_tokens }`를 반환합니다.
- `POST /v1/images/generations`: OpenAI 규격 이미지 생성 엔드포인트
  - `size`를 `aspect_ratio`로 변환하고, 응답은 `data[].b64_json|url` OpenAI 형식으로 반환합니다.
  - 기본 이미지 모델은 카탈로그에 없으므로 `model`을 명시해야 하며, 없으면 503 `GATEWAY_MODEL_NOT_SUPPORTED`를 반환합니다.
- `POST /v1/images`: 레거시(OpenRouter 스타일) 이미지 생성 껍데기 엔드포인트. 결과는 data URL로 반환합니다.
- `POST /v1/audio/speech`: OpenAI 규격 음성 합성(TTS) 엔드포인트. OpenRouter Speech API로 전달하고 오디오 바이트를 반환합니다. `model`이 없으면 무료 TTS 모델을 자동 선택합니다. `gemini-*-tts` 모델을 명시하면 Gemini 직통 키로 `generateContent` 음성 응답(WAV 등)을 반환합니다.
- `POST /v1/audio/music`: Hugging Face ZeroGPU Space(`ACE-Music/ACE-Music-V1-Flash`)로 음악을 생성하는 엔드포인트입니다. `prompt`(곡 설명)와 선택 `lyrics`·`seconds`(10~240초, 기본 60초)·`seed`를 받고, 기본은 음성 합성과 같은 `audio/mpeg` 바이트를 반환합니다(`response_format: "json"`이면 data URL JSON). `huggingface` 제공자 키(관리 UI `/gateway`에서 등록, `supabase/migration_huggingface_provider.sql` 적용 필요) 중 `GET https://huggingface.co/api/spaces/zero-gpu/quota`로 조회한 **남은 ZeroGPU 시간이 가장 긴 키를 자동 우선 선택**하며, 무료 쿼터가 0초인 키는 선제 건너뛰고 생성 전·후 GPU 소모량(`X-ZeroGPU-Used-Seconds`, `X-ZeroGPU-Remaining-Seconds`)과 실제 생성 길이(`X-Music-Actual-Seconds`)를 헤더/JSON/요청 로그에 기록합니다. 테스트 화면에서 Hugging Face 키를 고르면 키별 실시간 ZeroGPU 잔여량·사용량·초기화 시각과 함께 바로 생성·재생할 수 있습니다.
- `GET /v1/audio/music/quota`: 등록된 Hugging Face 키별 ZeroGPU 남은 GPU 시간(초)·사용량·초기화 시각과 자동 선택 1순위 키를 조회합니다(`?refresh=1`로 캐시 무시 갱신).
- `POST /v1/videos/generations`: Hugging Face ZeroGPU Space(`Lightricks/LTX-2-3`, Distilled 22B · 1× 표준 ZeroGPU 저차감)로 동기화 오디오가 포함된 영상을 생성하는 엔드포인트입니다. `prompt`(장면 설명)와 선택 `seconds`(1~10초, 기본 3초)·`aspect_ratio`(`16:9`|`9:16`|`1:1`)·`quality`(`standard`=768×512 저차감 기본, `high`=1536×1024)·`enhance_prompt`(기본 `false`)·`seed`·`image`(선택, data URL 또는 http(s) URL로 이미지→영상 I2V 지원)·`loop`(`true` 시 첨부한 `image` 1장을 `linoyts/LTX-2-3-First-Last-Frame` Space의 첫·끝 프레임에 동일 고정해 카메라 이동 없는 무한 반복 루프 생성, 동일 1× 저차감)·`last_image`(선택, 별도 끝 프레임 이미지)를 받습니다. 기본은 `video/mp4` 바이트를 반환하며(`response_format: "json"`이면 data URL JSON), 음악과 동일한 Hugging Face ZeroGPU 키 풀에서 남은 GPU 시간이 가장 긴 키를 자동 선택하고 `X-ZeroGPU-Used-Seconds`·`X-ZeroGPU-Remaining-Seconds` 헤더와 요청 로그에 소모량을 기록합니다.
- `GET /v1/videos/quota`: 영상 생성에 사용되는 Hugging Face 키별 ZeroGPU 잔여량·사용량·초기화 시각과 자동 선택 1순위 키를 조회합니다(`?refresh=1`로 캐시 무시 갱신).
- `POST /v1/audio/transcriptions`: OpenAI 규격 음성 전사(STT) 엔드포인트. `multipart/form-data`의 `file`을 받아 OpenRouter Transcriptions API로 전달합니다. `model`이 없으면 무료 전사 모델을 자동 선택하고, `response_format: "text"|"srt"|"vtt"`는 게이트웨이가 변환해 반환합니다. `gemini-transcribe-1`을 명시하면 Gemini 직통으로 전사합니다.
- Gemini 직통 모델(`gemini-*`)은 명시 선택 전용입니다. 채팅에서는 이미지·오디오 입력(`input_audio`) 파트를 변환해 보내며, 음성 합성/전사 무료 티어 모델(`gemini-3.8-flash-tts`, `gemini-3.8-flash-lite-tts`, `gemini-transcribe-1`)도 카탈로그에 포함됩니다.
- 모델 카탈로그(`GET /v1/models`, `GET /v1/models/status?scope=all`)는 OpenRouter의 speech/transcription/image 출력 카탈로그도 함께 조회해 무료 전용 모델(TTS/STT/이미지)을 포함합니다. 관리 UI의 모델 테스트 목록도 같은 기준으로 텍스트 외 출력 모델을 보여주며, 음성 합성/전사 모델은 전용 API로 테스트합니다.
- 공개 모델 목록은 정규화한 모델 ID 코어·표시명·출력 모달리티가 같고 공통 입력 모달리티가 있는 제공자별 복제본만 하나의 공급자 중립 별칭으로 묶습니다(예: Muse Ember 1.1 → `muse-ember-1.1`). DeepSeek V4.1 Flash 계열 변형(예: `deepseek-v4.1-flash`, `deepseek/deepseek-v4.1-flash:free`, `opencode/deepseek-v4.1-flash-free`)만 `deepseek-4.1` 하나로 노출하며, V4 등 다른 버전 변형(`deepseek-v4-flash-0731`, `deepseek-v4-flash:free`)은 별도 모델로 유지합니다. 별칭 메타데이터는 후보들의 최신성·최대 컨텍스트·지원 기능을 집계해 만듭니다. 별칭 요청은 내부 후보 풀로 확장되어 가용한 후보(키/쿨다운/일일 소진 상태) 우선, 활성 요청 수가 적은 후보 우선, 별칭별 라운드로빈 커서 순서로 로드밸런싱·페일오버됩니다. 통합 슬롯 풀(OpenRouter/Kilo/OrcaRouter)은 제공사 카탈로그에 실제로 존재하는 모델인지 확인해 지원하지 않는 제공사 슬롯은 건너뜁니다(예: Kilo 전용 모델은 OpenRouter 슬롯 없이 Kilo로 직행). 비슷한 이름이라도 버전·크기·모달리티가 다른 모델은 별도로 남습니다. 관리용 키×모델 매트릭스와 제공자별 키 테스트 모델 목록은 운영 점검을 위해 내부 모델 ID를 유지합니다.
- `GET /health`: 헬스체크
- `GET /v1/models/status`: 실시간 모델 정책/모달리티/성능 집계(JSON, `?scope=all`로 speech/audio/video 포함 전체 출력)
- `GET /v1/models/key-matrix`: 키별 모델 사용 가능 여부 매트릭스(JSON, y/n)
- `GET /v1/models/live`: 실시간 모델 상태 페이지(웹)
- `GET /debug/keys`: 각 OpenRouter 키의 실시간 인플라이트(active) 요청 현황 조회
- `GET /debug/cooldown`: 현재 쿨다운 중인 키 목록 조회
- `GET /debug/quota`: 일일 소진된 키 목록 조회
- `GET /gateway/logs`: 관리 UI 요청 로그 조회(JSON). 인증 실패(`gateway-auth` 401)는 기본으로 숨기고, `?includeAuth=1` 또는 `?provider=gateway-auth`를 명시한 경우에만 포함한다
- `GET /v1/models/opencode-config`: 현재 무료 모델로 만든 OpenCode V2 설정 조각(JSON)
  - `?baseUrl=https://게이트웨이/v1`로 게이트웨이 주소를 지정할 수 있다(생략하면 요청 origin 사용)
  - `?refresh=1`로 모델 카탈로그 캐시를 강제 갱신한다
- `GET /v1/models/vscode-config`: VS Code `chatLanguageModels.json`용 Custom Endpoint 배열(JSON)
  - `?apiKeyInput=<VS Code 시크릿 입력 ID>`로 `${input:...}` 참조를 넣을 수 있다
  - `?baseUrl=`, `?refresh=1` 동일하게 지원

## T3 Code · OpenCode · IDE에서 사용하기

게이트웨이는 OpenAI 호환 `/v1/chat/completions`를 제공하므로 에이전트/IDE의 Custom Endpoint로 붙일 수 있다.
모델 목록도 `GET /v1/models`(object: `list`, 각 항목에 `object: "model"`, `owned_by`)로 제공한다.

### OpenCode / T3 Code

OpenCode는 범용 OpenAI 호환 서버의 `/v1/models`를 자동으로 읽지 않고 `opencode.json(c)`의
`providers.<id>.models` 맵을 요구한다. 게이트웨이가 그 맵을 만들어 주므로 모델이 바뀔 때마다
직접 수정할 필요가 없다.

```bash
# 인증 없이 호출 가능. 아래 출력에서 providers 블록을 opencode.jsonc에 병합한다.
curl -s 'https://<게이트웨이>/v1/models/opencode-config' > gateway-providers.json
```

생성되는 설정의 형태:

```jsonc title="opencode.jsonc"
{
  "$schema": "https://opencode.ai/config.json",
  "providers": {
    "opencode": {
      "name": "OpenCode (Reportist Gateway)",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://<게이트웨이>/v1",
        "apiKey": "{env:GATEWAY_SECRET}"
      },
      "models": {
        "hy4-flash-free": {
          "name": "OpenCode: Hy4 flash Free",
          "modelID": "opencode/hy4-flash-free",
          "capabilities": { "tools": true, "input": ["text", "image"], "output": ["text"] }
        }
      }
    },
    "openrouter": {
      "name": "OpenRouter (Reportist Gateway)",
      "package": "@opencode/ai/providers/openai-compatible",
      "settings": {
        "baseURL": "https://<게이트웨이>/v1",
        "apiKey": "{env:GATEWAY_SECRET}"
      },
      "models": {
        "inclusionai/ling-3.0-flash-fin:free": {
          "name": "InclusionAI: Ling 3.0 Flash Fin (free)"
        }
      }
    }
  }
}
```

- `GATEWAY_SECRET` 환경 변수를 OpenCode 서버 프로세스에 설정한다. 시크릿을 설정 파일에 쓰지 않는다.
- 저장 후 `/models`에서 `opencode/...`, `openrouter/...` 목록을 선택할 수 있다.
- `opencode`, `openrouter`는 OpenCode 내장 provider ID이므로 위 설정이 해당 provider를 덮어쓴다.
  무료 모델은 게이트웨이로 라우팅되고, 카탈로그의 유료 모델까지 함께 보일 수 있다.
  유료 모델을 그대로 쓰려면 다른 provider ID(예: `reportist`)를 사용하자.
- OpenCode는 설정 변경을 자동 감지한다. 반영이 안 될 때만 `/reload`를 실행한다.

### 범용 OpenAI 호환 IDE (VS Code Copilot 등)

- Custom Endpoint / Base URL: `https://<게이트웨이>/v1`
- API Key: `GATEWAY_SECRET` 값 (`Authorization: Bearer <secret>`)
- 모델 목록: `GET https://<게이트웨이>/v1/models` — 자동 discovery를 지원하는 클라이언트에서 사용한다.

게이트웨이는 `tools` / `tool_choice`와 `tool_calls`를 그대로 전달하므로 에이전트 루프도 동작한다.
단, 게이트웨이가 기대하는 모델 ID는 업스트림 원본 ID(`opencode/hy4-flash-free`,
`nvidia/nemotron-3.5-super-vl:free` 등)이므로 클라이언트가 `openrouter/...` 같은 접두를 붙여
보내면 자동 모델로 대체된다. OpenCode 설정의 `modelID` 매핑이 이 문제를 해결한다.

#### VS Code `chatLanguageModels.json` 자동 생성

VS Code Copilot의 Language Models 편집기는 `chatLanguageModels.json`을 사용하며,
`models[].id`를 그대로 요청 본문에 보낸다. 수동으로 쓰지 말고 아래 엔드포인트로
설정을 생성하자.

```bash
curl -s 'https://<게이트웨이>/v1/models/vscode-config?apiKeyInput=chat.lm.secret.기존ID' \
  > chatLanguageModels.json
```

반환되는 배열에는 다음이 들어 있다.

- `id`: 게이트웨이가 기대하는 원본 모델 ID (`opencode/...` 또는 `nvidia/...:free`)
- `name`: 모델 선택기에 보이는 `opencode/...`, `openrouter/...` 표시 이름
- `url`: `<게이트웨이>/v1/chat/completions`
- `toolCalling` / `vision`: 카탈로그 메타데이터 기준 실제 지원 여부
- `maxInputTokens`: 128,000 상한 (Copilot이 너무 큰 컨텍스트를 보내 끊기는 문제 방지)

`apiKeyInput`을 생략하면 `apiKey`가 `REPLACE_WITH_GATEWAY_SECRET`로 나온다.
VS Code UI에서 저장한 `${input:chat.lm.secret...}` 참조로 바꾸거나, 로컬 파일에
실제 시크릿을 넣어 사용한다. 시크릿을 저장소에 커밋하지 않는다.

### Claude Code

Claude Code는 Anthropic Messages API를 직접 호출하므로 게이트웨이의 `/v1/messages`와 `/v1/messages/count_tokens`를 사용하도록 환경 변수를 설정한다.

```bash
ANTHROPIC_BASE_URL=https://<게이트웨이>
ANTHROPIC_AUTH_TOKEN=<GATEWAY_SECRET>
ANTHROPIC_MODEL=deepseek-4.1
ANTHROPIC_SMALL_FAST_MODEL=deepseek-4.1
```

- `ANTHROPIC_AUTH_TOKEN`은 `Authorization: Bearer`로 전송되며, `x-api-key` 인증도 함께 지원한다.
- `deepseek-4.1` 요청은 공개 별칭 후보 풀로 확장되어 가용한 제공사를 우선하고 활성 요청이 적은 후보로 분산된다.
- `ANTHROPIC_MODEL`/`ANTHROPIC_SMALL_FAST_MODEL`을 지정하지 않아 Claude Code 기본 Claude 모델명(`claude-haiku-5-5` 등)이 그대로 들어와도, 카탈로그에 없으면 기본 공개 별칭 `deepseek-4.1` 후보 풀로 호환 라우팅한다.
- `tools`/`tool_choice`/tool_result 멀티턴, `stream: true` SSE, `thinking` 요청과 reasoning 출력 변환, 토큰 수 추정(`count_tokens`)을 지원한다.

### Gemini 키 추가하기 (OpenCode에서 gemini/* 선택)

Gemini API 키는 Consumer 웹앱(gemini.google.com)이 아니라 **Google AI Studio
(aistudio.google.com/apikey)** 에서 발급받는다. 웹앱 구독으로는 API 키가 나오지 않는다.

1. AI Studio에서 발급받은 키를 게이트웨이 관리 UI(`/gateway`)에서 제공자 `Gemini`로 등록한다.
   키는 DB 행만 유효하며 `.env`의 제공자 키는 읽지 않으므로,
   반드시 UI 또는 `gateway_api_keys(provider='gemini')` 행으로 등록해야 한다.
2. `GET /v1/models/opencode-config` 출력의 `providers.gemini` 블록을 `opencode.jsonc`에 병합한다.
   무료 쿼터가 있는 텍스트 모델(`gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`,
   `gemini-3.5-flash`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash`,
   `gemini-3-flash-preview`, `gemini-2.5-flash-lite`)만 `gemini/...` 이름으로 선택 목록에 뜬다.
   허용 목록은 `src/domain/models/GeminiModels.ts`에서 관리한다.
3. 선택하면 게이트웨이가 `gemini-` 접두를 감지해 Gemini 전용 어댑터로 직통 호출한다.
   `tools` / `tool_choice` / `tool_calls`(이전 호출·실행 결과 포함)를 Gemini 함수 호출 형식으로
   변환하므로 코딩 에이전트 루프가 동작한다.

주의:

- Gemini 모델은 **명시 선택 전용**이다. 모델 미지정(자동 선택) 후보에서는 제외되어
  게이트웨이의 기존 무료 모델 흐름과 다른 서비스의 쿼터를 건드리지 않는다.
  단, 모델을 지정하지 않은 요청에서 통합 풀(OpenRouter 등)이 전부 소진됐을 때는
  최후 폴백(`gemini-3.5-flash-lite`)을 유지한다. 모델을 명시한 요청은 대체 없이 실패 시 에러를 반환한다.
- 무료 티어는 키/프로젝트별로 일일 요청 한도(RPD)가 있다. 한도 소진 시 게이트웨이가
  해당 키를 쿨다운/일일 소진으로 표시하고 다음 등록 키로 넘어간다.
- 발급 직후 키는 AI Studio 프로젝트의 서비스 계정·결제 상태에 따라 401/403이 날 수 있다.
  관리 UI의 모델 테스트(`GET /gateway/models?provider=gemini`)로 키별 호출 가능 모델을 확인하자.

### Vaaya 키 추가하기 (vaaya/* 티어·무료 모델 직통)

Vaaya([vaaya.ai](https://vaaya.ai))는 선불 지갑 잔액에서 토큰당 과금하는 OpenAI 호환 라우터(`https://vaaya.ai/api/llm/v1`)다.

1. Vaaya 지갑에서 발급받은 키(`vaaya_sk_...`)를 관리 UI(`/gateway`)에서 제공자 `Vaaya`로 등록한다. 먼저 `supabase/migration_vaaya_provider.sql`을 Supabase SQL Editor에서 실행해 CHECK 제약을 넓혀야 등록이 성공한다.
2. `GET /v1/models`에는 Vaaya **무료** 모델만 노출된다: 일 200,000 토큰 무료 라우터 `vaaya/free`와 `:free` 접미사 모델(예: `openai/gpt-oss-120b:free`). 음성 합성(`hexgrad/kokoro-82m:free`)·전사(`openai/whisper-large-v3-turbo:free`) 전용 모델도 같은 카탈로그에 실린다.
3. 유료 티어 별칭 `vaaya/cheap`·`vaaya/mid`·`vaaya/best`와 유료 모델은 카탈로그에 올리지 않는다(테스트 클릭 과금 방지). 다만 모델을 이름으로 직접 지정하면 Vaaya 직통으로 호출된다.

주의:

- Vaaya는 **명시 선택 전용 직통**이다. 통합 슬롯 풀(OpenRouter/Kilo/OrcaRouter)에는 넣지 않았으므로 모델 미지정(자동 선택) 요청이 지갑 잔액을 몰래 소진하지 않는다. `vaaya/free` 같은 Vaaya 전용 무료 모델도 자동 후보에서 제외된다.
- 무료 한도를 넘기면 Vaaya가 429를 반환하고, 게이트웨이는 해당 키를 쿨다운한 뒤 다음 Vaaya 키로 넘어간다. 등록된 Vaaya 키가 없으면 명시 요청은 소진 에러로 끝난다.

### SandBase 키 추가하기 (언어 모델 명시 선택 직통)

SandBase([sandbase.ai](https://www.sandbase.ai))는 한 키로 LLM·이미지/비디오 모델과 데이터 API를 토큰당 과금으로 호출하는 OpenAI 호환 라우터(`https://api.sandbase.ai/v1`)다. 게이트웨이는 이 중 **언어 모델(chat completions)만** 연동한다.

1. SandBase 콘솔에서 발급받은 키(`sb-...` 또는 `sk-...`)를 관리 UI(`/gateway`)에서 제공자 `SandBase`로 등록한다. 먼저 `supabase/migration_sandbase_provider.sql`을 Supabase SQL Editor에서 실행해 CHECK 제약을 넓혀야 등록이 성공한다.
2. `GET /v1/models`에는 등록된 SandBase 키로 `GET /v1/models?type=llm`을 조회해 얻은 언어 모델 중 **무료 모델(`:free` 접미사)만** 노출된다(예: `deepseek/deepseek-v4.1-flash:free`, `z-ai/glm-5.3-flash:free`). 관리 UI 테스트 목록도 같은 기준이라 유료 모델은 목록에 뜨지 않는다. 목록 조회에 인증이 필수라 SandBase 키가 등록되기 전에는 카탈로그에 나타나지 않는다.
3. 모델을 이름으로 직접 지정하면 SandBase 직통으로 호출된다. `sandbase/` 접두를 붙인 이름(`sandbase/deepseek/deepseek-v4-flash`)도 같은 모델로 취급한다 — 유료 모델도 이름으로 지정하면 호출되지만, 무료 모델은 접두 없이 이름 그대로 지정하면 된다.

주의:

- SandBase는 **명시 선택 전용 직통**이다. 통합 슬롯 풀(OpenRouter/Kilo/OrcaRouter)에는 넣지 않았으므로 모델 미지정(자동 선택) 요청이 지갑 잔액이나 일 100콜 무료 쿼터를 몰래 소진하지 않는다. SandBase 언어 모델도 자동 후보에서 제외된다.
- 유료 모델은 카탈로그와 관리 UI 테스트 목록에서 제외한다(테스트 클릭 과금 방지). 다만 이름으로 직접 지정하면 그대로 과금 호출된다.
- SandBase가 402(지출 한도)·429를 반환하면 게이트웨이는 해당 키를 쿨다운한 뒤 다음 SandBase 키로 넘어간다. 등록된 SandBase 키가 없으면 SandBase 전용 모델의 명시 요청은 소진 에러로 끝난다.
- 이미지/비디오 모델과 데이터 API는 연동하지 않는다. 언어 모델 목록(`type=llm`)만 카탈로그에 올린다.

### TokenHarbor 키 추가하기 (무료 모델 명시 선택 직통)

TokenHarbor([tokenharbor.ai](https://tokenharbor.ai))는 선불 지갑 잔액에서 토큰당 과금하는 OpenAI 호환 라우터(`https://tokenharbor.ai/v1`)다.

1. TokenHarbor 콘솔에서 발급받은 키를 관리 UI(`/gateway`)에서 제공자 `TokenHarbor`로 등록한다. 먼저 `supabase/migration_tokenharbor_moonmath_naga_xkiro_provider.sql`을 Supabase SQL Editor에서 실행해 CHECK 제약을 넓혀야 등록이 성공한다.
2. `GET /v1/models`에는 등록된 TokenHarbor 키로 `GET /v1/models`를 조회해 얻은 모델 중 **무료 모델만** 노출된다(`isFree=true`이거나 `priceIn`/`priceOut`이 0인 모델, `:free` 접미사 모델 포함). 관리 UI 테스트 목록도 같은 기준이라 유료 모델은 목록에 뜨지 않는다. 목록 조회에 인증이 필수라 TokenHarbor 키가 등록되기 전에는 카탈로그에 나타나지 않는다.
3. 모델을 이름으로 직접 지정하면 TokenHarbor 직통으로 호출된다. `tokenharbor/` 접두를 붙인 이름(`tokenharbor/deepseek/deepseek-v4-pro`)도 같은 모델로 취급한다 — 유료 모델도 이름으로 지정하면 호출되지만, 무료 모델은 접두 없이 이름 그대로 지정하면 된다.

주의:

- TokenHarbor는 **명시 선택 전용 직통**이다. 통합 슬롯 풀에는 넣지 않으므로 모델 미지정(자동 선택) 요청이 지갑 잔액을 지출하지 않는다. TokenHarbor 전용 무료 모델도 자동 후보에서 제외된다.
- 유료 모델은 카탈로그와 관리 UI 테스트 목록에서 제외한다(테스트 클릭 과금 방지). 다만 이름으로 직접 지정하면 그대로 과금 호출된다.
- TokenHarbor가 402(잔액 부족)·429를 반환하면 게이트웨이는 해당 키를 쿨다운한 뒤 다음 TokenHarbor 키로 넘어간다. 등록된 TokenHarbor 키가 없으면 TokenHarbor 전용 모델의 명시 요청은 소진 에러로 끝난다.

### MoonMath(Zro) 키 추가하기 (전 모델 명시 선택 직통)

MoonMath([moonmath.ai](https://moonmath.ai))의 Zro 엔드포인트(`https://zro.moonmath.ai/v1`)는 플랜 예산에서 토큰당 과금하는 OpenAI 호환 라우터이며, 무료 모델이 없다.

1. MoonMath 콘솔에서 발급받은 키를 관리 UI(`/gateway`)에서 제공자 `MoonMath`로 등록한다. 먼저 `supabase/migration_tokenharbor_moonmath_naga_xkiro_provider.sql`을 Supabase SQL Editor에서 실행해야 한다.
2. `GET /v1/models`에는 등록된 MoonMath 키로 `GET /v1/models`를 조회해 얻은 **전 채팅 모델**이 노출된다(유료 모델 포함 — 무료 티어가 없어 제외 기준이 다르다). `zro/` 접두 별칭(`zro/deepseek-v4.1-flash`)은 원본 id가 함께 있을 때 중복이라 제외하고, 가상 라우터 `auto`는 그대로 노출한다. 관리 UI 테스트 목록도 같은 기준이다. 목록 조회에 인증이 필수라 MoonMath 키가 등록되기 전에는 카탈로그에 나타나지 않는다.
3. 모델을 이름으로 직접 지정하면 MoonMath 직통으로 호출된다. `moonmath/` 접두를 붙인 이름(`moonmath/deepseek-v4-pro`)도 같은 모델로 취급한다.

주의:

- MoonMath는 **명시 선택 전용 직통**이다. 통합 슬롯 풀에는 넣지 않으므로 모델 미지정(자동 선택) 요청이 플랜 예산을 소진하지 않는다. MoonMath 모델도 자동 후보에서 제외된다.
- 노출되는 전 모델이 플랜 예산 과금이므로, 관리 UI 테스트 클릭만으로도 해당 모델이 과금될 수 있다.
- MoonMath가 402(예산 초과)·429를 반환하면 게이트웨이는 해당 키를 쿨다운한 뒤 다음 MoonMath 키로 넘어간다. 등록된 MoonMath 키가 없으면 MoonMath 전용 모델의 명시 요청은 소진 에러로 끝난다.

### ElectronHub 키 추가하기 (무료 `:free` 모델 명시 선택 직통)

ElectronHub([electronhub.ai](https://api.electronhub.ai))는 무료 플랜(Neutrinos)에서 OpenAI 호환 라우터(`https://api.electronhub.ai/v1`)로 일부 **무료 `:free` 모델**을 제공한다. 무료 플랜은 Discord 계정 인증이 필요하고, `:free` 모델은 분당 5요청·하루 10,000요청 한도가 있다.

1. ElectronHub 콘솔에서 발급받은 키(`ek-...`)를 관리 UI(`/gateway`)에서 제공자 `ElectronHub`로 등록한다. 먼저 `supabase/migration_electronhub_provider.sql`을 Supabase SQL Editor에서 실행해야 한다.
2. `GET /v1/models`에는 공개 목록(`GET /v1/models`)에서 **무료 모델만** 노출된다: id가 `:free`로 끝나고 `pricing.type='per_request'`(요청당 Neutrinos 계수)이며 `/v1/chat/completions` 엔드포인트를 지원하는 모델(예: `deepseek-v4.1-flash:free`). `deepseek-v4.1-flash-1214` 같은 `per_million_tokens` 유료 모델은 제외한다. 관리 UI 테스트 목록도 같은 기준이라 유료 모델은 목록에 뜨지 않는다.
3. 모델을 이름으로 직접 지정하면 ElectronHub 직통으로 호출된다. `electronhub/` 접두를 붙인 이름(`electronhub/deepseek-v4.1-flash-1214`)도 같은 모델로 취급한다 — 유료 모델도 이름으로 지정하면 과금 호출되지만, 무료 모델은 접두 없이 이름 그대로 지정하면 된다.

주의:

- ElectronHub는 **명시 선택 전용 직통**이다. 통합 슬롯 풀에는 넣지 않으므로 모델 미지정(자동 선택) 요청이 과금 모델로 새지 않는다. ElectronHub 전용 무료 모델도 자동 후보에서 제외된다.
- 유료 모델은 카탈로그와 관리 UI 테스트 목록에서 제외한다(테스트 클릭 과금 방지). 다만 이름으로 직접 지정하면 그대로 과금 호출된다.
- 무료 모델은 공유 용량이라 큐잉·지연·거절이 있을 수 있고 프롬프트가 학습에 쓰일 수 있다.

### xKiro 키 추가하기 (무료 채팅 모델 명시 선택 직통)

xKiro([xkiro.com](https://api.xkiro.com))는 플랜/지갑 과금 OpenAI 호환 라우터(`https://api.xkiro.com/v1`)로, 일부 **무료 채팅 모델**을 제공한다.

1. xKiro 콘솔에서 발급받은 키를 관리 UI(`/gateway`)에서 제공자 `xKiro`로 등록한다. 먼저 `supabase/migration_tokenharbor_moonmath_naga_xkiro_provider.sql`을 Supabase SQL Editor에서 실행해야 한다.
2. `GET /v1/models`에는 공개 목록(`GET /v1/models`)에서 **무료 채팅 모델만** 노출된다: `access_tier`가 `free`이고 채팅 모델(`modality=chat`)이며 가격이 0인 모델(예: `deepseek/deepseek-v4.1-flash-free`). `access_tier`가 `free`여도 가격이 붙은 모델은 제외한다. 관리 UI 테스트 목록도 같은 기준이라 유료 모델은 목록에 뜨지 않는다.
3. 모델을 이름으로 직접 지정하면 xKiro 직통으로 호출된다. `xkiro/` 접두를 붙인 이름(`xkiro/deepseek/deepseek-v4-pro`)도 같은 모델로 취급한다 — 유료 모델도 이름으로 지정하면 호출되지만, 무료 모델은 접두 없이 이름 그대로 지정하면 된다.

주의:

- xKiro는 **명시 선택 전용 직통**이다. 통합 슬롯 풀에는 넣지 않으므로 모델 미지정(자동 선택) 요청이 지갑 잔액을 소진하지 않는다. xKiro 전용 무료 모델도 자동 후보에서 제외된다.
- 유료 모델은 카탈로그와 관리 UI 테스트 목록에서 제외한다(테스트 클릭 과금 방지). 다만 이름으로 직접 지정하면 그대로 과금 호출된다.
- xKiro가 402(잔액 부족)·429를 반환하면 게이트웨이는 해당 키를 쿨다운한 뒤 다음 xKiro 키로 넘어간다. 등록된 xKiro 키가 없으면 xKiro 전용 모델의 명시 요청은 소진 에러로 끝난다.

한글이 포함된 요청을 Windows curl로 테스트할 때는 `-d`에 한글을 직접 넣지 말고
UTF-8(JSON, BOM 없음) 파일을 만들어 `--data-binary @body.json`으로 보내야 한다.
게이트웨이는 UTF-8을 그대로 전달하며, 터미널 코드페이지 때문에 깨지는 것은 클라이언트 문제다.
