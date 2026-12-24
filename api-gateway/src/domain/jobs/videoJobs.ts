import { Buffer } from 'node:buffer';
import {
  type GatewayClient,
  pickUserHeaders,
  type SpeechResult,
} from '../clients/GatewayClient.ts';
import { JobError } from '../errors.ts';
import type { JobDefinition } from '../types.ts';
import {
  asRecord,
  optArray,
  optEnum,
  optInteger,
  optNumber,
  optString,
  setIfDefined,
} from '../validation.ts';

// reportist-video가 브라우저에서 직접 AI 게이트웨이로 보내던 요청을 이 서버로 옮긴 잡이다.
// 클라이언트는 로컬에서 추출한 프레임/자막 원문만 보내고, 프롬프트 구성·AI 호출·응답 정제는 여기서 한다.

export type HighlightMode = 'story' | 'quick-cut';
export type SubtitleTone = 'vlog' | 'shorts' | 'natural' | 'minimal';

const HIGHLIGHT_MODES = ['story', 'quick-cut'] as const;
const SUBTITLE_TONES = ['vlog', 'shorts', 'natural', 'minimal'] as const;
const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'max'] as const;

const REFINE_CHUNK_SIZE = 20;
const REFINE_CHUNK_CONCURRENCY = 4;
const REFINE_REQUEST_TIMEOUT_MS = 120_000;

function objSchema(
  properties: Record<string, unknown>,
  required: string[] = []
): Record<string, unknown> {
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

const strProp = (description: string): Record<string, unknown> => ({ type: 'string', description });
const numProp = (description: string): Record<string, unknown> => ({ type: 'number', description });

interface FrameInput {
  timestamp: number;
  dataUrl: string;
}

export interface HighlightSegmentResult {
  start: number;
  end: number;
  duration: number;
  reason: string;
  rotation?: number;
  cropPosition: 'top' | 'center' | 'bottom';
  horizontalPosition: 'left' | 'center' | 'right';
  cropOffsetYRatio: number;
  cropOffsetXRatio: number;
}

// 1초 컷 편집 모드에서 영상 길이에 맞춰 권장하는 컷 개수 범위
export function getQuickCutTargetCountRange(totalDuration: number): { min: number; max: number } {
  const safe = Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 0;
  if (safe < 8) return { min: 1, max: 2 };
  if (safe < 20) return { min: 2, max: 4 };
  if (safe < 45) return { min: 4, max: 7 };
  if (safe < 90) return { min: 6, max: 10 };
  return { min: 8, max: 12 };
}

function computeHighlightBudgets(roundedDuration: number, isQuickCut: boolean) {
  const quickCutRange = getQuickCutTargetCountRange(roundedDuration);
  const isShortStoryClip = roundedDuration <= 4.0;
  const isShortQuickClip = roundedDuration <= 2.6;

  const storyMinInterval = isShortStoryClip
    ? Math.min(1.0, Math.max(0.5, Math.round(roundedDuration * 0.4 * 10) / 10))
    : 1.5;
  const storyMaxInterval = isShortStoryClip
    ? Math.min(3.5, Math.max(storyMinInterval, Math.round(roundedDuration * 0.85 * 10) / 10))
    : 4.5;
  const quickMinInterval = isShortQuickClip
    ? Math.min(0.8, Math.max(0.4, Math.round(roundedDuration * 0.4 * 10) / 10))
    : 0.8;
  const quickMaxInterval = isShortQuickClip
    ? Math.min(1.3, Math.max(quickMinInterval, Math.round(roundedDuration * 0.85 * 10) / 10))
    : 1.3;

  const maxBudget = isQuickCut
    ? isShortQuickClip
      ? quickMaxInterval
      : Math.max(1.2, Math.min(15.0, Math.round(quickCutRange.max * 1.15 * 10) / 10))
    : isShortStoryClip
      ? storyMaxInterval
      : Math.max(3.0, Math.min(10.0, Math.round(roundedDuration * 0.35 * 10) / 10));
  const minBudget = isQuickCut
    ? isShortQuickClip
      ? quickMinInterval
      : Math.max(0.8, Math.min(maxBudget - 0.4, Math.round(quickCutRange.min * 0.9 * 10) / 10))
    : isShortStoryClip
      ? storyMinInterval
      : Math.max(1.8, Math.min(maxBudget - 0.5, Math.round(roundedDuration * 0.15 * 10) / 10));

  return {
    quickCutRange,
    isShortStoryClip,
    isShortQuickClip,
    storyMinInterval,
    storyMaxInterval,
    quickMinInterval,
    quickMaxInterval,
    minBudget,
    maxBudget,
  };
}

function getTitleRule(loc?: string): string {
  const langName =
    loc === 'ko'
      ? 'Korean'
      : loc === 'ja'
        ? 'Japanese'
        : loc === 'zh'
          ? 'Chinese'
          : loc === 'es'
            ? 'Spanish'
            : loc === 'fr'
              ? 'French'
              : loc === 'de'
                ? 'German'
                : 'English';
  return `Suggest a catchy, attractive YouTube title in ${langName} for 'videoTitle' (e.g. '눈부신 바다와 함께한 찬란한 하루').`;
}

const ROTATION_RULE = `ROTATION CORRECTION: Inspect the orientation of the subject in the keyframes. If the scene is upright, set 'rotation' to 0. If the subject is sideways, decide the CLOCKWISE rotation that makes it upright: 90 = rotate the frame 90 degrees clockwise to fix it, 270 = rotate the frame 270 degrees clockwise (90 degrees counter-clockwise) to fix it. Judge by faces, horizon, text and gravity cues. When in doubt, use 0. Only return 0, 90 or 270.`;

const CROP_RULE = `Analyze human faces and main subject position in these keyframes to choose 'cropPosition' (for vertical source videos that get cropped into a wide 16:9 frame):
   - "top": Person's face or eyes are located in the upper area (protects face from getting cropped in 16:9)
   - "center": Subject is centered or panoramic landscape
   - "bottom": Action or main subject is lower in the frame
   And choose 'horizontalPosition' (for horizontal source videos that get cropped into a tall 9:16 frame):
   - "left": Person's face or main subject is on the LEFT side of the frame
   - "center": Subject is centered or the scene is symmetric/panoramic
   - "right": Person's face or main subject is on the RIGHT side of the frame`;

const THUMBNAIL_RULE = `THUMBNAIL DIRECT RECOMMENDATION:
   Carefully inspect all keyframes and choose the single absolute best, clearest, most emotional, and photogenic keyframe moment for the YouTube thumbnail.
   - 'bestThumbnailTimestamp': exact timestamp (seconds) of that single best keyframe.
   - 'bestThumbnailReason': a concise phrase in the requested language explaining why this frame was chosen as the thumbnail (e.g. '가장 생동감 넘치고 환하게 웃는 표정', '압도적인 액션의 결정적 순간').
10. Output MUST BE strictly valid JSON with NO commentary or markdown formatting.`;

export function buildHighlightPrompt(params: {
  frameCount: number;
  videoName: string;
  roundedDuration: number;
  locale: string;
  highlightMode: HighlightMode;
}): string {
  const { frameCount, videoName, roundedDuration, locale, highlightMode } = params;
  const isQuickCut = highlightMode === 'quick-cut';
  const budgets = computeHighlightBudgets(roundedDuration, isQuickCut);
  const {
    quickCutRange,
    isShortStoryClip,
    isShortQuickClip,
    storyMinInterval,
    storyMaxInterval,
    quickMinInterval,
    quickMaxInterval,
    minBudget,
    maxBudget,
  } = budgets;

  if (!isQuickCut) {
    const storyDurationRule = isShortStoryClip
      ? `1. TARGET BUDGET (SHORT CLIP): Because this clip is short (${roundedDuration}s), pick the single best highlight interval of ${minBudget}s to ${maxBudget}s.\n2. MANDATORY MINIMUM: The user explicitly uploaded this clip to include it in their video. You MUST return AT LEAST 1 interval in 'segments' — NEVER return an empty 'segments' array.`
      : `1. TARGET BUDGET: Total combined duration of all highlight intervals MUST be roughly ${minBudget}s to ${maxBudget}s (about 20%~35% of total video length).\n2. DO NOT SELECT THE ENTIRE VIDEO: Selecting more than 50% of the video duration is an absolute FAILURE.`;

    return `You are an elite cinematic video director and highlight editor.
We have extracted ${frameCount} sequential keyframes from the video "${videoName}" (Total Duration: ${roundedDuration} seconds).
Each keyframe is labeled with its exact timestamp in seconds.

YOUR OBJECTIVE:
Select ONLY the absolute peak 1 to 3 CLIMAX/ACTION/DRAMATIC intervals.
A highlight video MUST be concise, punchy, and condensed (cutting out all boring buildup, idle frames, and transitions).

STRICT DURATION & SELECTION RULES:
${storyDurationRule}
3. INTERVAL COUNT (MANDATORY >= 1): Return 1 to 3 peak intervals (1 single climax interval is preferred; maximum 3). NEVER return an empty 'segments' array — the user uploaded this clip to use it, so AT LEAST 1 interval MUST be returned.
4. INDIVIDUAL INTERVAL LENGTH: Each interval MUST be between ${storyMinInterval} seconds and ${storyMaxInterval} seconds. NEVER return an interval longer than 5.0 seconds.
5. NO OVERLAPPING: Intervals MUST NOT overlap.
6. 'reason' is a short internal label only (max ~6 words, plain descriptive phrase like 'kid waving a card'). Do NOT write on-screen subtitles or captions — the user writes their own narration text.
7. ${getTitleRule(locale)}
${ROTATION_RULE}
8. ${CROP_RULE}
9. ${THUMBNAIL_RULE}

Format:
{
  "videoTitle": "Catchy YouTube Video Title",
  "bestThumbnailTimestamp": 3.8,
  "bestThumbnailReason": "가장 생동감 넘치고 환하게 웃는 표정",
  "segments": [
    {"start": 3.2, "end": 6.5, "reason": "Joyful smiling moment", "rotation": 0, "cropPosition": "top", "horizontalPosition": "center"}
  ]
}`;
  }

  const quickCutBudgetRule = isShortQuickClip
    ? `4. TARGET BUDGET (SHORT CLIP): Because this clip is short (${roundedDuration}s), pick 1 best cut of ${minBudget}s to ${maxBudget}s. NEVER return an empty 'segments' array.`
    : `4. TARGET BUDGET: Total combined duration MUST be roughly ${minBudget}s to ${maxBudget}s. Selecting more than 50% of the video duration is an absolute FAILURE.`;

  return `You are an elite quick-cut montage editor.
We have extracted ${frameCount} sequential keyframes from the video "${videoName}" (Total Duration: ${roundedDuration} seconds).
Each keyframe is labeled with its exact timestamp in seconds.

YOUR OBJECTIVE:
Build a fast, rhythmic 1-second-cut highlight montage from the most distinct, expressive, and visually interesting moments.
A short video may only produce 1-2 cuts, but a longer video MUST produce more cuts (up to 12) instead of one long scene.

STRICT DURATION & SELECTION RULES:
1. INTERVAL COUNT (MANDATORY >= 1): Return between ${quickCutRange.min} and ${quickCutRange.max} intervals for this ${roundedDuration}-second video. NEVER return an empty 'segments' array — the user uploaded this clip to use it, so AT LEAST 1 interval MUST be returned. Never collapse a long video into only 1-2 cuts either.
2. INDIVIDUAL INTERVAL LENGTH: Each interval MUST be between ${quickMinInterval} seconds and ${quickMaxInterval} seconds. Aim for ~1.0 second. NEVER return an interval longer than 1.5 seconds.
3. SPACING: Each interval MUST start at least 1.5 seconds after the previous interval ends. Never pick near-identical consecutive frames from the same action.
${quickCutBudgetRule}
5. VARIETY: Choose visibly different moments — a change in expression, an action transition, a shift in gaze or composition, a new subject, or a punchy reaction.
6. NO OVERLAPPING: Intervals MUST NOT overlap.
7. 'reason' is a short internal label only (2-4 words, plain descriptive phrase). Do NOT write on-screen subtitles or captions — the user writes their own narration text.
${getTitleRule(locale)}
${ROTATION_RULE}
8. ${CROP_RULE}
9. ${THUMBNAIL_RULE}

Format:
{
  "videoTitle": "Catchy YouTube Video Title",
  "bestThumbnailTimestamp": 3.8,
  "bestThumbnailReason": "가장 생동감 넘치고 환하게 웃는 표정",
  "segments": [
    {"start": 3.2, "end": 4.2, "reason": "Joyful smile", "rotation": 0, "cropPosition": "top", "horizontalPosition": "center"},
    {"start": 7.8, "end": 8.8, "reason": "Tiny happy steps", "rotation": 270, "cropPosition": "center", "horizontalPosition": "center"}
  ]
}`;
}

interface RawSegmentItem {
  start: number;
  end: number;
  reason?: string;
  rotation?: number;
  cropPosition?: string;
  horizontalPosition?: string;
}

export interface ParsedHighlightPayload {
  videoTitle?: string;
  bestThumbnailTimestamp?: number;
  bestThumbnailReason?: string;
  segments: RawSegmentItem[];
}

// LLM 응답에서 JSON 객체 또는 배열을 안전하게 추출
export function extractHighlightData(rawText: string): ParsedHighlightPayload | null {
  if (!rawText || !rawText.trim()) return null;

  const toPayload = (parsed: Record<string, unknown>): ParsedHighlightPayload => {
    const segs = Array.isArray(parsed.segments) ? (parsed.segments as RawSegmentItem[]) : [];
    return {
      videoTitle:
        typeof parsed.videoTitle === 'string'
          ? parsed.videoTitle
          : typeof parsed.title === 'string'
            ? parsed.title
            : undefined,
      bestThumbnailTimestamp:
        typeof parsed.bestThumbnailTimestamp === 'number' ? parsed.bestThumbnailTimestamp : undefined,
      bestThumbnailReason:
        typeof parsed.bestThumbnailReason === 'string'
          ? parsed.bestThumbnailReason.trim()
          : typeof parsed.thumbnailReason === 'string'
            ? parsed.thumbnailReason.trim()
            : undefined,
      segments: segs,
    };
  };

  try {
    const parsed = JSON.parse(rawText.trim()) as unknown;
    if (Array.isArray(parsed)) return { segments: parsed as RawSegmentItem[] };
    if (parsed && typeof parsed === 'object')
      return toPayload(parsed as Record<string, unknown>);
  } catch {
    // regex fallback
  }

  const objMatch = rawText.match(/\{[\s\S]*"segments"\s*:\s*\[[\s\S]*\][\s\S]*\}/);
  if (objMatch) {
    try {
      const parsed = JSON.parse(objMatch[0]) as unknown;
      if (parsed && typeof parsed === 'object')
        return toPayload(parsed as Record<string, unknown>);
    } catch {
      // ignore
    }
  }

  const arrMatch = rawText.match(/\[\s*\{[\s\S]*\}\s*\]/);
  if (arrMatch) {
    try {
      const parsed = JSON.parse(arrMatch[0]) as unknown;
      if (Array.isArray(parsed)) return { segments: parsed as RawSegmentItem[] };
    } catch {
      // ignore
    }
  }

  return null;
}

export interface ParsedHighlightResult {
  videoTitle: string;
  bestThumbnailTimestamp: number;
  bestThumbnailReason: string;
  segments: HighlightSegmentResult[];
}

// LLM 텍스트 응답에서 구간을 추출하고 길이/겹침/총합 규칙으로 정제한다 (구 클라이언트 parseAndValidateSegments 이식).
export function parseHighlightSegments(
  rawText: string,
  totalDuration: number,
  highlightMode: HighlightMode,
  fallbackTitle: string
): ParsedHighlightResult {
  const safeDuration =
    Number.isFinite(totalDuration) && totalDuration > 0
      ? Math.max(0.2, Math.round(totalDuration * 10) / 10)
      : 3.0;
  const analysisData = extractHighlightData(rawText);
  const parsed: RawSegmentItem[] = analysisData?.segments ?? [];
  const isQuickCut = highlightMode === 'quick-cut';

  const minSegmentDuration = isQuickCut
    ? Math.min(0.6, Math.max(0.2, Math.round(safeDuration * 0.35 * 10) / 10))
    : Math.min(1.2, Math.max(0.4, Math.round(safeDuration * 0.35 * 10) / 10));

  const validSegments: HighlightSegmentResult[] = [];
  let bestShortCandidate: HighlightSegmentResult | null = null;

  if (Array.isArray(parsed) && parsed.length > 0) {
    for (const item of parsed) {
      const rawStart = Number(item.start);
      const rawEnd = Number(item.end);
      if (Number.isNaN(rawStart) || Number.isNaN(rawEnd)) continue;

      let start = Math.max(0, Math.min(safeDuration, rawStart));
      let end = Math.max(0, Math.min(safeDuration, rawEnd));
      if (start >= end) continue;

      if (isQuickCut) {
        if (end - start > 1.6) {
          const mid = (start + end) / 2;
          start = Math.max(0, Math.min(Math.max(0, safeDuration - 0.1), Math.round((mid - 0.5) * 10) / 10));
          end = Math.min(safeDuration, Math.round((start + 1.0) * 10) / 10);
        }
      } else if (end - start > 5.5) {
        const mid = (start + end) / 2;
        start = Math.max(0, Math.round((mid - 2.0) * 10) / 10);
        end = Math.min(safeDuration, Math.round((mid + 2.0) * 10) / 10);
      }

      const cropPosition: HighlightSegmentResult['cropPosition'] =
        item.cropPosition === 'center' ? 'center' : item.cropPosition === 'bottom' ? 'bottom' : 'top';
      const horizontalPosition: HighlightSegmentResult['horizontalPosition'] =
        item.horizontalPosition === 'left'
          ? 'left'
          : item.horizontalPosition === 'right'
            ? 'right'
            : 'center';

      let cropOffsetYRatio = 0.2;
      if (cropPosition === 'top') cropOffsetYRatio = 0.15;
      else if (cropPosition === 'center') cropOffsetYRatio = 0.5;
      else if (cropPosition === 'bottom') cropOffsetYRatio = 0.85;

      let cropOffsetXRatio = 0.5;
      if (horizontalPosition === 'left') cropOffsetXRatio = 0.15;
      else if (horizontalPosition === 'right') cropOffsetXRatio = 0.85;

      const sceneReason = item.reason || 'AI가 감지한 극적 순간';
      const rawRotation = Number(item.rotation);
      const normalizedRotation = Number.isFinite(rawRotation)
        ? (((Math.round(rawRotation / 90) * 90) % 360) + 360) % 360
        : 0;
      const aiRotation =
        normalizedRotation === 90 || normalizedRotation === 180 || normalizedRotation === 270
          ? normalizedRotation
          : 0;
      const roundedStart = Math.round(start * 10) / 10;
      const roundedEnd = Math.min(safeDuration, Math.round(end * 10) / 10);
      const segDuration = Math.round((roundedEnd - roundedStart) * 10) / 10;
      if (segDuration <= 0) continue;

      const candidate: HighlightSegmentResult = {
        start: roundedStart,
        end: roundedEnd,
        duration: segDuration,
        reason: sceneReason,
        cropPosition,
        horizontalPosition,
        cropOffsetYRatio,
        cropOffsetXRatio,
        ...(aiRotation ? { rotation: aiRotation } : {}),
      };

      if (segDuration >= minSegmentDuration) {
        validSegments.push(candidate);
      } else if (!bestShortCandidate || candidate.duration > bestShortCandidate.duration) {
        bestShortCandidate = candidate;
      }
    }
  }

  if (validSegments.length === 0 && bestShortCandidate) {
    const targetDur = Math.min(safeDuration, minSegmentDuration);
    const mid = (bestShortCandidate.start + bestShortCandidate.end) / 2;
    const expandedStart = Math.max(
      0,
      Math.min(Math.max(0, safeDuration - targetDur), Math.round((mid - targetDur / 2) * 10) / 10)
    );
    const expandedEnd = Math.min(safeDuration, Math.round((expandedStart + targetDur) * 10) / 10);
    const expandedDuration = Math.round((expandedEnd - expandedStart) * 10) / 10;
    if (expandedDuration > 0) {
      validSegments.push({
        ...bestShortCandidate,
        start: expandedStart,
        end: expandedEnd,
        duration: expandedDuration,
      });
    }
  }

  validSegments.sort((a, b) => a.start - b.start);

  const mergedSegments: HighlightSegmentResult[] = [];
  if (isQuickCut) {
    const MIN_QUICK_CUT_GAP = 0.6;
    for (const seg of validSegments) {
      const prev = mergedSegments[mergedSegments.length - 1];
      if (prev && seg.start < prev.end + MIN_QUICK_CUT_GAP) continue;
      mergedSegments.push(seg);
    }
  } else {
    for (const seg of validSegments) {
      if (mergedSegments.length === 0) {
        mergedSegments.push(seg);
        continue;
      }
      const prev = mergedSegments[mergedSegments.length - 1];
      if (prev && seg.start < prev.end) {
        prev.end = Math.max(prev.end, seg.end);
        prev.duration = Math.round((prev.end - prev.start) * 10) / 10;
        prev.reason = `${prev.reason} + ${seg.reason}`;
        if (!prev.rotation && seg.rotation) prev.rotation = seg.rotation;
      } else {
        mergedSegments.push(seg);
      }
    }
  }

  const maxAllowedTotal = isQuickCut
    ? Math.max(2.0, Math.min(15.0, safeDuration * 0.5))
    : Math.max(3.5, Math.min(12.0, safeDuration * 0.45));
  while (
    mergedSegments.length > 1 &&
    mergedSegments.reduce((sum, s) => sum + s.duration, 0) > maxAllowedTotal
  ) {
    mergedSegments.pop();
  }

  const resolvedTitle =
    analysisData?.videoTitle?.trim() ||
    mergedSegments[0]?.reason ||
    fallbackTitle.replace(/\.[^/.]+$/, '') ||
    'video';
  const resolvedThumbTime =
    typeof analysisData?.bestThumbnailTimestamp === 'number'
      ? Math.max(0, Math.min(safeDuration, analysisData.bestThumbnailTimestamp))
      : mergedSegments[0]
        ? Math.round((mergedSegments[0].start + mergedSegments[0].duration * 0.35) * 10) / 10
        : 0;
  const resolvedThumbReason =
    analysisData?.bestThumbnailReason?.trim() ||
    mergedSegments[0]?.reason ||
    'AI가 추천한 베스트 순간';

  return {
    videoTitle: resolvedTitle,
    bestThumbnailTimestamp: resolvedThumbTime,
    bestThumbnailReason: resolvedThumbReason,
    segments: mergedSegments,
  };
}

function extractChatText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (!raw || typeof raw !== 'object') return '';
  const record = raw as Record<string, unknown>;
  if (typeof record.text === 'string') return record.text;
  const choices = Array.isArray(record.choices) ? record.choices : [];
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          const text = (part as Record<string, unknown>).text;
          if (typeof text === 'string') return text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

function extractChatModel(raw: unknown): string | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const model = (raw as Record<string, unknown>).model;
  return typeof model === 'string' && model ? model : undefined;
}

function withTimeoutSignal(parent: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('request timed out')), timeoutMs);
  let combined: AbortSignal;
  if (parent && typeof AbortSignal !== 'undefined' && 'any' in AbortSignal) {
    combined = AbortSignal.any([parent, controller.signal]);
  } else {
    combined = parent ?? controller.signal;
  }
  return { signal: combined, clear: () => clearTimeout(timer) };
}

// ---------------------------------------------------------------------------
// 자막 다듬기 (reportist-video subtitleRefineService 이식)
// ---------------------------------------------------------------------------

const TARGET_LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ko: 'Korean (한국어)',
  ja: 'Japanese (日本語)',
  zh: 'Chinese (中文)',
  es: 'Spanish (Español)',
  fr: 'French (Français)',
  de: 'German (Deutsch)',
};

export function getSubtitleTargetLanguageName(locale: string): string {
  const base = locale.toLowerCase().split('-')[0];
  return TARGET_LANGUAGE_NAMES[base] || locale;
}

/**
 * 딱딱한 AI 보고서식 단어를 제거하는 룰 기반 정제기.
 * AI 응답 후처리와 청크 실패 시 폴백에 쓴다 (구 클라이언트와 동일 규칙).
 */
export function cleanSubtitleRuleBased(
  rawText: string,
  tone: SubtitleTone = 'vlog',
  locale: string = 'ko'
): string {
  if (!rawText || !rawText.trim()) return '';

  const isKorean = locale.toLowerCase().startsWith('ko');
  let text = rawText.trim();

  const clichés = [
    /의\s*최고의\s*클라이맥스\s*순간/g,
    /최고의\s*클라이맥스\s*순간/g,
    /박진감\s*넘치는\s*액션\s*순간/g,
    /박진감\s*넘치는\s*순간/g,
    /액션\s*순간/g,
    /클라이맥스\s*순간/g,
    /클라이맥스/g,
    /하이라이트\s*순간/g,
    /하이라이트\s*장면/g,
    /하이라이트/g,
    /결정적\s*순간/g,
    /극적\s*순간/g,
    /결정적인\s*장면/g,
    /하는\s*장면/g,
    /하는\s*순간/g,
    /의\s*순간/g,
    /순간$/g,
    /장면$/g,
  ];

  for (const pattern of clichés) {
    text = text.replace(pattern, '').trim();
  }

  text = text
    .replace(/\s+/g, ' ')
    .replace(/하는\s*모습$/g, '하기')
    .replace(/보는\s*모습$/g, '보기')
    .replace(/먹는\s*모습$/g, '먹기')
    .replace(/움직이는\s*$/g, '움직이기')
    .replace(/웃는\s*$/g, '활짝 웃기')
    .replace(/앉는\s*$/g, '털썩 앉기')
    .replace(/걷는\s*$/g, '아장아장 걷기')
    .replace(/의\s*$/g, '')
    .trim();

  if (tone === 'vlog') {
    if (!text) return isKorean ? '소소하고 따뜻한 일상' : 'A little everyday moment';
  } else if (tone === 'shorts') {
    if (text && !text.endsWith('!') && !text.endsWith('?') && !text.endsWith('ㅋ')) {
      text = `${text}!`;
    }
  } else if (tone === 'natural' && isKorean) {
    if (text.endsWith('기')) {
      text = text.replace(/기$/, '며 즐거워해요');
    }
  }

  return text || rawText;
}

export function getSubtitleToneInstructions(selectedTone: SubtitleTone, loc: string): string {
  if (loc === 'ko') {
    switch (selectedTone) {
      case 'vlog':
        return `
 [톤앤매너: 감성 브이로그 (Vlog Emotion)]
 - 1인칭 화자의 시선과 따뜻한 감정이 묻어나는 자연스러운 브이로그 자막으로 다듬어 주세요.
 - **절대 금지 단어**: '클라이맥스', '순간', '장면', '액션', '포착', '박진감', '~하는 모습' 등 로봇/AI 보고서식 표현 일체 금지!
 - 분위기 있는 표현, 소소한 일상의 설렘, 귀여운 행동 묘사 위주로 표현하세요.
 - 예시:
   * "아기가 카드를 들고 움직이는 박진감 넘치는 액션 순간" ❌ -> "카드 꼭 쥐고 꼬물꼬물 탐색 중 🃏" ⭕
   * "입가에 케이크가 묻은 채 환하게 카메라를 보며 손을 부드럽게 모는 아기의 최고의 클라이맥스 순간" ❌ -> "입가에 케이크 묻히고 심쿵 미소 발사 🎂" ⭕
   * "아기가 카메라를 바라보며 안정적으로 걸어가다 예상치 못한 자리에 앉는 클라이맥스" ❌ -> "아장아장 걷다가 털썩 주저앉기 🐾" ⭕
   * "바닷가 산책하는 장면" ❌ -> "여유로운 바닷가 산책 🌊" ⭕`;
      case 'shorts':
        return `
 [톤앤매너: 텐션 UP 쇼츠/릴스 (Shorts & Reels Tension)]
 - 유튜브 쇼츠/인스타 릴스 스타일에 어울리는 짧고 굵은 리액션, 위트, 빵 터지는 자막으로 다듬어 주세요.
 - **절대 금지 단어**: '클라이맥스', '박진감 넘치는', '보고서식 설명'
 - 예시:
   * "카드 들고 급발진 ㅋㅋㅋ"
   * "케이크 먹방 레전드 찍음 🎂"
   * "갑자기 왜 거기 앉는데 🤣"`;
      case 'natural':
        return `
 [톤앤매너: 자연스러운 구어체 (Conversational)]
 - 친구나 가족에게 이야기하듯 친근하고 부드러운 구어체(~해요, ~했어)로 다듬어 주세요.
 - **절대 금지 단어**: '클라이맥스', '순간', '장면'
 - 예시:
   * "카드 들고 신나게 움직여요"
   * "케이크 묻히고 활짝 웃어줬어요"
   * "열심히 걷다가 털썩 앉았어요"`;
      case 'minimal':
      default:
        return `
 [톤앤매너: 담백한 일상 요약 (Minimal & Clean)]
 - 군더더기 없이 깔끔하고 담백하게 핵심 행동과 상황만 정갈하게 정리해 주세요.
 - **절대 금지 단어**: '클라이맥스', '순간', '박진감'
 - 예시:
   * "카드 놀이 시간"
   * "달콤한 케이크 한 입"
   * "아장아장 걸음마"`;
    }
  }

  return `
 [Tone: Natural Vlog Style]
 - Rewrite into natural, warm, human-like vlog subtitles.
 - NEVER use robotic phrases like "climax", "action moment", "highlight scene", or "dramatic moment".
 - Make it sound like a real creator's caption.`;
}

export interface SubtitleSegmentContext {
  index: number;
  id: string;
  originalText: string;
  sourceVideo: string;
  timeRange: string;
  date: string;
  location: string;
}

export function buildSubtitlePrompts(params: {
  chunk: SubtitleSegmentContext[];
  totalCount: number;
  videoTitle: string;
  targetLangName: string;
  tone: SubtitleTone;
  locale: string;
  isQuickCut: boolean;
}): { systemPrompt: string; userPrompt: string } {
  const { chunk, totalCount, videoTitle, targetLangName, tone, locale, isQuickCut } = params;

  const systemPrompt = `You are a professional YouTube vlog editor and caption director.
Your job is to read sequential video clips from a timeline and polish the robotic, dry AI scene titles into cohesive, emotionally engaging, and natural vlog captions that connect together into a smooth story.`;

  const chunkWithRef = chunk.map((c, i) => ({ ref: i + 1, ...c }));

  const userPrompt = `Overall Video Title: "${videoTitle || 'Vlog Highlight'}"
Target Language: ${targetLangName}

[CRITICAL LANGUAGE RULE]
- Every subtitle you output MUST be written in ${targetLangName}.
- IGNORE the language of "originalText". Even when the original text is English or any other language, you MUST translate it into ${targetLangName} first, then rewrite it. NEVER copy the original text verbatim.
- If an original text is already in ${targetLangName}, just polish it naturally. Do not switch back to the source language.

${getSubtitleToneInstructions(tone, locale)}

Here is a sequential slice of the timeline (${chunk.length} clips, ${totalCount} clips in the whole video):
${JSON.stringify(chunkWithRef, null, 2)}

[INSTRUCTIONS]
1. Understand the storyline flow of these clips.
2. Rewrite EACH clip's subtitle so they feel like one cohesive, naturally flowing vlog story in ${targetLangName}. CRITICAL: every subtitle MUST describe ONLY its own clip's originalText. NEVER move a description to a different clip, even if the story would flow better that way.
${
  isQuickCut
    ? `3. Keep each subtitle ULTRA-SHORT: 2 to 4 words. Each cut lasts only about 1 second, so the caption must be readable instantly in ${targetLangName}.`
    : `3. Keep each subtitle concise (12~35 characters recommended for video subtitles in ${targetLangName}).`
}
4. Return exactly one entry per clip. In each entry copy "ref", "index" and "id" EXACTLY from the same clip object above — all three must refer to the same clip. Do NOT leave out any clip.
5. Output MUST be strictly valid JSON without markdown wrapping:
{
  "refinedSubtitles": [
    { "ref": 1, "index": 1, "id": "segment-id-1", "subtitle": "자연스럽게 교정된 브이로그 자막" }
  ]
}`;

  return { systemPrompt, userPrompt };
}

function parseSubtitleSegmentContexts(
  input: Record<string, unknown>
): SubtitleSegmentContext[] {
  const rawSegments = optArray(input, 'segments');
  if (!rawSegments || rawSegments.length === 0) {
    throw JobError.invalid('segments is required');
  }
  return rawSegments.map((item, position) => {
    const rec = asRecord(item, `segments[${position}]`);
    const id = optString(rec, 'id') ?? optString(rec, 'segmentId') ?? String(position + 1);
    const originalText =
      optString(rec, 'originalText') ??
      optString(rec, 'subtitleTitle') ??
      optString(rec, 'reason') ??
      optString(rec, 'text') ??
      '';
    const index = optInteger(rec, 'index') ?? position + 1;
    let timeRange = optString(rec, 'timeRange') ?? '';
    if (!timeRange) {
      const start = optNumber(rec, 'start');
      const end = optNumber(rec, 'end');
      if (start !== undefined && end !== undefined) {
        const duration = optNumber(rec, 'duration') ?? end - start;
        timeRange = `${start.toFixed(1)}s ~ ${end.toFixed(1)}s (${duration.toFixed(1)}s)`;
      }
    }
    return {
      index,
      id,
      originalText: originalText.trim(),
      sourceVideo: optString(rec, 'sourceVideo') ?? optString(rec, 'sourceVideoName') ?? '',
      timeRange,
      date: optString(rec, 'date') ?? optString(rec, 'subtitleDate') ?? '',
      location: optString(rec, 'location') ?? optString(rec, 'locationName') ?? '',
    };
  });
}

function resolveSubtitleSlots(
  list: unknown[],
  chunk: SubtitleSegmentContext[]
): Map<string, string> {
  const byRef = new Map<number, SubtitleSegmentContext>(chunk.map((c, i) => [i + 1, c]));
  const byIndex = new Map<number, SubtitleSegmentContext>(chunk.map((c) => [c.index, c]));
  const byId = new Map<string, SubtitleSegmentContext>(chunk.map((c) => [c.id, c]));
  const asInt = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
    if (typeof v === 'string' && /^\d+$/.test(v.trim())) return parseInt(v.trim(), 10);
    return null;
  };
  const resolveSlot = (item: Record<string, unknown>): SubtitleSegmentContext | null => {
    const slots = new Set<SubtitleSegmentContext>();
    let sawIdentifier = false;
    if (item.ref !== undefined && item.ref !== null && item.ref !== '') {
      sawIdentifier = true;
      const slot = asInt(item.ref) !== null ? byRef.get(asInt(item.ref) as number) : undefined;
      if (!slot) return null;
      slots.add(slot);
    }
    if (item.index !== undefined && item.index !== null && item.index !== '') {
      sawIdentifier = true;
      const slot = asInt(item.index) !== null ? byIndex.get(asInt(item.index) as number) : undefined;
      if (!slot) return null;
      slots.add(slot);
    }
    const rawId = item.id ?? item.segmentId;
    if (rawId !== undefined && rawId !== null && rawId !== '') {
      sawIdentifier = true;
      if (typeof rawId === 'number') {
        const slot = byIndex.get(Math.trunc(rawId));
        if (!slot) return null;
        slots.add(slot);
      } else {
        const slot = byId.get(String(rawId).trim());
        if (!slot) return null;
        slots.add(slot);
      }
    }
    return sawIdentifier && slots.size === 1 ? ([...slots][0] as SubtitleSegmentContext) : null;
  };

  const map = new Map<string, SubtitleSegmentContext>();
  const result = new Map<string, string>();
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const subText = record.subtitle ?? record.text;
    if (typeof subText !== 'string' || !subText.trim()) continue;
    const slot = resolveSlot(record);
    if (!slot || map.has(slot.id)) continue;
    map.set(slot.id, slot);
    result.set(slot.id, subText.trim());
  }
  return result;
}

export function createVideoJobs(gateway: GatewayClient): JobDefinition[] {
  const analyzeHighlights: JobDefinition = {
    id: 'video.analyzeHighlights',
    name: '영상 AI 컷 분석',
    description:
      '로컬에서 추출한 프레임 시퀀스와 메타데이터를 받아 하이라이트 구간을 분석합니다. 프롬프트(story/quick-cut 규칙, 구간 예산, 회전·크롭·썸네일 판정)는 서버에서 붙이고, 응답 JSON을 파싱·정제(트리밍/병합/총 길이 상한)해 segments와 추천 제목·썸네일을 반환합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        frames: {
          type: 'array',
          description: '추출 프레임 목록 [{timestamp(초), dataUrl}] (로컬에서 1초 간격 등으로 추출)',
          items: {
            type: 'object',
            properties: {
              timestamp: { type: 'number', description: '프레임 시각(초)' },
              dataUrl: { type: 'string', description: '프레임 data URL' },
            },
            required: ['timestamp', 'dataUrl'],
          },
        },
        videoDuration: numProp('영상 전체 길이(초). 없으면 마지막 프레임 시각으로 추정해요'),
        videoName: strProp('영상 파일명 (프롬프트 맥락용)'),
        model: strProp('비전 모델 ID (미지정 시 게이트웨이가 자동 선택해요)'),
        reasoningEffort: {
          type: 'string',
          enum: [...REASONING_EFFORTS],
          description: '추론 노력도 (기본 low 수준 권장, none이면 생략해요)',
        },
        highlightMode: {
          type: 'string',
          enum: [...HIGHLIGHT_MODES],
          description: 'story=감성 하이라이트(1~3구간), quick-cut=1초 컷 몬타주',
        },
        locale: strProp('추천 제목 언어 코드 (기본 en)'),
      },
      ['frames']
    ),
    outputSchema: objSchema({
      videoTitle: strProp('AI 추천 영상 제목'),
      bestThumbnailTimestamp: numProp('추천 썸네일 키프레임 시각(초)'),
      bestThumbnailReason: strProp('썸네일 추천 이유'),
      segments: {
        type: 'array',
        description: '정제된 하이라이트 구간 목록',
        items: {
          type: 'object',
          properties: {
            start: { type: 'number' },
            end: { type: 'number' },
            duration: { type: 'number' },
            reason: { type: 'string', description: '내부 라벨 (자막 아님)' },
            rotation: { type: 'number', description: '시계 방향 회전 보정각 90|180|270 (0이면 생략)' },
            cropPosition: { type: 'string', enum: ['top', 'center', 'bottom'] },
            horizontalPosition: { type: 'string', enum: ['left', 'center', 'right'] },
            cropOffsetYRatio: { type: 'number' },
            cropOffsetXRatio: { type: 'number' },
          },
          required: ['start', 'end', 'duration', 'reason'],
        },
      },
      model: strProp('실제 사용 모델'),
      rawText: strProp('AI 원본 응답 텍스트'),
    }),
    flow: [
      {
        id: 'client-frames',
        label: '로컬 프레임 추출',
        sublabel: 'reportist-video',
        kind: 'client',
        description: '브라우저에서 영상을 1초 간격 등으로 잘라 프레임(dataUrl)과 길이·이름만 보냅니다.',
      },
      {
        id: 'prompt',
        label: '프롬프트 생성',
        sublabel: 'story / quick-cut 규칙',
        kind: 'process',
        description: '영상 길이에 맞는 구간 예산, 회전·크롭·썸네일 판정 규칙을 붙여 프롬프트를 만듭니다.',
      },
      {
        id: 'llm',
        label: 'AI 게이트웨이 호출',
        sublabel: 'POST /v1/chat/completions',
        kind: 'llm',
        description: '스트리밍으로 받아 본문을 합산하고, 유효 구간이 없으면 비스트리밍으로 한 번 더 시도합니다.',
      },
      {
        id: 'validate',
        label: '응답 파싱·구간 검증',
        sublabel: '트리밍 / 병합 / 총합 상한',
        kind: 'process',
        description: 'JSON을 추출하고 구간 길이·겹침·총 하이라이트 길이를 규칙으로 정제합니다.',
      },
      {
        id: 'output',
        label: '구간 반환',
        sublabel: 'segments + 추천 제목/썸네일',
        kind: 'output',
        description: '클라이언트가 id·출처 영상·자막 날짜/위치를 붙여 사용합니다.',
      },
    ],
    async run(input, ctx) {
      const rawFrames = optArray(input, 'frames');
      if (!rawFrames || rawFrames.length === 0) throw JobError.invalid('frames is required');
      const frames: FrameInput[] = rawFrames.map((item, idx) => {
        const rec = asRecord(item, `frames[${idx}]`);
        const timestamp = optNumber(rec, 'timestamp');
        if (timestamp === undefined) throw JobError.invalid(`frames[${idx}].timestamp is required`);
        const dataUrl = optString(rec, 'dataUrl', 'data_url') ?? optString(rec, 'url');
        if (!dataUrl) throw JobError.invalid(`frames[${idx}].dataUrl is required`);
        return { timestamp, dataUrl };
      });

      const videoName = optString(input, 'videoName', 'video_name') ?? '';
      const locale = optString(input, 'locale') ?? 'en';
      const highlightMode = optEnum(input, 'highlightMode', HIGHLIGHT_MODES) ?? 'story';
      const model = optString(input, 'model');
      const reasoningEffort = optEnum(input, 'reasoningEffort', REASONING_EFFORTS);

      const videoDurationIn = optNumber(input, 'videoDuration', 'video_duration');
      const rawDuration =
        videoDurationIn !== undefined && videoDurationIn > 0
          ? videoDurationIn
          : Math.max(1.0, Math.max(...frames.map((f) => f.timestamp)) + 0.5);
      const roundedDuration = Math.round(rawDuration * 10) / 10;

      const prompt = buildHighlightPrompt({
        frameCount: frames.length,
        videoName,
        roundedDuration,
        locale,
        highlightMode,
      });

      const messageContent: Array<Record<string, unknown>> = [{ type: 'text', text: prompt }];
      frames.forEach((frame, i) => {
        messageContent.push({
          type: 'text',
          text: `[Frame #${i + 1} at timestamp ${frame.timestamp.toFixed(1)}s]`,
        });
        messageContent.push({ type: 'image_url', image_url: { url: frame.dataUrl } });
      });

      const body: Record<string, unknown> = {
        messages: [{ role: 'user', content: messageContent }],
        temperature: 0.2,
        data_collection: 'deny',
        zdr: true,
      };
      setIfDefined(body, 'model', model);
      if (reasoningEffort && reasoningEffort !== 'none') body.reasoning_effort = reasoningEffort;

      const userHeaders = pickUserHeaders(ctx.headers);
      let rawText = '';
      let usedModel = model;
      let lastError: unknown = null;

      try {
        const aggregated = await gateway.postJson('/v1/chat/completions', { ...body, stream: true }, {
          signal: ctx.signal,
          stream: true,
          headers: userHeaders,
        });
        rawText = extractChatText(aggregated);
        usedModel = extractChatModel(aggregated) ?? usedModel;
      } catch (err) {
        if (ctx.signal?.aborted) throw err;
        lastError = err;
      }

      let parsed = parseHighlightSegments(rawText, roundedDuration, highlightMode, videoName);
      if (parsed.segments.length === 0 && !ctx.signal?.aborted) {
        try {
          const raw = await gateway.postJson(
            '/v1/chat/completions',
            { ...body, stream: false },
            { signal: ctx.signal, headers: userHeaders }
          );
          const retryText = extractChatText(raw);
          if (retryText) rawText = retryText;
          usedModel = extractChatModel(raw) ?? usedModel;
          parsed = parseHighlightSegments(rawText, roundedDuration, highlightMode, videoName);
        } catch (err) {
          if (ctx.signal?.aborted) throw err;
          lastError = err;
        }
      }

      if (parsed.segments.length === 0) {
        const detail = lastError instanceof Error ? lastError.message : undefined;
        throw JobError.upstream(
          'AI 응답에서 유효한 하이라이트 구간을 받지 못했어요',
          undefined,
          detail ? { reason: detail } : undefined
        );
      }

      return {
        videoTitle: parsed.videoTitle,
        bestThumbnailTimestamp: parsed.bestThumbnailTimestamp,
        bestThumbnailReason: parsed.bestThumbnailReason,
        segments: parsed.segments,
        ...(usedModel ? { model: usedModel } : {}),
        rawText,
      };
    },
  };

  const refineSubtitles: JobDefinition = {
    id: 'video.refineSubtitles',
    name: '영상 자막 다듬기',
    description:
      '컷별 원문 자막을 받아 전체 맥락을 살려 자연스러운 브이로그 자막으로 다듬습니다. 20컷 청크로 나눠 병렬 호출하고, ref/index/id를 대조해 엉뚱한 컷에 자막이 붙지 않게 하며, 실패한 청크는 룰 기반으로 폴백합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        segments: {
          type: 'array',
          description: '컷 목록 [{id, originalText, sourceVideo?, timeRange?, date?, location?}]',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: '컷 ID' },
              index: { type: 'integer', description: '전체 순서 (1부터, 없으면 배열 순서)' },
              originalText: { type: 'string', description: '원문 자막/라벨 (subtitleTitle, reason 별칭 허용)' },
              sourceVideo: { type: 'string' },
              timeRange: { type: 'string', description: '예: 3.2s ~ 4.2s (1.0s), 없으면 start/end로 만들어요' },
              start: { type: 'number' },
              end: { type: 'number' },
              duration: { type: 'number' },
              date: { type: 'string' },
              location: { type: 'string' },
            },
            required: ['id', 'originalText'],
          },
        },
        tone: {
          type: 'string',
          enum: [...SUBTITLE_TONES],
          description: 'vlog/shorts/natural/minimal (기본 vlog)',
        },
        locale: strProp('목표 언어 코드 (기본 ko)'),
        videoTitle: strProp('전체 영상 제목 (맥락용)'),
        model: strProp('모델 ID (미지정 시 게이트웨이가 자동 선택해요)'),
        highlightMode: {
          type: 'string',
          enum: [...HIGHLIGHT_MODES],
          description: 'quick-cut이면 1초에 읽히는 초단문 자막으로 다듬어요',
        },
      },
      ['segments']
    ),
    outputSchema: objSchema({
      subtitles: {
        type: 'object',
        description: '컷 id -> 다듬어진 자막 맵 (실패분 포함 전 컷)',
      },
      refinedSubtitles: {
        type: 'array',
        description: '배열 형태 [{id, subtitle}]',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            subtitle: { type: 'string' },
          },
          required: ['id', 'subtitle'],
        },
      },
      failedBatches: { type: 'integer', description: '룰 폴백으로 처리한 청크 수' },
      totalBatches: { type: 'integer', description: '전체 청크 수' },
      model: strProp('모델 ID'),
    }),
    flow: [
      {
        id: 'client-segments',
        label: '컷 원문 전송',
        sublabel: 'reportist-video',
        kind: 'client',
        description: '클라이언트가 컷 id와 원문 자막만 보냅니다. 톤·언어는 선택값으로 넘깁니다.',
      },
      {
        id: 'chunk',
        label: '청크 분할',
        sublabel: '20컷 단위',
        kind: 'process',
        description: '한 번에 보내면 JSON이 잘리는 문제를 막기 위해 20컷씩 나누고 동시 4개까지 병렬로 처리합니다.',
      },
      {
        id: 'llm',
        label: 'AI 게이트웨이 호출',
        sublabel: 'POST /v1/chat/completions',
        kind: 'llm',
        description: '청크마다 시스템/사용자 프롬프트를 붙여 스트리밍으로 호출합니다.',
      },
      {
        id: 'resolve',
        label: '컷 대조·후처리',
        sublabel: 'ref / index / id',
        kind: 'process',
        description: '응답의 ref·index·id가 모두 같은 컷을 가리킬 때만 채택하고, 룰 기반으로 다듬습니다.',
      },
      {
        id: 'output',
        label: '자막 반환',
        sublabel: 'subtitles 맵',
        kind: 'output',
        description: '실패한 청크는 룰 폴백으로 채워 전 컷 자막을 돌려주고 실패 청크 수를 함께 알립니다.',
      },
    ],
    async run(input, ctx) {
      const contexts = parseSubtitleSegmentContexts(input);
      const tone: SubtitleTone = optEnum(input, 'tone', SUBTITLE_TONES) ?? 'vlog';
      const locale = optString(input, 'locale') ?? 'ko';
      const videoTitle = optString(input, 'videoTitle') ?? '';
      const model = optString(input, 'model');
      const highlightMode = optEnum(input, 'highlightMode', HIGHLIGHT_MODES) ?? 'story';
      const isQuickCut = highlightMode === 'quick-cut';
      const targetLangName = getSubtitleTargetLanguageName(locale);

      const userHeaders = pickUserHeaders(ctx.headers);
      const hasUserKey = Boolean(userHeaders['x-user-api-key']);

      const chunks: SubtitleSegmentContext[][] = [];
      for (let i = 0; i < contexts.length; i += REFINE_CHUNK_SIZE) {
        chunks.push(contexts.slice(i, i + REFINE_CHUNK_SIZE));
      }

      const resultMap: Record<string, string> = {};
      let failedBatches = 0;

      const refineChunk = async (chunk: SubtitleSegmentContext[]) => {
        if (ctx.signal?.aborted) return;
        const { systemPrompt, userPrompt } = buildSubtitlePrompts({
          chunk,
          totalCount: contexts.length,
          videoTitle,
          targetLangName,
          tone,
          locale,
          isQuickCut,
        });

        let chunkResult: Record<string, string> | null = null;
        const timeout = withTimeoutSignal(ctx.signal, REFINE_REQUEST_TIMEOUT_MS);
        try {
          const body: Record<string, unknown> = {
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.4,
            max_tokens: 4096,
            data_collection: 'deny',
            zdr: true,
            stream: true,
          };
          setIfDefined(body, 'model', model);
          if (!hasUserKey) body.reasoning_effort = 'low';

          const aggregated = await gateway.postJson('/v1/chat/completions', body, {
            signal: timeout.signal,
            stream: true,
            headers: userHeaders,
          });
          const rawText = extractChatText(aggregated);
          if (!rawText.trim()) throw new Error('empty stream content');

          const cleanJsonStr = rawText
            .replace(/```json/gi, '')
            .replace(/```/g, '')
            .trim();
          const parsed = JSON.parse(cleanJsonStr) as Record<string, unknown>;
          const list = (parsed.refinedSubtitles ?? parsed.subtitles) as unknown;
          if (Array.isArray(list) && list.length > 0) {
            const resolved = resolveSubtitleSlots(list, chunk);
            if (resolved.size > 0) {
              chunkResult = {};
              for (const [id, subtitle] of resolved) {
                chunkResult[id] = cleanSubtitleRuleBased(subtitle, tone, locale);
              }
            }
          }
        } catch {
          if (ctx.signal?.aborted) return;
          chunkResult = null;
        } finally {
          timeout.clear();
        }

        if (chunkResult) {
          Object.assign(resultMap, chunkResult);
        } else {
          failedBatches += 1;
          for (const item of chunk) {
            resultMap[item.id] = cleanSubtitleRuleBased(item.originalText, tone, locale);
          }
        }
      };

      let nextChunkIndex = 0;
      const worker = async () => {
        while (!ctx.signal?.aborted) {
          const index = nextChunkIndex++;
          if (index >= chunks.length) return;
          const chunk = chunks[index];
          if (chunk) await refineChunk(chunk);
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(REFINE_CHUNK_CONCURRENCY, Math.max(1, chunks.length)) }, () =>
          worker()
        )
      );

      for (const seg of contexts) {
        if (!resultMap[seg.id]) {
          resultMap[seg.id] = cleanSubtitleRuleBased(seg.originalText, tone, locale);
        }
      }

      return {
        subtitles: resultMap,
        refinedSubtitles: contexts.map((c) => ({ id: c.id, subtitle: resultMap[c.id] ?? '' })),
        failedBatches,
        totalBatches: chunks.length,
        ...(model ? { model } : {}),
      };
    },
  };


  const synthesizeSpeech: JobDefinition = {
    id: 'video.synthesizeSpeech',
    name: '영상 보이스 합성',
    description:
      '내레이션 텍스트를 받아 모델 카탈로그로 음성·응답 형식·단어 타임스탬프 지원을 확인한 뒤 AI 게이트웨이로 음성을 합성합니다. 타임스탬프 요청이 거절되면 타임스탬프 없이 한 번 더 시도합니다. 바이너리 음성은 audioBase64로, 단어 타이밍 JSON은 raw로 반환합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        text: strProp('읽을 텍스트'),
        model: strProp('TTS 모델 ID (미지정 시 게이트웨이가 자동 선택해요)'),
        voice: strProp('음성 ID. enum 모델에서 목록에 없으면 첫 지원 음성으로 바꿔요'),
        language: strProp('BCP 47 언어 태그'),
        speed: numProp('속도 0.25~4'),
        instructions: strProp('연기/톤 지시문'),
      },
      ['text']
    ),
    outputSchema: objSchema({
      audioBase64: strProp('인코딩된 오디오 (바이너리 응답 시)'),
      mimeType: strProp('오디오 MIME 타입'),
      format: strProp('실제 요청한 응답 형식'),
      bytes: { type: 'integer' },
      voice: strProp('실제 쓴 음성 ID'),
      url: strProp('outputDelivery=url 인 JSON 응답의 URL'),
      contentType: strProp('응답 MIME 타입 (JSON/텍스트 응답 시)'),
      raw: { description: 'JSON 응답 원본 ({audio, media_type, words} 등) 또는 SSE 텍스트' },
    }),
    flow: [
      {
        id: 'client-voice',
        label: '보이스 설정',
        sublabel: 'reportist-video',
        kind: 'client',
        description: '설정 화면에서 고른 모델/음성과 내레이션 텍스트만 보냅니다.',
      },
      {
        id: 'catalog',
        label: '모델 카탈로그 확인',
        sublabel: 'GET /v1/audio/speech/models',
        kind: 'llm',
        description: '쓸 수 있는 음성, 응답 형식, 단어 타임스탬프 지원을 확인합니다. 조회에 실패하면 기본값으로 진행해요.',
      },
      {
        id: 'prepare',
        label: '요청 준비',
        sublabel: '음성·형식 자동 선택',
        kind: 'process',
        description:
          'enum 모델에서 고른 음성이 목록에 없으면 첫 음성으로 바꾸고, 지원 형식 중 mp3>wav>pcm 순으로 고릅니다.',
      },
      {
        id: 'speech',
        label: 'AI 게이트웨이 호출',
        sublabel: 'POST /v1/audio/speech',
        kind: 'llm',
        description: '단어 타임스탬프를 함께 요청하고, 거절되면 타임스탬프 없이 한 번 더 시도합니다.',
      },
      {
        id: 'output',
        label: '오디오 반환',
        sublabel: 'audioBase64 / raw',
        kind: 'output',
        description:
          '바이너리는 base64로, 단어 구간 JSON은 raw 그대로 돌려줍니다. 클라이언트는 길이 측정과 자막 큐 생성을 합니다.',
      },
    ],
    async run(input, ctx) {
      const text = optString(input, 'text') ?? optString(input, 'input');
      if (!text?.trim()) throw JobError.invalid('text is required');
      const model = optString(input, 'model');
      const language = optString(input, 'language');
      const instructions = optString(input, 'instructions');
      const speed = optNumber(input, 'speed');
      if (speed !== undefined && (speed < 0.25 || speed > 4)) {
        throw JobError.invalid('speed must be between 0.25 and 4');
      }
      const userHeaders = pickUserHeaders(ctx.headers);

      interface SpeechCatalogInfo {
        voices: string[];
        voiceType: string;
        responseFormats: string[];
        timestampGranularities: string[] | null;
      }
      let catalog: SpeechCatalogInfo | null = null;
      if (model) {
        try {
          const rawCatalog = await gateway.getJson(
            '/v1/audio/speech/models',
            { model },
            ctx.signal,
            userHeaders
          );
          if (rawCatalog && typeof rawCatalog === 'object' && !Array.isArray(rawCatalog)) {
            const rec = rawCatalog as Record<string, unknown>;
            const rawVoices = Array.isArray(rec.voices) ? rec.voices : [];
            const voices = rawVoices.flatMap((voice) => {
              if (typeof voice === 'string') return voice ? [voice] : [];
              if (voice && typeof voice === 'object') {
                const id = (voice as Record<string, unknown>).id;
                return typeof id === 'string' && id ? [id] : [];
              }
              return [];
            });
            catalog = {
              voices,
              voiceType: typeof rec.voice_type === 'string' ? rec.voice_type : '',
              responseFormats: Array.isArray(rec.response_formats)
                ? rec.response_formats.filter((f): f is string => typeof f === 'string')
                : [],
              timestampGranularities: Array.isArray(rec.timestamp_granularities)
                ? rec.timestamp_granularities.filter((f): f is string => typeof f === 'string')
                : null,
            };
          }
        } catch (err) {
          if (ctx.signal?.aborted) throw err;
          catalog = null;
        }
      }

      let effectiveVoice = optString(input, 'voice')?.trim() || undefined;
      if (
        catalog &&
        catalog.voiceType === 'enum' &&
        catalog.voices.length > 0 &&
        (!effectiveVoice || !catalog.voices.includes(effectiveVoice))
      ) {
        effectiveVoice = catalog.voices[0];
      }

      const SUPPORTED_FORMATS = ['mp3', 'wav', 'pcm'] as const;
      let responseFormat: string = 'mp3';
      if (catalog && catalog.responseFormats.length > 0) {
        responseFormat =
          SUPPORTED_FORMATS.find((f) => catalog?.responseFormats.includes(f)) ?? 'mp3';
      }

      const wantTimestamps = catalog?.timestampGranularities
        ? catalog.timestampGranularities.includes('word')
        : true;

      const buildBody = (withTimestamps: boolean): Record<string, unknown> => {
        const body: Record<string, unknown> = {
          input: text.trim(),
          response_format: responseFormat,
        };
        setIfDefined(body, 'model', model);
        setIfDefined(body, 'voice', effectiveVoice);
        setIfDefined(body, 'language', language);
        setIfDefined(body, 'instructions', instructions);
        setIfDefined(body, 'speed', speed);
        if (withTimestamps) body.timestamp_granularities = ['word'];
        return body;
      };

      let result: SpeechResult;
      try {
        result = await gateway.postSpeech(
          '/v1/audio/speech',
          buildBody(wantTimestamps),
          ctx.signal,
          userHeaders
        );
      } catch (err) {
        if (!wantTimestamps || ctx.signal?.aborted) throw err;
        // 타임스탬프 요청을 거절하는 모델도 타임스탬프 없이 한 번 더 시도해 합성 자체는 살린다.
        try {
          result = await gateway.postSpeech(
            '/v1/audio/speech',
            buildBody(false),
            ctx.signal,
            userHeaders
          );
        } catch {
          throw err;
        }
      }

      if (result.kind === 'binary') {
        return {
          audioBase64: Buffer.from(result.bytes).toString('base64'),
          mimeType: result.contentType,
          format: responseFormat,
          bytes: result.bytes.byteLength,
          ...(effectiveVoice ? { voice: effectiveVoice } : {}),
        };
      }
      if (result.kind === 'json') {
        const data = result.data;
        const url =
          data && typeof data === 'object' && !Array.isArray(data)
            ? (data as Record<string, unknown>).url
            : undefined;
        return {
          contentType: result.contentType,
          format: responseFormat,
          ...(typeof url === 'string' && url ? { url } : {}),
          ...(effectiveVoice ? { voice: effectiveVoice } : {}),
          raw: data,
        };
      }
      return {
        contentType: result.contentType,
        format: responseFormat,
        ...(effectiveVoice ? { voice: effectiveVoice } : {}),
        raw: result.text,
      };
    },
  };

  return [analyzeHighlights, refineSubtitles, synthesizeSpeech];
}
