// types.ts

// ─────────────────────────────────────────────
// 제공사 및 모델 정의
// ─────────────────────────────────────────────

export type LLMProvider =
  | 'cline'
  | 'kilo'
  | 'openrouter'
  | 'gemini'
  | 'opencode'
  | 'orcarouter'
  | 'vaaya'
  | 'sandbase'
  | 'tokenharbor'
  | 'moonmath'
  | 'naga'
  | 'xkiro'
  | 'huggingface';

export type UserPassThroughProvider =
  | 'openai'
  | 'claude'
  | 'anthropic'
  | 'gemini'
  | 'cline'
  | 'kilo'
  | 'openrouter'
  | 'orcarouter'
  | 'vaaya'
  | 'sandbase'
  | 'tokenharbor'
  | 'moonmath'
  | 'naga'
  | 'xkiro'
  | 'huggingface'
  | 'deepseek'
  | 'grok'
  | 'xai'
  | 'qwen'
  | 'glm'
  | 'kimi'
  | 'moonshot'
  | 'minimax'
  | 'mimo'
  | 'muse'
  | 'custom';

export interface UserPassThroughConfig {
  provider: UserPassThroughProvider | string;
  apiKey: string;
  model?: string;
  baseUrl?: string;
}

export interface ModelConfig {
  provider: LLMProvider;
  modelId: string;
  displayName: string;
}

export const FALLBACK_CHAIN: ModelConfig[] = [
  // 1순위: Ling 3.0 Flash Fin — 금융 특화, 121 t/s 초고속, thinking 없이 깔끔한 output
  {
    provider: 'openrouter',
    modelId: 'inclusionai/ling-3.0-flash-fin:free',
    displayName: 'OpenRouter/Ling-3.0-Flash-Fin',
  },
  {
    provider: 'cline',
    modelId: 'inclusionai/ling-3.0-flash-fin:free',
    displayName: 'Cline/Ling-3.0-Flash-Fin',
  },
  {
    provider: 'kilo',
    modelId: 'inclusionai/ling-3.0-flash-fin:free',
    displayName: 'Kilo/Ling-3.0-Flash-Fin',
  },
  // 2순위: NVIDIA Nemotron 3 Super (120B/A12B) — 무료, 262K context, 69 t/s 초고속
  {
    provider: 'openrouter',
    modelId: 'nvidia/nemotron-3-super-120b-a12b:free',
    displayName: 'OpenRouter/Nemotron-3-Super-120B',
  },
  {
    provider: 'cline',
    modelId: 'nvidia/nemotron-3-super-120b-a12b:free',
    displayName: 'Cline/Nemotron-3-Super-120B',
  },
  {
    provider: 'kilo',
    modelId: 'nvidia/nemotron-3-super-120b-a12b:free',
    displayName: 'Kilo/Nemotron-3-Super-120B',
  },
  // 3순위 (fallback): Dots3-Note Preview — thinking 모델, 응급 fallback용
  {
    provider: 'openrouter',
    modelId: 'dots-studio/dots-3-note-preview:free',
    displayName: 'OpenRouter/Dots3-Note-Preview',
  },
  {
    provider: 'cline',
    modelId: 'dots-studio/dots-3-note-preview:free',
    displayName: 'Cline/Dots3-Note-Preview',
  },
  {
    provider: 'kilo',
    modelId: 'dots-studio/dots-3-note-preview:free',
    displayName: 'Kilo/Dots3-Note-Preview',
  },
];

// ─────────────────────────────────────────────
// API 키 관리
// ─────────────────────────────────────────────

export interface ApiKeyPool {
  provider: LLMProvider;
  keys: string[];
}

export interface KeySlot {
  provider: LLMProvider;
  key: string;
}

// ─────────────────────────────────────────────
// OpenAI 규격 입출력 (공통 인터페이스)
// ─────────────────────────────────────────────

export type MessageContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'auto' | 'low' | 'high' } }
  | { type: 'input_audio'; input_audio: { data: string; format: string } }
  | { type: 'video_url'; video_url: { url: string } }
  | { type: string; [key: string]: unknown };

export interface ChatFunctionCall {
  name: string;
  arguments: string;
  [key: string]: unknown;
}

export interface ChatToolCall {
  id: string;
  type: 'function' | (string & {});
  function: ChatFunctionCall;
  [key: string]: unknown;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool' | (string & {});
  content: string | MessageContentPart[] | unknown;
  /** 도구 호출 결과 메시지가 어떤 tool_calls에 대한 응답인지 연결하는 ID. */
  tool_call_id?: string;
  /** 어시스턴트 메시지가 요청한 도구 호출 목록. */
  tool_calls?: ChatToolCall[];
  name?: string;
  refusal?: string | null;
  /** DeepSeek 등 일부 제공사가 별도 필드로 돌려주는 추론 과정. */
  reasoning_content?: string;
  reasoning?: string;
}

/** OpenAI 호환 tools 배열. 제공사별 확장 필드를 허용하기 위해 느슨하게 유지한다. */
export type ChatToolDefinition = Record<string, unknown>;

export type ReasoningEffortLevel =
  | 'none'
  | 'low'
  | 'medium'
  | 'high'
  | 'extra'
  | 'max'
  | '낮음'
  | '중간'
  | '높음'
  | '엑스트라'
  | '최대';

/** OpenAI 구조화 출력 형식. 타입드 JSON(Decision Card 등) 스키마를 깨지지 않게 전달한다. */
export type ChatResponseFormat =
  | { type: 'text' | 'json_object' }
  | {
      type: 'json_schema';
      json_schema: { name: string; schema: Record<string, unknown>; strict?: boolean };
    };

export interface ChatRequest {
  model?: string;
  messages: ChatMessage[];
  temperature?: number;
  top_p?: number;
  stop?: string | string[];
  max_tokens?: number;
  stream?: boolean;
  reasoning_effort?: ReasoningEffortLevel | string;
  data_collection?: 'allow' | 'deny';
  zdr?: boolean;
  /** OpenAI 호환 tool 정의 목록. 있으면 upstream으로 그대로 전달한다. */
  tools?: ChatToolDefinition[];
  /** 'auto' | 'none' | 'required' 또는 제공사별 객체 형태. */
  tool_choice?: string | Record<string, unknown>;
  /** 구조화 출력 형식. 명시한 경우에만 OpenAI 호환 upstream으로 그대로 전달한다. */
  response_format?: ChatResponseFormat;
}

// ─────────────────────────────────────────────
// 이미지 생성 (OpenRouter /api/v1/images)
// ─────────────────────────────────────────────

export interface ImageGenerationRequest {
  model?: string;
  prompt: string;
  n?: number;
  aspect_ratio?: string;
  /** OpenAI 표준 크기 (예: '1024x1024'). aspect_ratio가 없을 때 변환해 쓴다. */
  size?: string;
  /** OpenAI 표준 응답 형식. /v1/images/generations 응답 변환에만 쓴다. */
  response_format?: 'url' | 'b64_json';
  data_collection?: 'allow' | 'deny';
  zdr?: boolean;
}

export interface GeneratedImageData {
  /** 화면에 바로 표시할 수 있는 data URL (data:image/...;base64,...) */
  url: string;
  mediaType: string;
}

export interface ImageGenerationResponse {
  created: number;
  data: GeneratedImageData[];
  usage?: Record<string, unknown>;
}

// ─────────────────────────────────────────────
// 음성 합성 / 전사 (OpenAI 호환, OpenRouter /api/v1/audio/*)
// ─────────────────────────────────────────────

export interface SpeechGenerationRequest {
  model?: string;
  input: string;
  voice?: string;
  /** BCP 47 언어 태그. provider option으로 언어를 받는 모델에서만 업스트림에 전달된다. */
  language?: string;
  instructions?: string;
  response_format?: string;
  speed?: number;
  stream_format?: string;
  output_delivery?: string;
  timestamp_granularities?: string[];
}

export interface SpeechGenerationResult {
  contentType: string;
  body: ArrayBuffer;
  generationId?: string;
}

export interface TranscriptionRequest {
  model?: string;
  file: Blob;
  filename?: string;
  language?: string;
  prompt?: string;
  temperature?: number;
  response_format?: string;
  timestamp_granularities?: string[];
  diarize?: boolean;
  keyterms?: string[];
}

export interface TranscriptionResponse {
  text: string;
  language?: string;
  duration?: number;
  segments?: Array<{ start: number; end: number; text: string }>;
  words?: Array<{ word: string; start: number; end: number }>;
  usage?: Record<string, unknown>;
}

// ─────────────────────────────────────────────
// 음악 생성 (Hugging Face ZeroGPU Space, ACE-Music)
// ─────────────────────────────────────────────

export interface MusicGenerationRequest {
  model?: string;
  /** 곡의 스타일·분위기·악기 설명 (Space caption) */
  prompt: string;
  /** 가사 (선택, 비우면 연주곡) */
  lyrics?: string;
  /** 곡 길이(초). 10~240 범위로 보정된다. */
  seconds?: number;
  /** 시드 (-1이면 매번 무작위) */
  seed?: number;
}

export interface MusicGpuUsage {
  /** 이번 음악 생성에 실제로 차감된 GPU 시간(초). 전·후 쿼터 차이로 계산한다. */
  usedSeconds?: number;
  /** 생성 직후 해당 키의 남은 ZeroGPU 쿼터(초). */
  remainingSeconds?: number;
  /** 해당 키의 일일 기본 ZeroGPU 할당량(초). */
  baseSeconds?: number;
  /** 해당 키의 쿼터 리셋 시각(ISO 8601). */
  resetsAt?: string | null;
  /** 기본 쿼터 초과 후 유료 크레딧으로 쓴 GPU 시간(초). */
  overquotaUsedSeconds?: number;
  /** 생성에 사용된 Hugging Face 키 해시(뒤 8자). */
  keyHash: string;
  /** 생성에 사용된 Hugging Face 키 별칭(있으면). */
  keyAlias?: string | null;
}

export interface MusicGenerationResult {
  contentType: string;
  body: ArrayBuffer;
  model: string;
  /** 실제 생성 길이(초). Space가 길이를 알려주지 않으면 요청 길이와 같다. */
  seconds: number;
  /** 클라이언트가 요청한 목표 길이(초). */
  requestedSeconds?: number;
  /** Space status에서 파싱한 실제 생성 길이(초). */
  actualSeconds?: number;
  /** Space가 실제로 사용한 시드. */
  seed?: number;
  generationId?: string;
  /** 이번 호출에 쓰인 키의 ZeroGPU 사용량·잔여량 정보. */
  gpuUsage?: MusicGpuUsage;
}

// ─────────────────────────────────────────────
// 영상 생성 (Hugging Face ZeroGPU Space, Lightricks LTX-2.3 Distilled)
// ─────────────────────────────────────────────

export type ZeroGpuUsage = MusicGpuUsage;
export type VideoAspectRatio = '16:9' | '9:16' | '1:1';
export type VideoQuality = 'standard' | 'high';
export type VideoGenerationMode = 't2v' | 'i2v' | 'loop' | 'flf';

export interface VideoGenerationRequest {
  model?: string;
  /** 만들고 싶은 장면·움직임·오디오 설명 */
  prompt: string;
  /** 영상 길이(초). 1~10 범위로 보정된다. */
  seconds?: number;
  /** 화면 비율 (기본 '16:9') */
  aspect_ratio?: VideoAspectRatio;
  /** 해상도 프리셋 ('standard'=768×512 저차감 기본, 'high'=1536×1024 고화질) */
  quality?: VideoQuality;
  /** 직접 해상도 지정(선택, 64의 배수로 보정) */
  width?: number;
  height?: number;
  /** Space 내 프롬프트 자동 보강 여부(기본 false — GPU 시간 절약) */
  enhance_prompt?: boolean;
  /** 시드 (생략 또는 음수면 무작위) */
  seed?: number;
  /** 선택적 이미지→영상(I2V) 기준 이미지 (data URL 또는 http(s) URL) */
  image?: string;
  /** 선택적 마지막 프레임 이미지 (First-Last-Frame 전환용, data URL 또는 http(s) URL) */
  last_image?: string;
  /** true이면 첨부한 image를 첫 프레임과 마지막 프레임에 동일 고정해 무한 반복 루프 영상을 생성한다. */
  loop?: boolean;
}

export interface VideoGenerationResult {
  contentType: string;
  body: ArrayBuffer;
  model: string;
  seconds: number;
  width: number;
  height: number;
  aspectRatio: VideoAspectRatio;
  quality: VideoQuality;
  mode: VideoGenerationMode;
  loop: boolean;
  seed?: number;
  generationId?: string;
  gpuUsage?: ZeroGpuUsage;
}

export interface FreeModelMeta {
  id: string;
  name: string;
  providerName: string;
  created: number;
  createdDate: string;
  daysAgo: number;
  contextLength: number;
  contextLengthFormatted: string;
  description: string;
  modality: string;
  inputModalities?: string[];
  /** 모델이 생성하는 출력 모달리티 (예: ['image'], ['text']) */
  outputModalities?: string[];
  /** 텍스트 프롬프트로 이미지를 생성하는 모델 여부 */
  isImageGenerationModel?: boolean;
  /** 텍스트를 음성으로 합성하는 전용 TTS 모델 여부 */
  isSpeechGenerationModel?: boolean;
  /** 오디오를 텍스트로 전사하는 전용 STT 모델 여부 */
  isTranscriptionModel?: boolean;
  /** 텍스트 설명으로 음악을 생성하는 전용 모델 여부 */
  isMusicGenerationModel?: boolean;
  /** 텍스트·이미지로 영상을 생성하는 전용 모델 여부 */
  isVideoGenerationModel?: boolean;
  intelligenceIndex?: number | null;
  codingIndex?: number | null;
  agenticIndex?: number | null;
  supportedEfforts?: string[];
  defaultEffort?: string | null;
  reasoningMandatory?: boolean;
  /** 추론(thinking) 지원 여부 */
  supportsReasoning?: boolean;
  /** 도구 호출 지원 여부 */
  supportsTools?: boolean;
  /** 구조화 출력 지원 여부 */
  supportsStructuredOutput?: boolean;
  /** 모델 패밀리 태그 (gemini/qwen/deepseek/nvidia/glm 등). 이종 패밀리 팬아웃/교차 감사 라우팅용. */
  modelFamily?: string;
  /** 추론 on/off 토글 지원 여부 */
  reasoningToggle?: boolean;
  /** 모델 상세 스펙 문서 URL */
  docsUrl?: string;
  /** OpenRouter 제공사 데이터 정책 (학습/보관 관련) */
  dataPolicy?: ModelDataPolicy;
  /** p50 기준 추론 속도(tokens/sec) */
  speedTokensPerSecond?: number | null;
  /** p50 기준 첫 토큰 지연(ms) */
  latencyMs?: number | null;
  intelligenceTier: string;
  parametersSummary: string;
  supportedParameters: string[];
}

export interface ModelDataPolicy {
  training?: boolean;
  trainingOpenRouter?: boolean;
  retainsPrompts?: boolean;
  retentionDays?: number | null;
  safetyRetention?: boolean;
}

export interface ChatChoice {
  index: number;
  message: ChatMessage;
  finish_reason: 'stop' | 'length' | 'content_filter' | 'tool_calls' | 'function_call' | 'error';
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  /** 프롬프트 토큰 중 캐시에서 읽은 토큰 수 (OpenAI/DeepSeek 공통 정규화) */
  cached_tokens?: number;
  /** 캐시 생성에 사용한 입력 토큰 수 (Anthropic 계열) */
  cache_creation_tokens?: number;
  prompt_tokens_details?: { cached_tokens?: number };
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export interface ChatResponse {
  id: string;
  object: 'chat.completion';
  model: string;
  choices: ChatChoice[];
  usage: ChatUsage;
}

// ─────────────────────────────────────────────
// 에러 관련
// ─────────────────────────────────────────────

export type ErrorCategory =
  | 'rpm_exceeded'
  | 'tpm_exceeded'
  | 'daily_exhausted'
  | 'context_too_long'
  | 'output_too_long'
  | 'reasoning_exhausted'
  | 'reasoning_mandatory'
  | 'safety_filter'
  | 'unauthorized'
  | 'insufficient_credits'
  | 'forbidden'
  | 'model_not_found'
  | 'provider_rejected'
  | 'server_overloaded'
  | 'timeout'
  | 'network_error'
  | 'invalid_output_language'
  | 'unknown';

export interface GatewayAttempt {
  provider: LLMProvider;
  modelId: string;
  apiKeyHash: string;
  httpStatus: number;
  errorCategory: ErrorCategory;
  errorSnippet: string;
  attemptedAt: string;
}

export interface GatewayError {
  error: {
    code:
      | 'GATEWAY_ALL_EXHAUSTED'
      | 'GATEWAY_AUTH_FAILED'
      | 'GATEWAY_MODEL_NOT_SUPPORTED'
      | 'GATEWAY_OPENCODE_EXHAUSTED'
      | 'GATEWAY_REQUEST_ABORTED'
      | 'GATEWAY_OUTPUT_LANGUAGE_REJECTED';
    message: string;
    type: 'gateway_error';
    attempts: GatewayAttempt[];
  };
}

export interface ProviderConfig {
  baseUrl: string;
  apiKeys: string[];
  defaultHeaders?: Record<string, string>;
  /** 키를 Authorization 대신 지정한 헤더로 전달할 때 사용 (브릿지의 X-OpenCode-Api-Key). */
  keyHeaderName?: string;
  queryAuth?: boolean;
  transformResponse?: (raw: unknown) => ChatResponse;
}
