// src/services/subtitleRefineService.ts - 전체 맥락 기반 자막 브이로그화 및 톤앤매너 정제 서비스
import type { GatewayConfig } from '../types/gateway.ts';
import type { HighlightMode, HighlightSegment, SubtitleTone } from '../types/video.ts';
import { DEFAULT_CONFIG, FALLBACK_VIDEO_MODELS } from './gatewayClient.ts';
import { executeApiGatewayJob } from './apiGatewayClient.ts';
import { getStoredUserApiKeyConfig, isByokActive } from './userApiKeyService.ts';

export const SUBTITLE_TONE_STORAGE_KEY = 'reportist_video_subtitle_tone';
export const DEFAULT_SUBTITLE_TONE: SubtitleTone = 'vlog';

// 자막 다듬기 클라이언트 대기 상한 (청크 분할·청크별 타임아웃은 서버 잡이 한다).
const REFINE_TOTAL_BUDGET_MS = 300_000;

/**
 * 브라우저 localStorage에 저장된 자막 톤앤매너 설정 불러오기
 */
export function getStoredSubtitleTone(): SubtitleTone {
  try {
    const saved = localStorage.getItem(SUBTITLE_TONE_STORAGE_KEY) as SubtitleTone | null;
    if (saved && (saved === 'vlog' || saved === 'shorts' || saved === 'natural' || saved === 'minimal')) {
      return saved;
    }
  } catch {
    // fallback
  }
  return DEFAULT_SUBTITLE_TONE;
}

/**
 * 자막 톤앤매너 설정 localStorage 저장
 */
export function setStoredSubtitleTone(tone: SubtitleTone): void {
  try {
    localStorage.setItem(SUBTITLE_TONE_STORAGE_KEY, tone);
  } catch {
    // ignore
  }
}

/**
 * 딱딱한 AI 보고서식 단어('클라이맥스', '박진감 넘치는 액션 순간' 등)를 제거하는 룰 기반 정제기
 * AI Gateway 연결 실패 시의 비상 폴백 및 AI 응답 후처리용
 */
export function cleanSubtitleRuleBased(
  rawText: string,
  tone: SubtitleTone = 'vlog',
  locale: string = 'ko'
): string {
  if (!rawText || !rawText.trim()) return '';

  const isKorean = locale.toLowerCase().startsWith('ko');
  let text = rawText.trim();

  // 흔한 AI 상투 문구 치환 / 제거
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

  // 꼬리표 정리 및 조사 교정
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

  // 톤에 따른 마무리 처리 (비한국어 로케일에는 한국어 폴백 문구를 쓰지 않는다)
  if (tone === 'vlog') {
    // 감성 브이로그: 따뜻하고 부드러운 종결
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

/**
 * 현재 자막이 UI 언어와 다른 언어(대표적으로 영어)로 만들어졌는지 간단히 판정한다.
 * 자막 단계의 언어 불일치 안내 배너를 보여줄 때 사용한다.
 */
export function detectSubtitleLanguageMismatch(
  texts: Array<string | undefined>,
  targetLocale: string
): boolean {
  const samples = texts
    .filter((t): t is string => Boolean(t && t.trim()))
    .slice(0, 40)
    .map((t) => t.trim());
  if (samples.length === 0) return false;

  const target = targetLocale.toLowerCase().split('-')[0];
  if (target === 'en') {
    const korean = samples.filter((t) => /[\uAC00-\uD7A3]/.test(t)).length;
    return korean / samples.length > 0.5;
  }

  const targetScript: RegExp | null =
    target === 'ko'
      ? /[\uAC00-\uD7A3]/
      : target === 'ja'
        ? /[\u3040-\u30ff\u4e00-\u9faf]/
        : target === 'zh'
          ? /[\u4e00-\u9faf]/
          : null;

  // es/fr/de 등 라틴 문자권은 영어와 구분이 어려우므로 배너를 띄우지 않는다.
  if (!targetScript) return false;

  const withTarget = samples.filter((t) => targetScript.test(t)).length;
  const withForeignLatin = samples.filter(
    (t) => /[A-Za-z]{3}/.test(t) && !targetScript.test(t)
  ).length;
  return withForeignLatin / samples.length > 0.5 && withTarget / samples.length < 0.2;
}

export interface RefineSubtitlesParams {
  segments: HighlightSegment[];
  tone?: SubtitleTone;
  videoTitle?: string;
  locale?: string;
  model?: string;
  config?: GatewayConfig;
  signal?: AbortSignal;
  /** 하이라이트 방식 (quick-cut이면 1초 안에 읽히는 초단문 자막으로 정제) */
  highlightMode?: HighlightMode;
  /** 청크별 진행률 (완료 컷 수 / 전체 컷 수) */
  onProgress?: (completed: number, total: number) => void;
  /** AI 호출이 실패해 룰 기반 폴백으로 처리된 청크가 있을 때 호출 */
  onFallback?: (info: { failedBatches: number; totalBatches: number }) => void;
}

/**
 * 전체 하이라이트 세그먼트의 시간 흐름과 맥락을 파악하여 브이로그 톤으로 일괄 정제.
 *
 * 프롬프트 구성·20컷 청크 분할·병렬 호출·ref/index/id 대조·룰 후처리는
 * api-gateway의 video.refineSubtitles 잡이 한다. 클라이언트는 컷 원문만 보내고
 * 응답받은 자막 맵을 그대로 적용하며, 누락분이 있으면 룰 기반으로 채운다.
 */
export async function refineSubtitlesWithContext({
  segments,
  tone = getStoredSubtitleTone(),
  videoTitle = '',
  locale = 'ko',
  model,
  config = DEFAULT_CONFIG,
  signal,
  highlightMode = 'story',
  onProgress,
  onFallback,
}: RefineSubtitlesParams): Promise<Record<string, string>> {
  if (!segments || segments.length === 0) {
    return {};
  }

  onProgress?.(0, segments.length);

  // BYOK(내 API 키)와 ZDR 정책은 서버 잡이 그대로 따른다. 여기서는 사용자 키 헤더만 넘긴다.
  const activeUserKeyConfig = isByokActive() ? getStoredUserApiKeyConfig() : null;
  const hasUserKey = Boolean(activeUserKeyConfig?.apiKey?.trim());
  const byokHeaders: Record<string, string> = {};
  if (hasUserKey && activeUserKeyConfig) {
    byokHeaders['X-User-Api-Key'] = activeUserKeyConfig.apiKey.trim();
    byokHeaders['X-User-Provider'] = activeUserKeyConfig.provider;
    if (activeUserKeyConfig.model?.trim()) {
      byokHeaders['X-User-Model'] = activeUserKeyConfig.model.trim();
    }
    if (activeUserKeyConfig.baseUrl?.trim()) {
      byokHeaders['X-User-Base-Url'] = activeUserKeyConfig.baseUrl.trim();
    }
  }

  const configuredModel = hasUserKey
    ? activeUserKeyConfig?.model?.trim() || model || 'gpt-4o-mini'
    : model || FALLBACK_VIDEO_MODELS[0]?.id || 'thinkingmachines/inkling-small:free';

  const fallbackMap = (): Record<string, string> => {
    const map: Record<string, string> = {};
    for (const seg of segments) {
      map[seg.id] = cleanSubtitleRuleBased(seg.subtitleTitle || seg.reason || '', tone, locale);
    }
    return map;
  };

  let resultMap: Record<string, string>;
  try {
    const output = await executeApiGatewayJob<{
      subtitles?: Record<string, string>;
      failedBatches?: number;
      totalBatches?: number;
    }>(
      'video.refineSubtitles',
      {
        segments: segments.map((seg, idx) => ({
          index: idx + 1,
          id: seg.id,
          originalText: (seg.subtitleTitle || seg.reason || '').trim(),
          sourceVideo: seg.sourceVideoName || '',
          timeRange: `${seg.start.toFixed(1)}s ~ ${seg.end.toFixed(1)}s (${seg.duration.toFixed(1)}s)`,
          date: seg.subtitleDate || '',
          location: seg.locationName || '',
        })),
        tone,
        locale,
        videoTitle,
        model: configuredModel,
        highlightMode,
      },
      { config, signal, headers: byokHeaders, timeoutMs: REFINE_TOTAL_BUDGET_MS }
    );

    const subtitles = output?.subtitles ?? {};
    resultMap = {};
    for (const seg of segments) {
      const refined = subtitles[seg.id];
      resultMap[seg.id] = refined
        ? refined
        : cleanSubtitleRuleBased(seg.subtitleTitle || seg.reason || '', tone, locale);
    }

    if ((output?.failedBatches ?? 0) > 0) {
      onFallback?.({
        failedBatches: output?.failedBatches ?? 0,
        totalBatches: output?.totalBatches ?? 1,
      });
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    // 잡 자체가 실패하면 전 컷을 룰 기반으로 처리하고 UI에 알린다.
    console.warn('[SubtitleRefine] 서버 자막 다듬기 실패, 룰 폴백으로 처리해요:', err);
    resultMap = fallbackMap();
    onFallback?.({ failedBatches: 1, totalBatches: 1 });
  }

  onProgress?.(segments.length, segments.length);
  return resultMap;
}
