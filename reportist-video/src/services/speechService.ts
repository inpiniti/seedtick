// src/services/speechService.ts - 게이트웨이 음성 합성(/v1/audio/speech) 클라이언트와 나레이션 자막 큐 생성
import type { FreeModelMeta, GatewayConfig } from '../types/gateway.ts';
import type { NarrationClip, NarrationCue } from '../types/video.ts';
import { DEFAULT_CONFIG } from './gatewayClient.ts';
import { getStoredUserApiKeyConfig, isByokActive } from './userApiKeyService.ts';

export const TTS_MODEL_STORAGE_KEY = 'reportist_video_tts_model';
export const TTS_VOICE_STORAGE_KEY = 'reportist_video_tts_voice';
export const NARRATION_TEXT_STORAGE_KEY = 'reportist_video_narration_text';
export const NARRATION_VOLUME_STORAGE_KEY = 'reportist_video_narration_volume';

export const DEFAULT_TTS_MODEL = 'heygen/heygen-voice-1-turbo:free';

/** 게이트웨이 모델 목록 조회가 실패했을 때 쓰는 폴백 TTS 모델 (게이트웨이 UI 기본값과 동일). */
export const FALLBACK_SPEECH_MODELS: FreeModelMeta[] = [
  {
    id: 'heygen/heygen-voice-1-turbo:free',
    name: 'HeyGen Voice 1 Turbo',
    providerName: 'HeyGen',
    modality: 'text->speech',
    inputModalities: ['text'],
    outputModalities: ['speech'],
    isSpeechGenerationModel: true,
    description: '여러 음성을 고를 수 있는 HeyGen 음성 합성 모델입니다.',
  },
  {
    id: 'fish-audio/s3-pro:free',
    name: 'Fish Audio S3 Pro',
    providerName: 'Fish Audio',
    modality: 'text->speech',
    inputModalities: ['text'],
    outputModalities: ['speech'],
    isSpeechGenerationModel: true,
    description: '고품질 음성 합성 모델입니다.',
  },
];

export function getStoredTtsModel(): string {
  try {
    return localStorage.getItem(TTS_MODEL_STORAGE_KEY)?.trim() || DEFAULT_TTS_MODEL;
  } catch {
    return DEFAULT_TTS_MODEL;
  }
}

export function setStoredTtsModel(model: string): void {
  try {
    localStorage.setItem(TTS_MODEL_STORAGE_KEY, model);
  } catch {
    // ignore
  }
}

export function getStoredTtsVoice(): string {
  try {
    return localStorage.getItem(TTS_VOICE_STORAGE_KEY)?.trim() || '';
  } catch {
    return '';
  }
}

export function setStoredTtsVoice(voice: string): void {
  try {
    if (voice) localStorage.setItem(TTS_VOICE_STORAGE_KEY, voice);
    else localStorage.removeItem(TTS_VOICE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function getStoredNarrationText(): string {
  try {
    return localStorage.getItem(NARRATION_TEXT_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredNarrationText(text: string): void {
  try {
    localStorage.setItem(NARRATION_TEXT_STORAGE_KEY, text);
  } catch {
    // ignore
  }
}

export function getStoredNarrationVolume(): number {
  try {
    const raw = localStorage.getItem(NARRATION_VOLUME_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    return Number.isFinite(parsed) ? Math.min(1.5, Math.max(0, parsed)) : 1;
  } catch {
    return 1;
  }
}

export function setStoredNarrationVolume(volume: number): void {
  try {
    localStorage.setItem(NARRATION_VOLUME_STORAGE_KEY, String(volume));
  } catch {
    // ignore
  }
}

/** BYOK(내 API 키) 활성 시 본 분석과 동일한 헤더를 붙인다. */
function buildAuthHeaders(config: GatewayConfig): Record<string, string> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${config.gatewaySecret}`,
  };
  const activeUserKeyConfig = isByokActive() ? getStoredUserApiKeyConfig() : null;
  if (activeUserKeyConfig?.apiKey?.trim()) {
    headers['X-User-Api-Key'] = activeUserKeyConfig.apiKey.trim();
    headers['X-User-Provider'] = activeUserKeyConfig.provider;
    if (activeUserKeyConfig.model?.trim()) {
      headers['X-User-Model'] = activeUserKeyConfig.model.trim();
    }
    if (activeUserKeyConfig.baseUrl?.trim()) {
      headers['X-User-Base-Url'] = activeUserKeyConfig.baseUrl.trim();
    }
  }
  return headers;
}

function isSpeechModel(model: FreeModelMeta): boolean {
  if (model.isSpeechGenerationModel) return true;
  if (Array.isArray(model.outputModalities) && model.outputModalities.includes('speech')) return true;
  return typeof model.modality === 'string' && model.modality.includes('speech');
}

/** 게이트웨이 모델 목록에서 음성 합성(speech 출력) 모델만 골라 반환한다. 실패하면 폴백 목록. */
export async function fetchSpeechModels(
  config: GatewayConfig = DEFAULT_CONFIG
): Promise<FreeModelMeta[]> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    let res: Response;
    try {
      res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/v1/models`, {
        headers: buildAuthHeaders(config),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (res.ok) {
      const json = (await res.json()) as { data?: FreeModelMeta[] };
      const speechModels = Array.isArray(json.data) ? json.data.filter(isSpeechModel) : [];
      if (speechModels.length > 0) return speechModels;
    }
    console.warn('[SpeechService] 음성 합성 모델 목록 조회 실패, 기본 폴백 목록 사용');
  } catch (err) {
    console.warn('[SpeechService] 음성 합성 모델 조회 실패, 기본 폴백 목록 사용:', err);
  }
  return FALLBACK_SPEECH_MODELS;
}

export interface SpeechVoiceCatalog {
  model: string;
  /** enum이면 voices 목록에서 고르고, string이면 자유 문자열 음성 ID를 받는다. */
  voiceType: 'enum' | 'string';
  voices: string[];
  responseFormats: string[];
  /** 모델이 지원하는 timestamp_granularities. 게이트웨이 구버전이 필드를 안 주면 null(미확인). */
  timestampGranularities: string[] | null;
  languages: string[];
}

/** 선택한 TTS 모델이 쓸 수 있는 음성 목록. 조회 실패하면 null. */
export async function fetchSpeechVoices(
  model: string,
  config: GatewayConfig = DEFAULT_CONFIG,
  signal?: AbortSignal
): Promise<SpeechVoiceCatalog | null> {
  const trimmed = model.trim();
  if (!trimmed) return null;
  try {
    const res = await fetch(
      `${config.baseUrl.replace(/\/+$/, '')}/v1/audio/speech/models?model=${encodeURIComponent(trimmed)}`,
      { headers: buildAuthHeaders(config), signal }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      model?: string;
      voice_type?: string;
      voices?: string[];
      response_formats?: string[];
      timestamp_granularities?: string[];
      languages?: string[];
    };
    return {
      model: typeof json.model === 'string' ? json.model : trimmed,
      voiceType: json.voice_type === 'enum' ? 'enum' : 'string',
      voices: Array.isArray(json.voices) ? json.voices.filter((v) => typeof v === 'string') : [],
      responseFormats: Array.isArray(json.response_formats) ? json.response_formats : [],
      timestampGranularities: Array.isArray(json.timestamp_granularities)
        ? json.timestamp_granularities.filter((v) => typeof v === 'string')
        : null,
      languages: Array.isArray(json.languages) ? json.languages.filter((v) => typeof v === 'string') : [],
    };
  } catch {
    return null;
  }
}

/** Blob 오디오의 길이를 메타데이터로 잰다. 실패하면 0. */
export function measureAudioDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    let settled = false;
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    const done = (value: number) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(value) && value > 0 ? value : 0);
    };
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => done(audio.duration);
    audio.onerror = () => done(0);
    window.setTimeout(() => done(audio.duration), 8000);
  });
}

export interface SynthesizeSpeechParams {
  text: string;
  model?: string;
  voice?: string;
  language?: string;
  speed?: number;
  config?: GatewayConfig;
  signal?: AbortSignal;
}

/**
 * 원본 PCM(16-bit signed LE)에 WAV 헤더를 씌워 일반 오디오 Blob으로 만든다.
 * HeyGen처럼 pcm만 지원하는 모델의 응답은 컨테이너가 없어 그대로는 재생/길이 측정이 안 된다.
 */
export function pcmToWavBlob(pcm: ArrayBuffer, sampleRate: number, channels: number): Blob {
  const bitsPerSample = 16;
  const blockAlign = channels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataLength = pcm.byteLength;
  const buffer = new ArrayBuffer(44 + dataLength);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataLength, true);
  new Uint8Array(buffer, 44).set(new Uint8Array(pcm));
  return new Blob([buffer], { type: 'audio/wav' });
}

function parsePcmParams(contentType: string): { sampleRate: number; channels: number } {
  const rateMatch = /rate=(\d+)/i.exec(contentType);
  const channelsMatch = /channels=(\d+)/i.exec(contentType);
  return {
    sampleRate: rateMatch ? Number(rateMatch[1]) : 44100,
    channels: channelsMatch ? Number(channelsMatch[1]) : 1,
  };
}

/**
 * 게이트웨이 /v1/audio/speech로 음성을 합성해 Blob과 길이를 돌려준다.
 *
 * 모델마다 지원하는 응답 형식과 음성 지정 여부가 다르다 (예: HeyGen은 음성 필수 + pcm만 지원).
 * mp3를 강제하면 게이트웨이가 업스트림 400을 전부 소진한 뒤 "키 없음"으로 뭉뚱그려 돌려주므로,
 * 합성 전에 모델 카탈로그로 형식을 고르고, 음성이 비어 있으면 첫 지원 음성을 자동으로 넣어 보낸다.
 */
/** 단어 타임스탬프를 지원하는 모델이 돌려주는 단어별 발화 구간 (초). */
export interface WordTiming {
  text: string;
  start: number;
  end: number;
}

export async function synthesizeSpeech({
  text,
  model,
  voice,
  language,
  speed,
  config = DEFAULT_CONFIG,
  signal,
}: SynthesizeSpeechParams): Promise<{
  blob: Blob;
  duration: number;
  voice?: string;
  /** 모델이 단어 타임스탬프를 돌려준 경우에만 존재 (자막 싱크 정확 정렬용) */
  wordTimings?: WordTiming[];
}> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('합성할 글을 입력해 주세요.');

  const modelId = model?.trim() || getStoredTtsModel();
  let effectiveVoice = voice?.trim() || getStoredTtsVoice();
  let responseFormat = 'mp3';
  let wantWordTimestamps = true;
  try {
    const catalog = await fetchSpeechVoices(modelId, config, signal);
    if (catalog) {
      // 카탈로그가 단어 타임스탬프 미지원을 명시하면 처음부터 요청하지 않는다 (게이트웨이 구버전의 null은 미확인으로 보고 일단 요청).
      if (catalog.timestampGranularities !== null) {
        wantWordTimestamps = catalog.timestampGranularities.includes('word');
      }
      if (catalog.responseFormats.length > 0) {
        responseFormat = catalog.responseFormats.includes('mp3')
          ? 'mp3'
          : catalog.responseFormats[0];
      }
      if (catalog.voiceType === 'enum' && catalog.voices.length > 0) {
        // 저장된 음성이 이 모델에서 안 통하면(모델을 바꾼 뒤 남은 값) 첫 지원 음성으로 교체한다.
        if (!effectiveVoice || !catalog.voices.includes(effectiveVoice)) {
          effectiveVoice = catalog.voices[0];
        }
      }
    }
  } catch {
    // 카탈로그 조회 실패 시 기존 기본값(mp3)으로 진행한다.
  }

  const speechUrl = `${config.baseUrl.replace(/\/+$/, '')}/v1/audio/speech`;
  const buildSpeechBody = (withTimestamps: boolean) => ({
    model: modelId,
    input: trimmed,
    ...(effectiveVoice ? { voice: effectiveVoice } : {}),
    ...(language?.trim() ? { language: language.trim() } : {}),
    ...(typeof speed === 'number' && Number.isFinite(speed) ? { speed } : {}),
    response_format: responseFormat,
    // 단어 타임스탬프를 요청한다. 지원 모델은 JSON({audio: base64, media_type, words})을 돌려주고,
    // 미지원 모델은 무시하고 오디오 바이트를 그대로 돌려준다.
    ...(withTimestamps ? { timestamp_granularities: ['word'] } : {}),
  });
  const postSpeech = (withTimestamps: boolean) =>
    fetch(speechUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...buildAuthHeaders(config),
      },
      body: JSON.stringify(buildSpeechBody(withTimestamps)),
      signal,
    });

  let res = await postSpeech(wantWordTimestamps);
  if (wantWordTimestamps && !res.ok && !signal?.aborted) {
    // 일부 제공사/모델은 타임스탬프 요청을 거절하는데 게이트웨이는 "키 없음"으로 뭉뚱그린다.
    // 타임스탬프 없이 한 번 더 시도해 (자막 비례 추정으로) 합성 자체는 살린다.
    try {
      const retryRes = await postSpeech(false);
      if (retryRes.ok) res = retryRes;
    } catch {
      // 재시도 네트워크 오류 시 첫 응답의 오류 메시지를 그대로 노출한다.
    }
  }

  if (!res.ok) {
    let message = `음성 합성 실패 (HTTP ${res.status})`;
    try {
      const json = (await res.json()) as { error?: { message?: string } };
      if (json?.error?.message) message = json.error.message;
    } catch {
      // 본문이 JSON이 아니면 상태 코드 메시지를 그대로 쓴다.
    }
    throw new Error(message);
  }

  const contentType = res.headers.get('content-type') ?? '';

  // 타임스탬프 지원 모델의 JSON 응답: base64 오디오 + media_type + 단어 구간.
  if (contentType.includes('json')) {
    const json = (await res.json().catch(() => null)) as {
      audio?: string;
      media_type?: string;
      words?: Array<{ text?: unknown; start?: unknown; end?: unknown }>;
      error?: { message?: string };
    } | null;
    if (json?.error?.message) throw new Error(json.error.message);
    if (json && typeof json.audio === 'string' && json.audio.length > 0) {
      const mediaType = typeof json.media_type === 'string' ? json.media_type : '';
      const bytes = base64ToBytes(json.audio);
      let blob: Blob;
      if (mediaType.includes('audio/pcm') || responseFormat === 'pcm') {
        const { sampleRate, channels } = parsePcmParams(mediaType);
        blob = pcmToWavBlob(
          bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
          sampleRate,
          channels
        );
      } else {
        blob = new Blob([bytes], { type: mediaType || 'audio/mpeg' });
      }
      const wordTimings: WordTiming[] = [];
      if (Array.isArray(json.words)) {
        for (const w of json.words) {
          const wordText = typeof w?.text === 'string' ? w.text : '';
          const start = Number(w?.start);
          const end = Number(w?.end);
          if (wordText && Number.isFinite(start) && Number.isFinite(end) && end >= start) {
            wordTimings.push({ text: wordText, start, end });
          }
        }
      }
      const duration = await measureAudioDuration(blob);
      return {
        blob,
        duration,
        voice: effectiveVoice || undefined,
        wordTimings: wordTimings.length > 0 ? wordTimings : undefined,
      };
    }
    // JSON인데 오디오가 없으면 아래 바이트 경로로 떨어지지 않도록 명시적으로 실패시킨다.
    throw new Error('음성 합성 결과가 비어 있어요. 다시 시도해 주세요.');
  }

  let blob = await res.blob();
  if (!blob || blob.size === 0) throw new Error('음성 합성 결과가 비어 있어요. 다시 시도해 주세요.');
  if (responseFormat === 'pcm' || contentType.includes('audio/pcm')) {
    const { sampleRate, channels } = parsePcmParams(contentType);
    blob = pcmToWavBlob(await blob.arrayBuffer(), sampleRate, channels);
  }
  const duration = await measureAudioDuration(blob);
  return { blob, duration, voice: effectiveVoice || undefined };
}

/** base64 문자열을 바이트 배열로 푼다 (청크 단위 디코딩으로 긴 오디오에서도 안전). */
function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes: Uint8Array<ArrayBuffer> = new Uint8Array(binary.length);
  const CHUNK = 0x8000;
  for (let i = 0; i < binary.length; i += CHUNK) {
    const slice = binary.slice(i, i + CHUNK);
    for (let j = 0; j < slice.length; j++) bytes[i + j] = slice.charCodeAt(j);
  }
  return bytes;
}

/** 단어 비교용 정규화: 소문자화하고 글자·숫자만 남긴다 (구두점·공백 차이 흡수). */
function normalizeWord(word: string): string {
  return word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * 모델이 돌려준 단어 구간으로 문장별 자막 큐를 정확히 맞춘다.
 * 원문 단어와 순서대로 대조해 문장 시작·끝을 실제 발화 구간으로 잡고,
 * 매칭되지 않은 문장은 이웃 큐 사이를 글자 수 비례로 보간한다 (전부 실패하면 기존 비례 분배와 동일).
 */
/**
 * 단어 타임스탬프 정렬용 문장 분리.
 * 종결부호가 없는 조각(예: "그리고")은 다음 문장과 잇고, 짧아도 종결부호가 있으면 독립 문장으로 둔다.
 * (비례 분배용 splitNarrationSentences의 짧은 조각 병합과 달리 실제 발화 구간이 있으므로 뭉치지 않는다.)
 */
function splitSentencesForAlignment(text: string): string[] {
  const parts: string[] = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const matches = trimmed.match(/[^.!?。！？…]+[.!?。！？…]*/g) ?? [trimmed];
    for (const match of matches) {
      const sentence = match.trim();
      if (!sentence) continue;
      for (const chunk of splitLongSentence(sentence)) parts.push(chunk);
    }
  }
  const sentences: string[] = [];
  for (const part of parts) {
    const prev = sentences[sentences.length - 1];
    const prevEndsSentence = prev ? /[.!?。！？…]$/.test(prev) : true;
    if (prev && !prevEndsSentence) {
      sentences[sentences.length - 1] = `${prev} ${part}`;
    } else {
      sentences.push(part);
    }
  }
  return sentences;
}

export function buildNarrationCuesFromWords(
  text: string,
  words: WordTiming[],
  totalDuration: number
): NarrationCue[] {
  const sentences = splitSentencesForAlignment(text);
  const duration = Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 0;
  if (sentences.length === 0 || duration <= 0 || words.length === 0) {
    return buildNarrationCues(text, duration);
  }

  const scriptWords: Array<{ norm: string; sentenceIndex: number }> = [];
  sentences.forEach((sentence, sentenceIndex) => {
    for (const token of sentence.split(/\s+/).filter(Boolean)) {
      scriptWords.push({ norm: normalizeWord(token), sentenceIndex });
    }
  });

  const starts: Array<number | null> = sentences.map(() => null);
  const ends: Array<number | null> = sentences.map(() => null);
  let pointer = 0;
  for (const word of words) {
    const norm = normalizeWord(word.text);
    if (!norm) continue;
    // 토큰화 차이(붙여 읽기 등)를 흡수하려고 다음 후보 몇 개까지만 탐색한다.
    let found = -1;
    const limit = Math.min(scriptWords.length, pointer + 4);
    for (let k = pointer; k < limit; k++) {
      if (scriptWords[k].norm === norm) {
        found = k;
        break;
      }
    }
    if (found === -1) continue;
    const sentenceIndex = scriptWords[found].sentenceIndex;
    if (starts[sentenceIndex] === null) starts[sentenceIndex] = word.start;
    ends[sentenceIndex] = word.end;
    pointer = found + 1;
  }

  // 매칭 안 된 문장은 앞뒤 확정 큐 사이를 글자 수 비례로 메꾼다.
  const weights = sentences.map((s) => Math.max(1, s.length));
  const cues: NarrationCue[] = sentences.map((sentence, index) => {
    const start = starts[index];
    const end = ends[index];
    if (start !== null && end !== null && end >= start) {
      return { id: `narration-cue-${index}`, text: sentence, start, end: Math.min(duration, end) };
    }
    return { id: `narration-cue-${index}`, text: sentence, start: -1, end: -1 };
  });
  for (let i = 0; i < cues.length; i++) {
    if (cues[i].start >= 0) continue;
    const prevEnd = i > 0 && cues[i - 1].end >= 0 ? cues[i - 1].end : 0;
    let nextStart = duration;
    for (let j = i + 1; j < cues.length; j++) {
      if (cues[j].start >= 0) {
        nextStart = cues[j].start;
        break;
      }
    }
    // i부터 다음 확정 문장 직전까지의 글자 비례 구간을 나눠 갖는다.
    let runEnd = i;
    while (runEnd + 1 < cues.length && cues[runEnd + 1].start < 0) runEnd++;
    const runWeight = weights.slice(i, runEnd + 1).reduce((sum, w) => sum + w, 0);
    let cursor = prevEnd;
    for (let k = i; k <= runEnd; k++) {
      const span = (weights[k] / runWeight) * Math.max(0, nextStart - prevEnd);
      cues[k].start = cursor;
      cues[k].end = k === runEnd ? nextStart : cursor + span;
      cursor = cues[k].end;
    }
    i = runEnd;
  }
  // 단조성 보장: 겹침/역전을 정리한다.
  for (let i = 1; i < cues.length; i++) {
    if (cues[i].start < cues[i - 1].end) cues[i].start = cues[i - 1].end;
    if (cues[i].end < cues[i].start) cues[i].end = cues[i].start;
  }
  const last = cues[cues.length - 1];
  if (last && last.end > duration) last.end = duration;
  if (last && last.end < last.start) last.end = last.start;
  return cues;
}

/** 긴 문장을 자막으로 읽기 좋게 나눈다 (45자 초과 시 공백 기준 분할). */
function splitLongSentence(sentence: string): string[] {
  if (sentence.length <= 45) return [sentence];
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length <= 1) {
    const chunks: string[] = [];
    for (let i = 0; i < sentence.length; i += 40) chunks.push(sentence.slice(i, i + 40).trim());
    return chunks.filter(Boolean);
  }
  const chunks: string[] = [];
  let current = '';
  for (const word of words) {
    if (current && current.length + 1 + word.length > 45) {
      chunks.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** 나레이션 원문을 문장 단위 자막 조각으로 나눈다. */
export function splitNarrationSentences(text: string): string[] {
  const parts: string[] = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const matches = trimmed.match(/[^.!?。！？…]+[.!?。！？…]*/g) ?? [trimmed];
    for (const match of matches) {
      const sentence = match.trim();
      if (!sentence) continue;
      for (const chunk of splitLongSentence(sentence)) parts.push(chunk);
    }
  }
  // 너무 짧은 조각은 앞 조각과 붙여 자막이 점멸하지 않게 한다.
  const merged: string[] = [];
  for (const part of parts) {
    const prev = merged[merged.length - 1];
    if (prev && (prev.length < 8 || part.length < 4)) {
      merged[merged.length - 1] = `${prev} ${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

/**
 * 합성 오디오 길이에 맞춰 문장별 자막 큐를 글자 수 비례로 분배한다.
 * (모델이 단어 타임스탬프를 돌려주지 않는 경우의 결정적 근사 — 문장 경계는 글자 비례로 추정한다.)
 */
export function buildNarrationCues(text: string, duration: number): NarrationCue[] {
  const sentences = splitNarrationSentences(text);
  const totalDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (sentences.length === 0 || totalDuration <= 0) return [];

  const weights = sentences.map((s) => Math.max(1, s.length));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const cues: NarrationCue[] = [];
  let cursor = 0;
  sentences.forEach((sentence, index) => {
    const span = (weights[index] / totalWeight) * totalDuration;
    const start = cursor;
    const end = index === sentences.length - 1 ? totalDuration : Math.min(totalDuration, cursor + span);
    cues.push({ id: `narration-cue-${index}`, text: sentence, start, end });
    cursor = end;
  });
  return cues;
}

/** 인트로 표시 여부에 따른 나레이션 배치 오프셋(초). */
export function resolveNarrationOffsetSec(showIntro: boolean, introDurationSec?: number): number {
  return showIntro ? Math.max(0, introDurationSec ?? 2) : 0;
}

/** 타임라인 절대 시각에서 현재 나레이션 자막 문구를 찾는다 (없으면 null). */
export function narrationCueTextAt(
  clip: NarrationClip | null | undefined,
  timelineSec: number,
  offsetSec: number
): string | null {
  if (!clip || clip.cues.length === 0) return null;
  const local = timelineSec - offsetSec;
  if (local < 0 || local > clip.duration) return null;
  const cue = clip.cues.find((c) => local >= c.start && local < c.end);
  return cue ? cue.text : null;
}
