// src/services/subtitleRefineService.ts - 전체 맥락 기반 자막 브이로그화 및 톤앤매너 정제 서비스
import type { GatewayConfig } from '../types/gateway.ts';
import type { HighlightMode, HighlightSegment, SubtitleTone } from '../types/video.ts';
import { DEFAULT_CONFIG, FALLBACK_VIDEO_MODELS } from './gatewayClient.ts';
import { getStoredUserApiKeyConfig, isByokActive } from './userApiKeyService.ts';

export const SUBTITLE_TONE_STORAGE_KEY = 'reportist_video_subtitle_tone';
export const DEFAULT_SUBTITLE_TONE: SubtitleTone = 'vlog';

// 자막 다듬기 시간 상한: 요청당 120초, 전체 300초(컷이 많으면 청크별로 나눠 호출한다)
// 추론형 무료 모델은 비스트리밍 18초 게이트웨이 deadline을 쉽게 초과하므로 스트리밍으로 호출한다.
const REFINE_REQUEST_TIMEOUT_MS = 120_000;
const REFINE_TOTAL_BUDGET_MS = 300_000;
// 한 번의 요청에 보내는 컷 수. 100개가 넘는 프로젝트에서 거대한 JSON이 잘려
// 파싱에 실패하고 영어 원문이 그대로 남던 문제를 막는다.
const REFINE_CHUNK_SIZE = 20;
// 1초 컷 편집은 100~400컷이 나와 5~20개 청크가 생긴다. 청크를 동시에 처리해
// 직렬 호출 누적 지연(99%에서 멈추는 현상)을 없앤다.
const REFINE_CHUNK_CONCURRENCY = 4;

const TARGET_LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  ko: 'Korean (한국어)',
  ja: 'Japanese (日本語)',
  zh: 'Chinese (中文)',
  es: 'Spanish (Español)',
  fr: 'French (Français)',
  de: 'German (Deutsch)',
};

function getTargetLanguageName(locale: string): string {
  const base = locale.toLowerCase().split('-')[0];
  return TARGET_LANGUAGE_NAMES[base] || locale;
}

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

type SegmentContext = {
  index: number;
  id: string;
  originalText: string;
  sourceVideo: string;
  timeRange: string;
  date: string;
  location: string;
};

function getToneInstructions(selectedTone: SubtitleTone, loc: string): string {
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

function buildPrompts(params: {
  chunk: SegmentContext[];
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

  // ref는 이 청크 안에서만 유효한 짧은 번호(1부터). 긴 id를 잘못 베껴 엉뚱한 컷에 자막이 붙는 사고를 막기 위해
  // 모델이 ref를 함께 돌려주게 하고, 코드는 ref·index·id가 모두 같은 컷을 가리킬 때만 채택한다.
  const chunkWithRef = chunk.map((c, i) => ({ ref: i + 1, ...c }));

  const userPrompt = `Overall Video Title: "${videoTitle || 'Vlog Highlight'}"
Target Language: ${targetLangName}

[CRITICAL LANGUAGE RULE]
- Every subtitle you output MUST be written in ${targetLangName}.
- IGNORE the language of "originalText". Even when the original text is English or any other language, you MUST translate it into ${targetLangName} first, then rewrite it. NEVER copy the original text verbatim.
- If an original text is already in ${targetLangName}, just polish it naturally. Do not switch back to the source language.

${getToneInstructions(tone, locale)}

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

/**
 * 스트리밍(SSE) 응답에서 content만 누적해 반환한다.
 * 비스트리밍 JSON으로 돌아오는 제공사(message.content)를 대비한 폴백도 포함한다.
 */
async function consumeRefineStream(response: Response): Promise<string> {
  if (!response.body) {
    const data = await response.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content;
    return typeof content === 'string' ? content : '';
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';

  const appendDelta = (delta: any) => {
    if (typeof delta?.content === 'string') content += delta.content;
    else if (Array.isArray(delta?.content)) {
      for (const part of delta.content) {
        if (typeof part?.text === 'string') content += part.text;
      }
    }
  };

  const handleLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    let chunk: any;
    try {
      chunk = JSON.parse(payload);
    } catch {
      return;
    }
    if (chunk?.error) {
      throw new Error(`Subtitle refine stream error: ${chunk.error?.message || JSON.stringify(chunk.error)}`);
    }
    const choice = chunk?.choices?.[0];
    if (choice?.delta) appendDelta(choice.delta);
    else if (choice?.message) appendDelta(choice.message);
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) handleLine(line);
    }
    if (buffer.trim()) handleLine(buffer);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
  }
  return content;
}

/**
 * 전체 하이라이트 세그먼트의 시간 흐름과 맥락을 파악하여 브이로그 톤으로 일괄 정제
 *
 * 컷이 많을 때(예: 135개) 한 번에 보내면 타임아웃/출력 토큰 한도로 JSON이 잘려
 * 영어 원문이 그대로 남던 문제가 있었다. 20개 단위 청크로 나눠 요청하고,
 * 실패한 청크는 룰 기반으로 처리하되 onFallback으로 알려 UI가 정직하게 안내하도록 한다.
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

  const isQuickCut = highlightMode === 'quick-cut';
  const targetLangName = getTargetLanguageName(locale);

  // P0: 자막 다듬기도 본 분석과 동일하게 BYOK(내 API 키)와 ZDR 정책을 따라야 한다.
  // 이전에는 공용 게이트웨이 시크릿으로만 호출해 사용자가 키를 설정해도 우회되었다.
  const activeUserKeyConfig = isByokActive() ? getStoredUserApiKeyConfig() : null;
  const hasUserKey = Boolean(activeUserKeyConfig?.apiKey?.trim());
  const customHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    Authorization: `Bearer ${config.gatewaySecret}`,
  };
  if (hasUserKey && activeUserKeyConfig) {
    customHeaders['X-User-Api-Key'] = activeUserKeyConfig.apiKey.trim();
    customHeaders['X-User-Provider'] = activeUserKeyConfig.provider;
    if (activeUserKeyConfig.model?.trim()) {
      customHeaders['X-User-Model'] = activeUserKeyConfig.model.trim();
    }
    if (activeUserKeyConfig.baseUrl?.trim()) {
      customHeaders['X-User-Base-Url'] = activeUserKeyConfig.baseUrl.trim();
    }
  }

  const configuredModel = hasUserKey
    ? (activeUserKeyConfig?.model?.trim() || model || 'gpt-4o-mini')
    : (model || FALLBACK_VIDEO_MODELS[0]?.id || 'thinkingmachines/inkling-small:free');

  // 사용자가 선택한 모델 하나로만 다듬는다. 이전에는 실패 시 다른 모델을 순회했는데,
  // 선택한 모델과 다른 모델이 조용히 쓰이고 후보마다 타임아웃을 쌓는 문제가 있었다.
  const targetModel = configuredModel;
  const url = `${config.baseUrl.replace(/\/+$/, '')}/v1/chat/completions`;
  const deadline = Date.now() + REFINE_TOTAL_BUDGET_MS;

  // 1. 세그먼트 메타데이터 요약 목록 작성
  const segmentsContext: SegmentContext[] = segments.map((seg, idx) => ({
    index: idx + 1,
    id: seg.id,
    originalText: (seg.subtitleTitle || seg.reason || '').trim(),
    sourceVideo: seg.sourceVideoName || '',
    timeRange: `${seg.start.toFixed(1)}s ~ ${seg.end.toFixed(1)}s (${seg.duration.toFixed(1)}s)`,
    date: seg.subtitleDate || '',
    location: seg.locationName || '',
  }));

  const chunks: SegmentContext[][] = [];
  for (let i = 0; i < segmentsContext.length; i += REFINE_CHUNK_SIZE) {
    chunks.push(segmentsContext.slice(i, i + REFINE_CHUNK_SIZE));
  }

  const resultMap: Record<string, string> = {};
  let failedBatches = 0;
  let completed = 0;
  onProgress?.(0, segments.length);

  const refineChunk = async (chunk: SegmentContext[]) => {
    if (signal?.aborted) return;

    const { systemPrompt, userPrompt } = buildPrompts({
      chunk,
      totalCount: segments.length,
      videoTitle,
      targetLangName,
      tone,
      locale,
      isQuickCut,
    });

    let chunkResult: Record<string, string> | null = null;

    // 지정 모델 하나로만 시도한다. 스트리밍으로 호출해 게이트웨이 비스트리밍
    // deadline(18초)에 걸리지 않고, 추론형 모델의 긴 생성도 받을 수 있게 한다.
    const remainingMs = deadline - Date.now();
    if (!signal?.aborted && remainingMs > 0) {
      const requestController = new AbortController();
      const onParentAbort = () => requestController.abort(signal?.reason);
      signal?.addEventListener('abort', onParentAbort, { once: true });
      const timer = setTimeout(
        () => requestController.abort(new DOMException('Subtitle refine timed out', 'TimeoutError')),
        Math.min(REFINE_REQUEST_TIMEOUT_MS, remainingMs)
      );

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: customHeaders,
          body: JSON.stringify({
            model: targetModel,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
            temperature: 0.4, // 자연스러운 표현력을 위해 적당한 창의성 부여
            max_tokens: 4096,
            // 추론형 무료 모델의 긴 thinking이 타임아웃을 부르지 않도록 low로 제한한다.
            // BYOK는 제공사별 파라미터 해석이 달라 생략한다.
            ...(hasUserKey ? {} : { reasoning_effort: 'low' }),
            // P0: 본 분석과 동일하게 데이터 미보관(ZDR) 플래그를 명시한다.
            data_collection: 'deny',
            zdr: true,
            stream: true,
          }),
          signal: requestController.signal,
        });

        if (!response.ok) throw new Error(`Subtitle refine HTTP ${response.status}`);

        const rawText = await consumeRefineStream(response);
        if (!rawText || !rawText.trim()) throw new Error('Subtitle refine empty stream content');

        // JSON 파싱 시도 (코드블록 제거 지원)
        const cleanJsonStr = rawText
          .replace(/```json/gi, '')
          .replace(/```/g, '')
          .trim();

        const parsed = JSON.parse(cleanJsonStr);
        const list = parsed?.refinedSubtitles || parsed?.subtitles;

        if (Array.isArray(list) && list.length > 0) {
          // 응답 항목이 실제로 이 청크의 컷을 가리키는지 코드가 결정적으로 대조한다.
          // 긴 id를 잘못 베끼거나 ref/index/id가 서로 다른 컷을 가리키는 항목은 버리고
          // 해당 컷은 아래에서 룰 기반 폴백(자기 원문)으로 채운다. 엉뚱한 컷의 자막이
          // 다른 컷에 붙는 미스매칭을 막는 게 목적이다.
          const byRef = new Map<number, SegmentContext>(chunk.map((c, i) => [i + 1, c]));
          const byIndex = new Map<number, SegmentContext>(chunk.map((c) => [c.index, c]));
          const byId = new Map<string, SegmentContext>(chunk.map((c) => [c.id, c]));
          const asInt = (v: unknown): number | null => {
            if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
            if (typeof v === 'string' && /^\d+$/.test(v.trim())) return parseInt(v.trim(), 10);
            return null;
          };
          const resolveSlot = (item: Record<string, unknown>): SegmentContext | null => {
            const slots = new Set<SegmentContext>();
            let sawIdentifier = false;
            const refVal = asInt(item.ref);
            if (item.ref !== undefined && item.ref !== null && item.ref !== '') {
              sawIdentifier = true;
              const slot = refVal !== null ? byRef.get(refVal) : undefined;
              if (!slot) return null;
              slots.add(slot);
            }
            const idxVal = asInt(item.index);
            if (item.index !== undefined && item.index !== null && item.index !== '') {
              sawIdentifier = true;
              const slot = idxVal !== null ? byIndex.get(idxVal) : undefined;
              if (!slot) return null;
              slots.add(slot);
            }
            const rawId = item.id ?? item.segmentId;
            if (rawId !== undefined && rawId !== null && rawId !== '') {
              sawIdentifier = true;
              if (typeof rawId === 'number') {
                // id 자리에 전체 인덱스를 돌려준 모델 대응 (청크 멤버일 때만 채택)
                const slot = byIndex.get(Math.trunc(rawId));
                if (!slot) return null;
                slots.add(slot);
              } else {
                const slot = byId.get(String(rawId).trim());
                if (!slot) return null;
                slots.add(slot);
              }
            }
            return sawIdentifier && slots.size === 1 ? [...slots][0] : null;
          };

          const map: Record<string, string> = {};
          for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const subText = (item as Record<string, unknown>).subtitle ?? (item as Record<string, unknown>).text;
            if (typeof subText !== 'string' || !subText.trim()) continue;
            const slot = resolveSlot(item as Record<string, unknown>);
            if (!slot || map[slot.id]) continue;
            // 한 번 더 룰 기반 안전망 통과
            map[slot.id] = cleanSubtitleRuleBased(subText.trim(), tone, locale);
          }
          if (Object.keys(map).length > 0) {
            chunkResult = map;
          }
        }
      } catch {
        // 지정 모델 단일 시도 실패 — 아래 룰 기반 폴백으로 떨어지고 onFallback으로 알린다.
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onParentAbort);
      }
    }

    if (chunkResult) {
      Object.assign(resultMap, chunkResult);
    } else {
      failedBatches += 1;
      // 이 청크는 룰 기반 폴백. 원문이 영어면 영어가 남을 수 있어 UI에 알린다.
      for (const item of chunk) {
        const original = segments.find((s) => s.id === item.id);
        resultMap[item.id] = cleanSubtitleRuleBased(
          original?.subtitleTitle || original?.reason || '',
          tone,
          locale
        );
      }
    }

    completed += chunk.length;
    onProgress?.(completed, segments.length);
  };

  // 청크 단위 워커 풀: 한 청크가 끝나면 대기 중인 다음 청크를 즉시 집어간다.
  let nextChunkIndex = 0;
  const runRefineWorker = async () => {
    while (!signal?.aborted) {
      const index = nextChunkIndex++;
      if (index >= chunks.length) return;
      await refineChunk(chunks[index]);
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(REFINE_CHUNK_CONCURRENCY, Math.max(1, chunks.length)) },
      () => runRefineWorker()
    )
  );

  if (failedBatches > 0) {
    onFallback?.({ failedBatches, totalBatches: chunks.length });
  }

  // 전체 세그먼트 중 누락된 것이 있으면 룰 기반 폴백으로 채움
  for (const seg of segments) {
    if (!resultMap[seg.id]) {
      resultMap[seg.id] = cleanSubtitleRuleBased(seg.subtitleTitle || seg.reason || '', tone, locale);
    }
  }

  return resultMap;
}
