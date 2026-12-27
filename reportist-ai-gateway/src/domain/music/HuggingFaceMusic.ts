// HuggingFaceMusic.ts - Hugging Face ZeroGPU Space(ACE-Music V1 Flash) Gradio 호출 클라이언트
//
// Space 공개 API는 Gradio의 call 프로토콜(2단계)을 쓴다:
//   1) POST /gradio_api/call/compose { data: [caption, lyrics, seconds, seed, score, cover] }
//      → { event_id }
//   2) GET  /gradio_api/call/compose/{event_id} (SSE)
//      → event: complete / data: { mp3_url, flac_url, status }
//   3) GET  mp3_url 오디오 바이트 다운로드
// Hugging Face 토큰을 Authorization: Bearer 로 실으면 ZeroGPU 무료 계정 쿼터가 아니라
// 토큰의 쿼터(유료/무료 계정 하루 5분 무료 GPU)로 차감된다.

export const HUGGINGFACE_MUSIC_MODEL_ID = 'huggingface/ace-music-v1-flash';
export const HUGGINGFACE_MUSIC_SPACE_BASE_URL = 'https://ace-music-ace-music-v1-flash.hf.space';
export const HUGGINGFACE_MUSIC_MAX_SECONDS = 240;
export const HUGGINGFACE_MUSIC_MIN_SECONDS = 10;
export const HUGGINGFACE_MUSIC_DEFAULT_SECONDS = 60;
/** Space의 ZeroGPU 호출 상한(300초)과 큐 대기·다운로드를 함께 고려한 전체 제한 시간. */
const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_COMBINED_TEXT_LENGTH = 4096;

export interface HuggingFaceMusicCallRequest {
  prompt: string;
  lyrics?: string;
  seconds: number;
  seed?: number;
}

export interface HuggingFaceMusicCallResult {
  ok: boolean;
  status: number;
  audio?: ArrayBuffer;
  contentType?: string;
  errorBody: string;
  generationId?: string;
  /** Space가 반환한 실제 생성 길이(초). status("Done: 146 s, seed ...")에서 파싱한다. */
  actualSeconds?: number;
  /** Space가 실제로 사용한 시드 */
  seed?: number;
  /** Space 완료 상태 원문 */
  statusText?: string;
}

/**
 * ACE-Music Space의 완료 status 문자열(예: "Done: 146 s, seed 28940123")에서
 * 실제 생성 길이(초)와 시드를 파싱한다.
 */
export function parseComposeStatus(status: unknown): { actualSeconds?: number; seed?: number } {
  if (typeof status !== 'string' || !status.trim()) return {};
  const result: { actualSeconds?: number; seed?: number } = {};
  const secondsMatch = status.match(/(?:^|[:,\s])(\d+(?:\.\d+)?)\s*s(?:\b|(?=[,\s)]|$))/i);
  if (secondsMatch) {
    const parsed = Number.parseFloat(secondsMatch[1] ?? '');
    if (Number.isFinite(parsed) && parsed > 0 && parsed <= 3600) {
      result.actualSeconds = Math.round(parsed);
    }
  }
  const seedMatch = status.match(/\bseed\s*[:=]?\s*(-?\d+)\b/i);
  if (seedMatch) {
    const parsedSeed = Number.parseInt(seedMatch[1] ?? '', 10);
    if (Number.isSafeInteger(parsedSeed)) {
      result.seed = parsedSeed;
    }
  }
  return result;
}

export class HuggingFaceMusicError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'unprocessable'
      | 'quota_exceeded'
      | 'unauthorized'
      | 'timeout'
      | 'network_error'
      | 'upstream_error'
  ) {
    super(message);
    this.name = 'HuggingFaceMusicError';
  }
}

/** 공백만 있는 키는 헤더에 싣지 않는다(무토큰 호출은 브라우저 IP 쿼터로 처리됨). */
function authHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const key = apiKey.trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

/** SSE 블록을 이벤트 이름과 데이터 문자열로 나눈다. */
export function parseSseBlock(block: string): { event: string; data: string } | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (!line || line.startsWith(':')) continue;
    if (line.startsWith('event:')) {
      event = line.slice(6).trim() || 'message';
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

function isQuotaExceededMessage(text: string): boolean {
  return /ZeroGPU runs limit|ZeroGPU quota|quota exceeded|exceeded your quota/i.test(text);
}

function isClientValidationMessage(text: string): boolean {
  return /caption is required|must fit 4096|must be finite|exceeds|invalid|required/i.test(text);
}

function statusForEventError(data: string): number {
  if (isQuotaExceededMessage(data)) return 429;
  if (/401|unauthorized|invalid token|authenticate/i.test(data) && !isQuotaExceededMessage(data)) {
    return 401;
  }
  if (isClientValidationMessage(data)) return 400;
  return 502;
}

function resolveFileUrl(baseUrl: string, rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  const base = baseUrl.replace(/\/+$/, '');
  return trimmed.startsWith('/') ? `${base}${trimmed}` : `${base}/${trimmed}`;
}

interface ComposeResultPayload {
  mp3_url?: unknown;
  url?: unknown;
  status?: unknown;
}

function extractComposeResult(data: string): ComposeResultPayload | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  let value = parsed;
  if (Array.isArray(value)) value = value[0];
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { mp3_url: value };
    }
  }
  if (!value || typeof value !== 'object') return null;
  return value as ComposeResultPayload;
}

export interface CallHuggingFaceMusicOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Space /compose 엔드포인트로 한 곡을 생성하고 mp3 바이트를 받아온다.
 * 실패 시 상태 코드와 업스트림 메시지를 errorBody에 담아 반환한다(예외를 던지지 않는다).
 */
export async function callHuggingFaceMusic(
  apiKey: string,
  request: HuggingFaceMusicCallRequest,
  options: CallHuggingFaceMusicOptions = {}
): Promise<HuggingFaceMusicCallResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const baseUrl = (options.baseUrl ?? HUGGINGFACE_MUSIC_SPACE_BASE_URL).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const submitRes = await fetchImpl(`${baseUrl}/gradio_api/call/compose`, {
      method: 'POST',
      headers: authHeaders(apiKey, { 'Content-Type': 'application/json' }),
      signal: controller.signal,
      body: JSON.stringify({
        data: [
          request.prompt,
          request.lyrics ?? '',
          request.seconds,
          typeof request.seed === 'number' && Number.isFinite(request.seed) ? request.seed : -1,
          false,
          '',
        ],
      }),
    });
    const submitText = await submitRes.text();
    if (!submitRes.ok) {
      return {
        ok: false,
        status: submitRes.status,
        errorBody: submitText || `HTTP ${submitRes.status}`,
      };
    }
    let submitJson: { event_id?: unknown; detail?: unknown };
    try {
      submitJson = JSON.parse(submitText) as { event_id?: unknown; detail?: unknown };
    } catch {
      return {
        ok: false,
        status: 502,
        errorBody: `예상하지 못한 응답: ${submitText.slice(0, 300)}`,
      };
    }
    const eventId = typeof submitJson.event_id === 'string' ? submitJson.event_id : '';
    if (!eventId) {
      return {
        ok: false,
        status: 502,
        errorBody: `event_id를 받지 못했어요: ${submitText.slice(0, 300)}`,
      };
    }

    const streamRes = await fetchImpl(`${baseUrl}/gradio_api/call/compose/${eventId}`, {
      method: 'GET',
      headers: authHeaders(apiKey, { Accept: 'text/event-stream' }),
      signal: controller.signal,
    });
    if (!streamRes.ok || !streamRes.body) {
      const errorText = await streamRes.text().catch(() => '');
      return {
        ok: false,
        status: streamRes.status || 502,
        errorBody: errorText || `SSE HTTP ${streamRes.status}`,
        generationId: eventId,
      };
    }

    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalData: string | null = null;
    let streamError: { status: number; body: string } | null = null;

    const handleBlock = (block: string): boolean => {
      const parsed = parseSseBlock(block);
      if (!parsed) return false;
      if (parsed.event === 'complete') {
        finalData = parsed.data;
        return true;
      }
      if (parsed.event === 'error') {
        streamError = { status: statusForEventError(parsed.data), body: parsed.data };
        return true;
      }
      // generating / heartbeat 등 중간 이벤트는 무시하고 계속 읽는다.
      return false;
    };

    while (!finalData && !streamError) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sepIndex = buffer.indexOf('\n\n');
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        if (handleBlock(block)) break;
        sepIndex = buffer.indexOf('\n\n');
      }
    }
    if (!finalData && !streamError && buffer.trim()) {
      handleBlock(buffer.replace(/\r\n/g, '\n'));
    }
    await reader.cancel().catch(() => undefined);

    if (streamError) {
      const err = streamError as { status: number; body: string };
      return { ok: false, status: err.status, errorBody: err.body, generationId: eventId };
    }
    if (!finalData) {
      return {
        ok: false,
        status: 502,
        errorBody: 'Space 스트림이 결과 없이 종료됐어요.',
        generationId: eventId,
      };
    }
    const finalResult = String(finalData);

    const payload = extractComposeResult(finalData);
    const mp3Raw =
      payload && typeof payload.mp3_url === 'string'
        ? payload.mp3_url
        : payload && typeof payload.url === 'string'
          ? payload.url
          : '';
    if (!mp3Raw) {
      return {
        ok: false,
        status: 502,
        errorBody: `음원 URL이 응답에 없어요: ${finalResult.slice(0, 300)}`,
        generationId: eventId,
      };
    }

    const audioRes = await fetchImpl(resolveFileUrl(baseUrl, mp3Raw), {
      method: 'GET',
      headers: authHeaders(apiKey),
      signal: controller.signal,
    });
    if (!audioRes.ok) {
      const errorText = await audioRes.text().catch(() => '');
      return {
        ok: false,
        status: audioRes.status || 502,
        errorBody: errorText || `음원 다운로드 실패 (HTTP ${audioRes.status})`,
        generationId: eventId,
      };
    }
    const rawType = audioRes.headers.get('content-type') ?? '';
    const contentType = rawType.startsWith('audio/') ? rawType : 'audio/mpeg';
    const audio = await audioRes.arrayBuffer();
    const statusText = typeof payload?.status === 'string' ? payload.status.trim() : undefined;
    const parsedStatus = parseComposeStatus(statusText);
    return {
      ok: true,
      status: 200,
      audio,
      contentType,
      errorBody: '',
      generationId: eventId,
      ...(parsedStatus.actualSeconds !== undefined
        ? { actualSeconds: parsedStatus.actualSeconds }
        : {}),
      ...(parsedStatus.seed !== undefined ? { seed: parsedStatus.seed } : {}),
      ...(statusText ? { statusText } : {}),
    };
  } catch (error) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 408 : 0,
      errorBody: isAbort
        ? `Timeout after ${timeoutMs}ms`
        : error instanceof Error
          ? error.message
          : 'Network error',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

export function validateMusicInput(
  prompt: string,
  lyrics: string | undefined,
  duration: number | undefined
): { ok: true; seconds: number } | { ok: false; message: string } {
  const caption = prompt.trim();
  const lyricText = (lyrics ?? '').trim();
  if (!caption) {
    return {
      ok: false,
      message: '음악 설명(prompt)이 비어 있어요. 만들고 싶은 곡을 설명해 주세요.',
    };
  }
  if (caption.length + lyricText.length > MAX_COMBINED_TEXT_LENGTH) {
    return {
      ok: false,
      message: `설명과 가사를 합쳐 ${MAX_COMBINED_TEXT_LENGTH}자를 넘을 수 없어요.`,
    };
  }
  const raw = typeof duration === 'number' && Number.isFinite(duration) ? duration : 60;
  const seconds = Math.round(
    Math.min(HUGGINGFACE_MUSIC_MAX_SECONDS, Math.max(HUGGINGFACE_MUSIC_MIN_SECONDS, raw))
  );
  return { ok: true, seconds };
}

export function normalizeHuggingFaceMusicModel(model: string | undefined): string | null {
  const trimmed = (model ?? '').trim();
  if (!trimmed) return HUGGINGFACE_MUSIC_MODEL_ID;
  const lower = trimmed.toLowerCase();
  if (
    lower === HUGGINGFACE_MUSIC_MODEL_ID ||
    lower === 'ace-music-v1-flash' ||
    lower === 'ace-music/ace-music-v1-flash' ||
    lower === 'huggingface/ace-music/ace-music-v1-flash'
  ) {
    return HUGGINGFACE_MUSIC_MODEL_ID;
  }
  return null;
}
