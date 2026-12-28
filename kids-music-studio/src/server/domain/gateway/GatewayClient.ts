// reportist-ai-gateway HTTP 클라이언트 (서버 전용).
// 텍스트 기획(chat), 음악 생성(audio/music), 쿼터 조회(quota), 루프 영상(videos/generations)을 호출한다.

import {
  HUGGINGFACE_VIDEO_MODEL_ID,
} from './constants.ts';

export const MUSIC_MODEL_ID = 'huggingface/ace-music-v1-flash';

export class GatewayError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'GatewayError';
    this.status = status;
    this.code = code;
  }
}

export interface GatewayClientOptions {
  baseUrl: string;
  secret: string;
  fetcher?: typeof fetch;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatCallOptions {
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  responseFormat?: 'json_object' | 'text';
  routingRole?: 'fast-extract' | 'deep-judge';
  signal?: AbortSignal;
  timeoutMs?: number;
  /** true면 SSE 스트리밍으로 받아 본문을 모아서 돌려준다(게이트웨이 55초 논스트리밍 마감 우회). */
  stream?: boolean;
}

export interface ChatCallResult {
  content: string;
  model: string;
}

export interface MusicCallRequest {
  prompt: string;
  seconds: number;
  seed?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface MusicCallResult {
  audio: Uint8Array;
  contentType: string;
  requestedSeconds: number;
  actualSeconds?: number;
  seed?: number;
  gpuUsedSeconds?: number;
  gpuRemainingSeconds?: number;
  keyHash?: string;
  generationId?: string;
}

export interface VideoLoopRequest {
  /** data:image/...;base64,... 또는 https URL */
  image: string;
  prompt: string;
  seconds: number;
  seed?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface VideoLoopResult {
  video: Uint8Array;
  contentType: string;
  seconds: number;
  width: number;
  height: number;
  seed?: number;
  gpuUsedSeconds?: number;
  keyHash?: string;
}

export interface GatewayQuotaKey {
  key_hash: string;
  key_alias: string | null;
  masked: string;
  ok: boolean;
  base_seconds: number;
  remaining_seconds: number;
  used_seconds: number;
  resets_at: string | null;
  error: string | null;
  locally_blocked: boolean;
  active_requests: number;
  selected_next: boolean;
}

export interface GatewayQuota {
  fetched_at: string;
  total_base_seconds: number;
  total_remaining_seconds: number;
  total_used_seconds: number;
  total_overquota_used_seconds: number;
  key_count: number;
  queried_ok_count: number;
  available_key_count: number;
  exhausted_key_count: number;
  best_key_hash: string | null;
  keys: GatewayQuotaKey[];
}

const CHAT_DEADLINE_MS = 180_000;
const MUSIC_TIMEOUT_MS = 360_000;
const VIDEO_TIMEOUT_MS = 300_000;
const QUOTA_TIMEOUT_MS = 30_000;

export class GatewayClient {
  private baseUrl: string;
  private secret: string;
  private readonly fetcher: typeof fetch;

  constructor(options: GatewayClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.secret = options.secret;
    this.fetcher = options.fetcher ?? fetch;
  }

  /** 설정 화면에서 저장한 게이트웨이 주소/시크릿을 즉시 반영한다. */
  setConfig(config: { baseUrl: string; secret: string }): void {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.secret = config.secret;
  }

  getConfig(): { baseUrl: string; secret: string } {
    return { baseUrl: this.baseUrl, secret: this.secret };
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.secret);
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      ...(this.secret ? { Authorization: `Bearer ${this.secret}` } : {}),
      ...extra,
    };
  }

  private async request(path: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
      });
      return response;
    } catch (error) {
      if (signal?.aborted) {
        throw new GatewayError('요청을 취소했어요.', 499, 'CANCELLED');
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new GatewayError(`게이트웨이에 연결하지 못했어요: ${message}`, 0, 'NETWORK_ERROR');
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  private async readError(response: Response): Promise<GatewayError> {
    const text = await response.text().catch(() => '');
    let message = `게이트웨이 요청에 실패했어요 (HTTP ${response.status})`;
    let code = `HTTP_${response.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string; code?: string } };
      if (parsed.error?.message) message = parsed.error.message;
      if (parsed.error?.code) code = parsed.error.code;
    } catch {
      if (text.trim()) message = `${message}: ${text.trim().slice(0, 200)}`;
    }
    return new GatewayError(message, response.status, code);
  }

  /** 텍스트 LLM 호출 (OpenAI 호환 chat/completions). 텍스트 전용 무료 모델 풀을 사용한다. */
  async chat(options: ChatCallOptions): Promise<ChatCallResult> {
    if (!this.isConfigured()) {
      throw new GatewayError(
        '게이트웨이 시크릿이 설정되지 않았어요. 화면 오른쪽 위 설정에서 시크릿을 입력하거나 kids-music-studio/.env를 확인해 주세요.',
        503,
        'GATEWAY_NOT_CONFIGURED'
      );
    }
    const useStream = options.stream === true;
    const body = {
      messages: options.messages,
      max_tokens: options.maxTokens ?? 6000,
      temperature: options.temperature ?? 0.7,
      reasoning_effort: 'none',
      ...(useStream ? { stream: true } : {}),
      ...(options.responseFormat === 'json_object' && !useStream
        ? { response_format: { type: 'json_object' } }
        : {}),
    };
    const response = await this.request(
      '/v1/chat/completions',
      {
        method: 'POST',
        headers: this.headers({
          'Content-Type': 'application/json',
          'X-Text-Only-Models': 'true',
          ...(options.routingRole ? { 'X-Routing-Role': options.routingRole } : {}),
        }),
        body: JSON.stringify(body),
      },
      options.timeoutMs ?? CHAT_DEADLINE_MS,
      options.signal
    );
    if (!response.ok) throw await this.readError(response);

    const contentType = response.headers.get('content-type') ?? '';
    if (useStream && contentType.includes('text/event-stream') && response.body) {
      return this.consumeChatStream(response);
    }

    const json = (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content ?? '';
    if (!content.trim()) {
      throw new GatewayError('LLM이 빈 응답을 돌려줬어요.', 502, 'EMPTY_RESPONSE');
    }
    return { content, model: json.model ?? 'unknown' };
  }

  /** SSE 스트림에서 delta.content를 이어 붙여 전체 본문을 돌려준다. */
  private async consumeChatStream(response: Response): Promise<ChatCallResult> {
    const reader = response.body?.getReader();
    if (!reader) throw new GatewayError('스트림 응답을 읽을 수 없어요.', 502, 'STREAM_ERROR');
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let model = 'unknown';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const parsed = JSON.parse(data) as {
              model?: string;
              error?: { message?: string; code?: string };
              choices?: Array<{ delta?: { content?: string } }>;
            };
            if (parsed.error) {
              throw new GatewayError(
                parsed.error.message ?? 'LLM 스트림 오류가 발생했어요.',
                502,
                parsed.error.code ?? 'STREAM_ERROR'
              );
            }
            if (parsed.model) model = parsed.model;
            const delta = parsed.choices?.[0]?.delta?.content;
            if (delta) content += delta;
          } catch (error) {
            if (error instanceof GatewayError) throw error;
            // JSON 조각이 깨진 경우는 건너뛴다
          }
        }
      }
    } finally {
      try {
        reader.releaseLock();
      } catch {
        // 무시
      }
    }
    if (!content.trim()) {
      throw new GatewayError('LLM이 빈 응답을 돌려줬어요.', 502, 'EMPTY_RESPONSE');
    }
    return { content, model };
  }

  async getMusicQuota(forceRefresh = false): Promise<GatewayQuota> {
    if (!this.isConfigured()) {
      throw new GatewayError(
        '게이트웨이 시크릿이 설정되지 않았어요. 화면 설정에서 시크릿을 입력해 주세요.',
        503,
        'GATEWAY_NOT_CONFIGURED'
      );
    }
    const response = await this.request(
      `/v1/audio/music/quota${forceRefresh ? '?refresh=1' : ''}`,
      { method: 'GET', headers: this.headers() },
      QUOTA_TIMEOUT_MS
    );
    if (!response.ok) throw await this.readError(response);
    return (await response.json()) as GatewayQuota;
  }

  async generateMusic(request: MusicCallRequest): Promise<MusicCallResult> {
    if (!this.isConfigured()) {
      throw new GatewayError(
        '게이트웨이 시크릿이 설정되지 않았어요. 화면 설정에서 시크릿을 입력해 주세요.',
        503,
        'GATEWAY_NOT_CONFIGURED'
      );
    }
    const response = await this.request(
      '/v1/audio/music',
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: MUSIC_MODEL_ID,
          prompt: request.prompt,
          seconds: request.seconds,
          ...(request.seed !== undefined ? { seed: request.seed } : {}),
        }),
      },
      request.timeoutMs ?? MUSIC_TIMEOUT_MS,
      request.signal
    );
    if (!response.ok) throw await this.readError(response);
    const audio = new Uint8Array(await response.arrayBuffer());
    if (audio.byteLength === 0) {
      throw new GatewayError('음악 응답이 비어 있어요.', 502, 'EMPTY_AUDIO');
    }
    return {
      audio,
      contentType: response.headers.get('content-type') ?? 'audio/mpeg',
      requestedSeconds: Number(response.headers.get('x-music-requested-seconds')) || request.seconds,
      actualSeconds: numberOrUndefined(response.headers.get('x-music-actual-seconds')),
      seed: numberOrUndefined(response.headers.get('x-music-seed')),
      gpuUsedSeconds: numberOrUndefined(response.headers.get('x-zerogpu-used-seconds')),
      gpuRemainingSeconds: numberOrUndefined(response.headers.get('x-zerogpu-remaining-seconds')),
      keyHash: response.headers.get('x-music-key-hash') ?? undefined,
      generationId: response.headers.get('x-generation-id') ?? undefined,
    };
  }

  async generateVideoLoop(request: VideoLoopRequest): Promise<VideoLoopResult> {
    if (!this.isConfigured()) {
      throw new GatewayError(
        '게이트웨이 시크릿이 설정되지 않았어요. 화면 설정에서 시크릿을 입력해 주세요.',
        503,
        'GATEWAY_NOT_CONFIGURED'
      );
    }
    const response = await this.request(
      '/v1/videos/generations',
      {
        method: 'POST',
        headers: this.headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          model: HUGGINGFACE_VIDEO_MODEL_ID,
          prompt: request.prompt,
          image: request.image,
          seconds: request.seconds,
          aspect_ratio: '16:9',
          quality: 'standard',
          loop: true,
          ...(request.seed !== undefined ? { seed: request.seed } : {}),
        }),
      },
      request.timeoutMs ?? VIDEO_TIMEOUT_MS,
      request.signal
    );
    if (!response.ok) throw await this.readError(response);
    const video = new Uint8Array(await response.arrayBuffer());
    if (video.byteLength === 0) {
      throw new GatewayError('영상 응답이 비어 있어요.', 502, 'EMPTY_VIDEO');
    }
    return {
      video,
      contentType: response.headers.get('content-type') ?? 'video/mp4',
      seconds: Number(response.headers.get('x-video-seconds')) || request.seconds,
      width: Number(response.headers.get('x-video-width')) || 768,
      height: Number(response.headers.get('x-video-height')) || 512,
      seed: numberOrUndefined(response.headers.get('x-video-seed')),
      gpuUsedSeconds: numberOrUndefined(response.headers.get('x-zerogpu-used-seconds')),
      keyHash: response.headers.get('x-video-key-hash') ?? undefined,
    };
  }
}

function numberOrUndefined(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}
