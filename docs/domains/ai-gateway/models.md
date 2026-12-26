# AI-Gateway 지원 모델 목록

## 주력 모델: inclusionai/ling-3.0-flash-fin:free

금융 및 투자 분석에 특화된 고성능 무료 모델로, 13인의 투자 거장 페르소나 분석과 마스터 투자 보고서 작성에 최적화되어 있습니다.

| 모델 ID | 특징 | 제공사 폴백 순서 |
|:---|:---|:---|
| `inclusionai/ling-3.0-flash-fin:free` | 금융·재무 특화 무료 LLM | 1. OpenRouter → 2. Cline → 3. Kilo |

**OpenRouter 필수 헤더**:
```http
HTTP-Referer: https://reportist.kr
X-Title: Reportist
```

## 공개 모델 목록의 중복 별칭

`GET /v1/models`, `GET /v1/models/status`, OpenCode/VS Code 설정은 제공자별 원본 ID를 그대로 나열하지 않고, 정규화된 모델 ID 코어와 표시명·출력 모달리티가 일치하며 공통 입력 모달리티가 있는 후보만 공개 별칭으로 합칩니다. 별칭 요청은 해당 내부 모델 ID 후보들로 확장되어 가용성·활성 요청 수·라운드로빈 커서에 따라 분산되고, 기존 키 로테이션과 쿨다운/폴백 정책을 따릅니다.

- 예: `meta/muse-ember-1.1:free`, `opencode/muse-ember-1.1-free` → `muse-ember-1.1`
- DeepSeek V4.1 Flash 계열 변형(`deepseek-v4.1-flash`, `deepseek/deepseek-v4.1-flash:free`, `opencode/deepseek-v4.1-flash-free` 등)만 `deepseek-4.1` 하나로 노출하며, V4 등 다른 버전 변형(`deepseek-v4-flash-0731`, `deepseek-v4-flash:free`)은 별도로 유지
- 통합 슬롯 풀(OpenRouter/Kilo/OrcaRouter)은 제공사 카탈로그 멤버십을 확인해 해당 모델을 제공하지 않는 슬롯은 건너뜀 (예: Kilo 전용 모델은 OpenRouter 슬롯 없이 Kilo로 직행)
- 명시 모델 요청은 카탈로그의 입력 모달리티도 사전 검증한다. 텍스트 전용 모델에 이미지 입력이 오면 업스트림 400(`does not accept image input`)을 받기 전에 대체 없이 종료한다
- 공개 별칭 후보 중 Vaaya 후보는 요청 본문이 512KB를 넘으면 건너뛴다 (Vaaya 업스트림 413 `Request body exceeds 512KB` 사전 회피). 다른 후보가 없으면 그대로 시도한다
- 별칭 메타데이터는 후보들의 최신 생성일, 최대 컨텍스트, 지원 도구/추론/구조화 출력 플래그와 파라미터·effort를 합집합/OR로 집계
- 버전, 크기, 출력 모달리티가 다르거나 정체성이 모호한 모델은 합치지 않음
- `/v1/models/key-matrix` 및 `/gateway/models`는 운영 진단을 위해 제공자별 원본 ID 유지

## Anthropic Claude Code 호환

- `POST /v1/messages`: `top_p`/`stop_sequences` 전달, `thinking`/`output_config.effort` → `reasoning_effort` 매핑, reasoning 응답을 Anthropic thinking 블록과 `thinking_delta`/`signature_delta` SSE 이벤트로 변환
- `POST /v1/messages/count_tokens`: 인증된 Claude Code 토큰 수 추정 엔드포인트(`{ input_tokens }` 반환)
- 인증은 `Authorization: Bearer <GATEWAY_SECRET>` 또는 `x-api-key: <GATEWAY_SECRET>` 모두 지원
- 사용 예: `ANTHROPIC_BASE_URL=https://<게이트웨이>`, `ANTHROPIC_AUTH_TOKEN=<GATEWAY_SECRET>`, `ANTHROPIC_MODEL=deepseek-4.1`
- `ANTHROPIC_MODEL`/`ANTHROPIC_SMALL_FAST_MODEL`을 지정하지 않아 Claude Code 기본 Claude 모델명(`claude-haiku-5-5` 등)이 그대로 들어와도, 카탈로그에 없으면 기본 공개 별칭 `deepseek-4.1` 후보 풀로 호환 라우팅한다 (무료 풀에 Claude 모델이 없기 때문). 이 호환 라우팅은 세션 스티키 라우팅의 `deepseek-4.1` 스코프를 공유한다.

---

## FIFO 순환 큐 (Circular Queue) 기반 키 로테이션

특정 1번 키에만 요청이 편중되는 병목을 방지하기 위해 **FIFO 순환 큐** 방식으로 키를 관리합니다:
1. 큐의 맨 앞(Head)에 있는 유휴 키를 꺼내어 요청을 수행합니다.
2. 요청 시작(`acquireKey`) 및 완료(`releaseKey`) 시 해당 키를 **큐의 맨 마지막(Tail)에 집어넣습니다**.
3. 따라서 10개 이상의 요청이 동시에 또는 연속으로 발생해도 1번키 → 2번키 → 3번키 ... N번키 순으로 고르게 순환 분산됩니다.

---

## 환경변수 설정

`.env.local` 또는 배포 환경변수에 콤마로 연결하여 등록:

```bash
# OpenRouter 다중 키 (5개~10개 이상 권장)
OPENROUTER_API_KEY=sk-or-v1-xxx1,sk-or-v1-xxx2,sk-or-v1-xxx3,sk-or-v1-xxx4,sk-or-v1-xxx5

# 게이트웨이 시크릿 및 Supabase (필수)
GATEWAY_SECRET=your-secret
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-key
```
