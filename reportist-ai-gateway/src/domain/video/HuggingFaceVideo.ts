// HuggingFaceVideo.ts - Hugging Face ZeroGPU Space(Lightricks LTX-2.3 Distilled 22B) Gradio 호출 클라이언트
//
// 무료 ZeroGPU 쿼터 효율이 가장 좋은 공식 오디오+영상 생성 Space를 사용한다:
// - Space: https://lightricks-ltx-2-3.hf.space (Lightricks/LTX-2-3)
// - @spaces.GPU(duration=75) — xlarge(2×)가 아닌 기본 1× ZeroGPU 슬롯이라 차감량이 절반 수준
// - 22B Distilled 파이프라인으로 1~10초 영상 + 동기화 오디오를 함께 생성하며,
//   기본 해상도(768×512, 16:9)로 빠르고 가볍게 생성하고 필요 시 고화질(1536×1024)과 이미지→영상(I2V)도 지원한다.
//
// Gradio 6.x 2단계 호출 프로토콜:
//   0) (선택, I2V data URL일 때만) POST /gradio_api/upload (multipart files) → [serverPath]
//   1) POST /gradio_api/call/generate_video
//      { data: [input_image, prompt, duration, enhance_prompt, seed, randomize_seed, height, width] }
//      → { event_id }
//   2) GET  /gradio_api/call/generate_video/{event_id} (SSE)
//      → event: complete / data: [FileData, seed]
//   3) GET  video url MP4 바이트 다운로드

import { parseSseBlock } from '../music/HuggingFaceMusic.ts';
import type { VideoAspectRatio, VideoGenerationMode, VideoQuality } from '../types.ts';

export const HUGGINGFACE_VIDEO_MODEL_ID = 'huggingface/ltx-2.3-distilled';
export const HUGGINGFACE_VIDEO_SPACE_BASE_URL = 'https://lightricks-ltx-2-3.hf.space';
/** 첫 프레임·마지막 프레임 동시 고정(무한 반복 루프)용 1× 저차감 ZeroGPU Space. */
export const HUGGINGFACE_VIDEO_FLF_SPACE_BASE_URL =
  'https://linoyts-ltx-2-3-first-last-frame.hf.space';
export const HUGGINGFACE_VIDEO_MIN_SECONDS = 1;
export const HUGGINGFACE_VIDEO_MAX_SECONDS = 10;
export const HUGGINGFACE_VIDEO_DEFAULT_SECONDS = 3;
export const HUGGINGFACE_VIDEO_DEFAULT_ASPECT_RATIO: VideoAspectRatio = '16:9';
export const HUGGINGFACE_VIDEO_DEFAULT_QUALITY: VideoQuality = 'standard';
export const HUGGINGFACE_VIDEO_RESERVED_GPU_SECONDS = 75;

const DEFAULT_TIMEOUT_MS = 240_000;
const MAX_VIDEO_PROMPT_LENGTH = 2000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MIN_DIMENSION = 256;
const MAX_DIMENSION = 1536;
const MAX_LTX_SEED = 2_147_483_647;

/** Lightricks/LTX-2-3 app.py의 공식 RESOLUTIONS 프리셋과 동일(standard=low 저차감, high=고화질). */
export const HUGGINGFACE_VIDEO_RESOLUTIONS: Record<
  VideoQuality,
  Record<VideoAspectRatio, { width: number; height: number }>
> = {
  standard: {
    '16:9': { width: 768, height: 512 },
    '9:16': { width: 512, height: 768 },
    '1:1': { width: 768, height: 768 },
  },
  high: {
    '16:9': { width: 1536, height: 1024 },
    '9:16': { width: 1024, height: 1536 },
    '1:1': { width: 1024, height: 1024 },
  },
};

export interface HuggingFaceVideoCallRequest {
  prompt: string;
  seconds: number;
  width: number;
  height: number;
  enhancePrompt?: boolean;
  seed?: number;
  /** 선택적 이미지→영상(I2V) 기준 이미지 (data:image/...;base64,... 또는 http(s):// URL) */
  image?: string;
  /** 선택적 마지막 프레임 이미지 (First-Last-Frame용) */
  lastImage?: string;
  /** true이면 image를 첫 프레임과 마지막 프레임에 똑같이 고정해 무한 반복 루프를 생성한다. */
  loop?: boolean;
}

export interface HuggingFaceVideoCallResult {
  ok: boolean;
  status: number;
  video?: ArrayBuffer;
  contentType?: string;
  errorBody: string;
  generationId?: string;
  seed?: number;
}

export interface ValidatedVideoInput {
  prompt: string;
  seconds: number;
  aspectRatio: VideoAspectRatio;
  quality: VideoQuality;
  width: number;
  height: number;
  enhancePrompt: boolean;
  seed?: number;
  image?: string;
  lastImage?: string;
  loop: boolean;
  mode: VideoGenerationMode;
}

interface GradioFileDataPayload {
  path: string;
  url?: string;
  orig_name?: string;
  mime_type?: string;
  is_stream: false;
  meta: { _type: 'gradio.FileData' };
}

function authHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const key = apiKey.trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function isQuotaExceededMessage(text: string): boolean {
  return /ZeroGPU runs limit|ZeroGPU quota|quota exceeded|exceeded your quota/i.test(text);
}

function isClientValidationMessage(text: string): boolean {
  return /prompt.*required|invalid|must be|unsupported|out of range|too large/i.test(text);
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
  if (trimmed.startsWith('/gradio_api/')) return `${base}${trimmed}`;
  if (trimmed.startsWith('/')) return `${base}/gradio_api/file=${encodeURI(trimmed)}`;
  return `${base}/${trimmed}`;
}

function extractUrlFromVideoItem(item: unknown): string {
  if (typeof item === 'string') return item.trim();
  if (!item || typeof item !== 'object' || Array.isArray(item)) return '';
  const record = item as Record<string, unknown>;
  if (typeof record.url === 'string' && record.url.trim()) return record.url.trim();
  if (record.video && typeof record.video === 'object') {
    const nested = extractUrlFromVideoItem(record.video);
    if (nested) return nested;
  }
  if (typeof record.path === 'string' && record.path.trim()) return record.path.trim();
  return '';
}

/**
 * Lightricks/LTX-2-3 `/generate_video` SSE complete 데이터(`[FileData, seed]`)에서
 * 영상 파일 URL과 실제 시드를 꺼낸다.
 */
export function extractVideoResult(data: string): { videoUrl: string; seed?: number } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return null;
  }
  let videoItem: unknown = parsed;
  let seedRaw: unknown;
  if (Array.isArray(parsed)) {
    videoItem = parsed[0];
    seedRaw = parsed[1];
  }
  if (typeof videoItem === 'string') {
    try {
      const inner = JSON.parse(videoItem);
      if (inner && typeof inner === 'object') videoItem = inner;
    } catch {
      // 원시 URL 문자열로 취급한다.
    }
  }
  const videoUrl = extractUrlFromVideoItem(videoItem);
  const seed =
    typeof seedRaw === 'number' && Number.isFinite(seedRaw) && Number.isSafeInteger(seedRaw)
      ? seedRaw
      : typeof seedRaw === 'string' && /^-?\d+$/.test(seedRaw.trim())
        ? Number.parseInt(seedRaw.trim(), 10)
        : undefined;
  if (!videoUrl) return { videoUrl: '', ...(seed !== undefined ? { seed } : {}) };
  return { videoUrl, ...(seed !== undefined ? { seed } : {}) };
}

function parseImageDataUrl(
  raw: string
):
  | { ok: true; mimeType: string; bytes: Uint8Array; filename: string }
  | { ok: false; message: string } {
  const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return {
      ok: false,
      message: '기준 이미지는 data:image/...;base64,... 형식이나 http(s) URL로 보내 주세요.',
    };
  }
  const mimeType = (match[1] ?? 'image/png').toLowerCase();
  const base64 = (match[2] ?? '').replace(/\s+/g, '');
  const bytes = Uint8Array.from(Buffer.from(base64, 'base64'));
  if (bytes.byteLength === 0) {
    return { ok: false, message: '첨부한 이미지가 비어 있어요.' };
  }
  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return { ok: false, message: '기준 이미지는 10MB 이하로 보내 주세요.' };
  }
  const extRaw = mimeType.split('/')[1] ?? 'png';
  const ext = extRaw === 'jpeg' ? 'jpg' : extRaw.replace(/[^a-z0-9]/g, '') || 'png';
  return { ok: true, mimeType, bytes, filename: `input.${ext}` };
}

async function prepareInputImagePayload(
  apiKey: string,
  baseUrl: string,
  rawImage: string | undefined,
  fetchImpl: typeof fetch,
  signal: AbortSignal
): Promise<
  | { ok: true; payload: GradioFileDataPayload | null }
  | { ok: false; status: number; errorBody: string }
> {
  const trimmed = (rawImage ?? '').trim();
  if (!trimmed) return { ok: true, payload: null };

  if (/^https?:\/\//i.test(trimmed)) {
    return {
      ok: true,
      payload: {
        path: trimmed,
        url: trimmed,
        is_stream: false,
        meta: { _type: 'gradio.FileData' },
      },
    };
  }

  const decoded = parseImageDataUrl(trimmed);
  if (!decoded.ok) {
    return { ok: false, status: 400, errorBody: decoded.message };
  }

  const form = new FormData();
  const arrayBuffer = decoded.bytes.buffer.slice(
    decoded.bytes.byteOffset,
    decoded.bytes.byteOffset + decoded.bytes.byteLength
  );
  form.append('files', new Blob([arrayBuffer], { type: decoded.mimeType }), decoded.filename);

  const uploadRes = await fetchImpl(`${baseUrl}/gradio_api/upload`, {
    method: 'POST',
    headers: authHeaders(apiKey),
    body: form,
    signal,
  });
  const uploadText = await uploadRes.text();
  if (!uploadRes.ok) {
    return {
      ok: false,
      status: uploadRes.status || 502,
      errorBody: uploadText || `이미지 업로드 실패 (HTTP ${uploadRes.status})`,
    };
  }
  let uploadedPaths: unknown;
  try {
    uploadedPaths = JSON.parse(uploadText);
  } catch {
    return {
      ok: false,
      status: 502,
      errorBody: `이미지 업로드 응답을 해석하지 못했어요: ${uploadText.slice(0, 200)}`,
    };
  }
  const firstPath =
    Array.isArray(uploadedPaths) && typeof uploadedPaths[0] === 'string'
      ? uploadedPaths[0].trim()
      : '';
  if (!firstPath) {
    return {
      ok: false,
      status: 502,
      errorBody: `업로드된 이미지 경로를 받지 못했어요: ${uploadText.slice(0, 200)}`,
    };
  }
  return {
    ok: true,
    payload: {
      path: firstPath,
      orig_name: decoded.filename,
      mime_type: decoded.mimeType,
      is_stream: false,
      meta: { _type: 'gradio.FileData' },
    },
  };
}

export interface CallHuggingFaceVideoOptions {
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Lightricks/LTX-2-3 Space `/generate_video` 엔드포인트로 영상(오디오 포함)을 생성하고 MP4 바이트를 받아온다.
 * 실패 시 예외를 던지지 않고 상태 코드와 오류 메시지를 반환한다.
 */
export async function callHuggingFaceVideo(
  apiKey: string,
  request: HuggingFaceVideoCallRequest,
  options: CallHuggingFaceVideoOptions = {}
): Promise<HuggingFaceVideoCallResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const useFirstLastFrameSpace = request.loop === true || Boolean(request.lastImage?.trim());
  const defaultSpaceUrl = useFirstLastFrameSpace
    ? HUGGINGFACE_VIDEO_FLF_SPACE_BASE_URL
    : HUGGINGFACE_VIDEO_SPACE_BASE_URL;
  const baseUrl = (options.baseUrl ?? defaultSpaceUrl).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const firstImagePrepared = await prepareInputImagePayload(
      apiKey,
      baseUrl,
      request.image,
      fetchImpl,
      controller.signal
    );
    if (!firstImagePrepared.ok) {
      return {
        ok: false,
        status: firstImagePrepared.status,
        errorBody: firstImagePrepared.errorBody,
      };
    }

    let lastImagePayload: GradioFileDataPayload | null = null;
    if (useFirstLastFrameSpace) {
      const explicitLast = request.lastImage?.trim();
      if (explicitLast && explicitLast !== request.image?.trim()) {
        const lastImagePrepared = await prepareInputImagePayload(
          apiKey,
          baseUrl,
          explicitLast,
          fetchImpl,
          controller.signal
        );
        if (!lastImagePrepared.ok) {
          return {
            ok: false,
            status: lastImagePrepared.status,
            errorBody: lastImagePrepared.errorBody,
          };
        }
        lastImagePayload = lastImagePrepared.payload;
      } else {
        // loop=true이거나 lastImage가 image와 같으면 업로드된 FileData를 그대로 재사용한다.
        lastImagePayload = firstImagePrepared.payload;
      }
    }

    const explicitSeed =
      typeof request.seed === 'number' && Number.isFinite(request.seed) && request.seed >= 0
        ? request.seed
        : undefined;
    const seedValue =
      explicitSeed !== undefined ? Math.min(MAX_LTX_SEED, Math.floor(explicitSeed)) : 10;
    const randomizeSeed = explicitSeed === undefined;

    // linoyts/LTX-2-3-First-Last-Frame: [first_image, last_image, input_audio, prompt, duration, enhance, seed, randomize, height, width]
    // Lightricks/LTX-2-3:               [input_image, prompt, duration, enhance, seed, randomize, height, width]
    const submitData = useFirstLastFrameSpace
      ? [
          firstImagePrepared.payload,
          lastImagePayload,
          null,
          request.prompt,
          request.seconds,
          request.enhancePrompt === true,
          seedValue,
          randomizeSeed,
          request.height,
          request.width,
        ]
      : [
          firstImagePrepared.payload,
          request.prompt,
          request.seconds,
          request.enhancePrompt === true,
          seedValue,
          randomizeSeed,
          request.height,
          request.width,
        ];

    const submitRes = await fetchImpl(`${baseUrl}/gradio_api/call/generate_video`, {
      method: 'POST',
      headers: authHeaders(apiKey, { 'Content-Type': 'application/json' }),
      signal: controller.signal,
      body: JSON.stringify({ data: submitData }),
    });
    const submitText = await submitRes.text();
    if (!submitRes.ok) {
      return {
        ok: false,
        status: submitRes.status,
        errorBody: submitText || `HTTP ${submitRes.status}`,
      };
    }
    let submitJson: { event_id?: unknown };
    try {
      submitJson = JSON.parse(submitText) as { event_id?: unknown };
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

    const streamRes = await fetchImpl(`${baseUrl}/gradio_api/call/generate_video/${eventId}`, {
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

    const extracted = extractVideoResult(finalData);
    if (!extracted || !extracted.videoUrl) {
      // LTX-2-3 app.py는 내부 예외 시 [null, seed]를 complete 이벤트로 반환한다.
      return {
        ok: false,
        status: 502,
        errorBody: `Space가 영상을 생성하지 못했어요 (해상도를 낮추거나 잠시 뒤 다시 시도해 주세요): ${String(finalData).slice(0, 220)}`,
        generationId: eventId,
      };
    }

    const videoRes = await fetchImpl(resolveFileUrl(baseUrl, extracted.videoUrl), {
      method: 'GET',
      headers: authHeaders(apiKey),
      signal: controller.signal,
    });
    if (!videoRes.ok) {
      const errorText = await videoRes.text().catch(() => '');
      return {
        ok: false,
        status: videoRes.status || 502,
        errorBody: errorText || `영상 다운로드 실패 (HTTP ${videoRes.status})`,
        generationId: eventId,
      };
    }
    const rawType = videoRes.headers.get('content-type') ?? '';
    const contentType = rawType.startsWith('video/') ? rawType : 'video/mp4';
    const video = await videoRes.arrayBuffer();
    return {
      ok: true,
      status: 200,
      video,
      contentType,
      errorBody: '',
      generationId: eventId,
      ...(extracted.seed !== undefined ? { seed: extracted.seed } : {}),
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

export function normalizeVideoAspectRatio(raw: string | undefined): VideoAspectRatio {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '9:16' || trimmed === '1:1' || trimmed === '16:9') return trimmed;
  return HUGGINGFACE_VIDEO_DEFAULT_ASPECT_RATIO;
}

export function normalizeVideoQuality(raw: string | undefined): VideoQuality {
  const lower = (raw ?? '').trim().toLowerCase();
  if (lower === 'high' || lower === 'hd') return 'high';
  return HUGGINGFACE_VIDEO_DEFAULT_QUALITY;
}

function snapDimension(value: number): number {
  const clamped = Math.min(MAX_DIMENSION, Math.max(MIN_DIMENSION, value));
  return Math.round(clamped / 64) * 64;
}

export function resolveVideoDimensions(options: {
  aspectRatio?: string;
  quality?: string;
  width?: number;
  height?: number;
}): { aspectRatio: VideoAspectRatio; quality: VideoQuality; width: number; height: number } {
  const aspectRatio = normalizeVideoAspectRatio(options.aspectRatio);
  const quality = normalizeVideoQuality(options.quality);
  const preset = HUGGINGFACE_VIDEO_RESOLUTIONS[quality][aspectRatio];
  const customWidth =
    typeof options.width === 'number' && Number.isFinite(options.width) ? options.width : undefined;
  const customHeight =
    typeof options.height === 'number' && Number.isFinite(options.height)
      ? options.height
      : undefined;
  if (customWidth !== undefined && customHeight !== undefined) {
    return {
      aspectRatio,
      quality,
      width: snapDimension(customWidth),
      height: snapDimension(customHeight),
    };
  }
  return { aspectRatio, quality, width: preset.width, height: preset.height };
}

function isValidImageInput(value: string): boolean {
  return /^https?:\/\//i.test(value) || /^data:image\/[a-zA-Z0-9.+-]+;base64,/i.test(value);
}

export function validateVideoInput(input: {
  prompt: string;
  seconds?: number;
  aspectRatio?: string;
  quality?: string;
  width?: number;
  height?: number;
  enhancePrompt?: boolean;
  seed?: number;
  image?: string;
  lastImage?: string;
  loop?: boolean;
}): { ok: true; value: ValidatedVideoInput } | { ok: false; message: string } {
  const prompt = (input.prompt ?? '').trim();
  if (!prompt) {
    return {
      ok: false,
      message: '영상 설명(prompt)이 비어 있어요. 만들고 싶은 장면을 설명해 주세요.',
    };
  }
  if (prompt.length > MAX_VIDEO_PROMPT_LENGTH) {
    return {
      ok: false,
      message: `영상 설명은 ${MAX_VIDEO_PROMPT_LENGTH}자를 넘을 수 없어요.`,
    };
  }
  const rawImage = (input.image ?? '').trim();
  const rawLastImage = (input.lastImage ?? '').trim();
  const wantsLoop = input.loop === true;
  if (rawImage && !isValidImageInput(rawImage)) {
    return {
      ok: false,
      message: '기준 이미지는 data:image/...;base64,... 형식이나 http(s) URL로 보내 주세요.',
    };
  }
  if (rawLastImage && !isValidImageInput(rawLastImage)) {
    return {
      ok: false,
      message:
        '마지막 프레임 이미지는 data:image/...;base64,... 형식이나 http(s) URL로 보내 주세요.',
    };
  }
  if (wantsLoop && !rawImage) {
    return {
      ok: false,
      message:
        '무한 반복 루프(loop)는 첫·끝 프레임에 고정할 기준 이미지(image)를 첨부해야 사용할 수 있어요.',
    };
  }
  const rawSeconds =
    typeof input.seconds === 'number' && Number.isFinite(input.seconds)
      ? input.seconds
      : HUGGINGFACE_VIDEO_DEFAULT_SECONDS;
  const clampedSeconds = Math.min(
    HUGGINGFACE_VIDEO_MAX_SECONDS,
    Math.max(HUGGINGFACE_VIDEO_MIN_SECONDS, rawSeconds)
  );
  const seconds = Math.round(clampedSeconds * 10) / 10;
  const dims = resolveVideoDimensions({
    aspectRatio: input.aspectRatio,
    quality: input.quality,
    width: input.width,
    height: input.height,
  });
  const seed =
    typeof input.seed === 'number' && Number.isFinite(input.seed)
      ? Math.floor(input.seed)
      : undefined;
  const effectiveLastImage = wantsLoop ? rawImage : rawLastImage;
  const mode: VideoGenerationMode = wantsLoop
    ? 'loop'
    : rawImage && effectiveLastImage
      ? 'flf'
      : rawImage
        ? 'i2v'
        : 't2v';

  return {
    ok: true,
    value: {
      prompt,
      seconds,
      aspectRatio: dims.aspectRatio,
      quality: dims.quality,
      width: dims.width,
      height: dims.height,
      enhancePrompt: input.enhancePrompt === true,
      ...(seed !== undefined ? { seed } : {}),
      ...(rawImage ? { image: rawImage } : {}),
      ...(effectiveLastImage ? { lastImage: effectiveLastImage } : {}),
      loop: wantsLoop,
      mode,
    },
  };
}

export function normalizeHuggingFaceVideoModel(model: string | undefined): string | null {
  const trimmed = (model ?? '').trim();
  if (!trimmed) return HUGGINGFACE_VIDEO_MODEL_ID;
  const lower = trimmed.toLowerCase();
  if (
    lower === HUGGINGFACE_VIDEO_MODEL_ID ||
    lower === 'ltx-2.3-distilled' ||
    lower === 'ltx-2.3' ||
    lower === 'ltx-2-3' ||
    lower === 'lightricks/ltx-2-3' ||
    lower === 'lightricks/ltx-2.3' ||
    lower === 'huggingface/lightricks/ltx-2-3' ||
    lower === 'huggingface/lightricks/ltx-2.3'
  ) {
    return HUGGINGFACE_VIDEO_MODEL_ID;
  }
  return null;
}
