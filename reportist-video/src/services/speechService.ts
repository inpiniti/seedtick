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
      languages?: string[];
    };
    return {
      model: typeof json.model === 'string' ? json.model : trimmed,
      voiceType: json.voice_type === 'enum' ? 'enum' : 'string',
      voices: Array.isArray(json.voices) ? json.voices.filter((v) => typeof v === 'string') : [],
      responseFormats: Array.isArray(json.response_formats) ? json.response_formats : [],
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
export async function synthesizeSpeech({
  text,
  model,
  voice,
  language,
  speed,
  config = DEFAULT_CONFIG,
  signal,
}: SynthesizeSpeechParams): Promise<{ blob: Blob; duration: number; voice?: string }> {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('합성할 글을 입력해 주세요.');

  const modelId = model?.trim() || getStoredTtsModel();
  let effectiveVoice = voice?.trim() || getStoredTtsVoice();
  let responseFormat = 'mp3';
  try {
    const catalog = await fetchSpeechVoices(modelId, config, signal);
    if (catalog) {
      if (catalog.responseFormats.length > 0) {
        responseFormat = catalog.responseFormats.includes('mp3')
          ? 'mp3'
          : catalog.responseFormats[0];
      }
      if (!effectiveVoice && catalog.voiceType === 'enum' && catalog.voices.length > 0) {
        effectiveVoice = catalog.voices[0];
      }
    }
  } catch {
    // 카탈로그 조회 실패 시 기존 기본값(mp3)으로 진행한다.
  }

  const res = await fetch(`${config.baseUrl.replace(/\/+$/, '')}/v1/audio/speech`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(config),
    },
    body: JSON.stringify({
      model: modelId,
      input: trimmed,
      ...(effectiveVoice ? { voice: effectiveVoice } : {}),
      ...(language?.trim() ? { language: language.trim() } : {}),
      ...(typeof speed === 'number' && Number.isFinite(speed) ? { speed } : {}),
      response_format: responseFormat,
    }),
    signal,
  });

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
  let blob = await res.blob();
  if (!blob || blob.size === 0) throw new Error('음성 합성 결과가 비어 있어요. 다시 시도해 주세요.');
  if (responseFormat === 'pcm' || contentType.includes('audio/pcm')) {
    const { sampleRate, channels } = parsePcmParams(contentType);
    blob = pcmToWavBlob(await blob.arrayBuffer(), sampleRate, channels);
  }
  const duration = await measureAudioDuration(blob);
  return { blob, duration, voice: effectiveVoice || undefined };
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
