import type { FreeModelMeta, GatewayConfig, ReasoningEffortOption, UserApiKeyConfig } from '../types/gateway.ts';
import type { ExtractedFrame, HighlightMode, HighlightSegment } from '../types/video.ts';
import {
  DEFAULT_CONFIG as API_GATEWAY_DEFAULT_CONFIG,
  executeApiGatewayJob,
} from './apiGatewayClient.ts';
import {
  canonicalModelId,
  enrichModelMetrics,
  isGuardrailModel,
  type ModelPerfMetric,
} from './modelMetrics.ts';
import { getStoredUserApiKeyConfig, isByokActive } from './userApiKeyService.ts';

export { DEFAULT_API_GATEWAY_SECRET, DEFAULT_API_GATEWAY_URL } from './apiGatewayClient.ts';

/** api-gateway 접속 기본값 (주소/시크릿은 apiGatewayClient가 결정한다). */
export const DEFAULT_CONFIG: GatewayConfig = API_GATEWAY_DEFAULT_CONFIG;

// 다중 프레임 시각 분석을 공식 지원하는 고성능 모델 목록 (비상시 폴백, 지능 지수순)
export const FALLBACK_VIDEO_MODELS: FreeModelMeta[] = [
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'NVIDIA: Nemotron 3.5 Super VL',
    providerName: 'NVIDIA',
    contextLengthFormatted: '1M tokens (초대용량)',
    description: 'NVIDIA Nemotron 3.5 Super VL is an open multimodal MoE model with 12B active parameters out of 120B total. Takes text, images, docs, GUI screenshots, and video.',
    modality: 'text+image+video->text',
    inputModalities: ['text', 'image', 'video'],
    intelligenceIndex: 13.6,
    codingIndex: null,
    agenticIndex: null,
    speedTokensPerSecond: 82,
    latencyMs: 1500,
    intelligenceTier: '플래그십 멀티모달 & 1M 윈도우',
    parametersSummary: '120B (활성 12B)',
  },
  {
    id: 'thinkingmachines/inkling-small:free',
    name: 'Thinking Machines: Inkling Small',
    providerName: 'Thinking Machines',
    contextLengthFormatted: '256K tokens',
    description: '초대형 멀티모달 고지능 추론 모델로 연속 프레임 시퀀스와 타임스탬프 분석에 탁월합니다.',
    modality: 'text+image+audio->text',
    inputModalities: ['text', 'image', 'audio'],
    intelligenceIndex: 12.9,
    codingIndex: 52.9,
    agenticIndex: null,
    speedTokensPerSecond: 208,
    latencyMs: 1600,
    intelligenceTier: '최상위 지능 멀티모달',
    parametersSummary: '276B (활성 12B)',
  },
  {
    id: 'thinkingmachines/inkling:free',
    name: 'Thinking Machines: Inkling',
    providerName: 'Thinking Machines',
    contextLengthFormatted: '256K tokens',
    description: '975B MoE 최첨단 고지능 비전 추론 모델입니다.',
    modality: 'text+image+audio->text',
    inputModalities: ['text', 'image', 'audio'],
    intelligenceIndex: 12.5,
    codingIndex: 52.1,
    agenticIndex: null,
    speedTokensPerSecond: 194,
    latencyMs: 1750,
    intelligenceTier: '초대형 975B 고지능 MoE',
    parametersSummary: '975B (활성 41B)',
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'NVIDIA: Nemotron 3 Nano Omni',
    providerName: 'NVIDIA',
    contextLengthFormatted: '256K tokens',
    description: '텍스트와 이미지를 통합 인식하는 옴니 멀티모달 추론 모델입니다.',
    modality: 'text+image->text',
    inputModalities: ['text', 'image'],
    intelligenceIndex: null,
    codingIndex: 13.8,
    agenticIndex: null,
    speedTokensPerSecond: 90,
    latencyMs: 605,
    intelligenceTier: '옴니 멀티모달 추론',
    parametersSummary: '30B (활성 3B)',
  },
  {
    id: 'dots-studio/dots-3-note-preview:free',
    name: 'Dots Studio: Dots3-Note Preview',
    providerName: 'Dots Studio',
    contextLengthFormatted: '512K tokens',
    description: '280B MoE 고지능 비전 모델로 복합 장면 시퀀스 요약에 최적화되어 있습니다.',
    modality: 'text+image->text',
    inputModalities: ['text', 'image'],
    intelligenceIndex: null,
    codingIndex: null,
    agenticIndex: null,
    speedTokensPerSecond: 30,
    latencyMs: 6500,
    intelligenceTier: '초대형 280B 비전 MoE',
    parametersSummary: '280B (활성 16B)',
  },
];

/**
 * OpenRouter 공개 프론트엔드 API에서 실시간 엔드포인트 속도(Throughput) 및 레이턴시(TTFT) 메트릭을 수신한다.
 */
export async function fetchOpenRouterLivePerf(): Promise<Map<string, ModelPerfMetric>> {
  const map = new Map<string, ModelPerfMetric>();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('https://openrouter.ai/api/frontend/v1/models/find?max_price=0', {
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const json = await res.json();
      const perfMap = json.data?.endpoint_perf || {};
      const models = Array.isArray(json.data?.models) ? json.data.models : [];
      for (const m of models) {
        const epId = m.endpoint?.id;
        const perf = epId ? perfMap[epId] : null;

        const rawDataPolicy =
          m.endpoint?.provider_info?.dataPolicy ||
          m.endpoint?.data_policy ||
          m.data_policy;

        const dataPolicy = rawDataPolicy
          ? {
              training: typeof rawDataPolicy.training === 'boolean' ? rawDataPolicy.training : undefined,
              trainingOpenRouter:
                typeof rawDataPolicy.trainingOpenRouter === 'boolean'
                  ? rawDataPolicy.trainingOpenRouter
                  : undefined,
              retainsPrompts:
                typeof rawDataPolicy.retainsPrompts === 'boolean'
                  ? rawDataPolicy.retainsPrompts
                  : undefined,
              retentionDays:
                typeof rawDataPolicy.retentionDays === 'number'
                  ? rawDataPolicy.retentionDays
                  : rawDataPolicy.prompt_retention_days ?? null,
              safetyRetention:
                typeof rawDataPolicy.safetyRetention === 'boolean'
                  ? rawDataPolicy.safetyRetention
                  : undefined,
            }
          : undefined;

        const speed =
          perf?.p50_throughput != null && Number.isFinite(perf.p50_throughput)
            ? Math.round(perf.p50_throughput)
            : null;
        const latency =
          perf?.p50_latency != null && Number.isFinite(perf.p50_latency)
            ? Math.round(perf.p50_latency)
            : null;

        if (speed != null || latency != null || dataPolicy != null) {
          const entry: ModelPerfMetric = {
            speedTokensPerSecond: speed ?? 0,
            latencyMs: latency ?? 0,
            dataPolicy,
          };
          if (m.slug) {
            map.set(canonicalModelId(m.slug), entry);
            map.set(m.slug, entry);
            map.set(`${m.slug}:free`, entry);
          }
          if (m.endpoint?.model_variant_slug) {
            map.set(canonicalModelId(m.endpoint.model_variant_slug), entry);
            map.set(m.endpoint.model_variant_slug, entry);
          }
        }
      }
    }
  } catch {
    // 실시간 메트릭 조회 실패 시 기본 벤치마크 fallback 사용
  }
  return map;
}

// api-gateway의 공개 모델 목록 프록시(GET /models)에서 이미지/비전 입력 가능한 멀티모달 모델 가져오기
export async function fetchVideoCapableModels(config: GatewayConfig = DEFAULT_CONFIG): Promise<FreeModelMeta[]> {
  const [gatewayModels, livePerf] = await Promise.all([
    (async () => {
      try {
        const url = `${config.baseUrl.replace(/\/+$/, '')}/models`;
        // HF Space 콜드 웨이크를 고려해 여유를 두되, 무한 대기는 막는다.
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30_000);
        let res: Response;
        try {
          res = await fetch(url, {
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timer);
        }

        if (!res.ok) {
          console.warn(`[GatewayClient] 모델 목록 조회 실패 (HTTP ${res.status}), 기본 폴백 목록 사용`);
        }

        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json.data) && json.data.length > 0) {
            // 비전(이미지) 모달리티를 지원하는 모델 필터링
            // 안전성 가드레일 모델은 하이라이트 분석용이 아니므로 제외한다.
            const visionModels = json.data.filter((m: FreeModelMeta) => {
              // Google Gemma 모델 제외 (오류 빈발로 제외)
              const isGoogleGemma =
                m.id.toLowerCase().includes('gemma') ||
                m.name.toLowerCase().includes('gemma');
              if (isGoogleGemma) return false;

              const hasImageInput = Array.isArray(m.inputModalities) && m.inputModalities.includes('image');
              const hasImageModality = typeof m.modality === 'string' && m.modality.includes('image');
              const isKnownVision =
                m.id.includes('super-vl') ||
                m.id.includes('nano-omni') ||
                m.id.includes('dots-3') ||
                m.id.includes('inkling');
              const isVision = hasImageInput || hasImageModality || isKnownVision;
              return isVision && !isGuardrailModel(m);
            });

            if (visionModels.length > 0) {
              return visionModels;
            }
          }
        }
      } catch (err) {
        console.warn('[GatewayClient] 비전 모델 조회 실패, 기본 폴백 목록 사용:', err);
      }
      return null;
    })(),
    fetchOpenRouterLivePerf(),
  ]);

  const targetModels = (gatewayModels && gatewayModels.length > 0) ? gatewayModels : FALLBACK_VIDEO_MODELS;
  return enrichModelMetrics(targetModels, livePerf);
}

export interface VideoAnalysisStreamCallbacks {
  /** 스트리밍 HTTP 연결이 열린 직후 호출 */
  onStreamOpen?: () => void;
  /** 모델의 사고 과정(reasoning) 토큰이 도착할 때마다 호출 */
  onReasoningDelta?: (chunk: string, fullText: string) => void;
  /** 모델의 최종 응답(JSON) 토큰이 도착할 때마다 호출 */
  onContentDelta?: (chunk: string, fullText: string) => void;
  /** 스트리밍이 실패해 일반(비스트리밍) 요청으로 폴백할 때 호출 */
  onFallback?: (reason: string) => void;
  /** 스트림/요청 활성 데이터 수신 시 호출 (백그라운드 복귀 및 와치독 검사용) */
  onActivity?: () => void;
}

export interface AnalyzeVideoParams extends VideoAnalysisStreamCallbacks {
  frames: ExtractedFrame[];
  videoDuration: number;
  videoId: string;
  videoName: string;
  model: string;
  reasoningEffort?: ReasoningEffortOption;
  config?: GatewayConfig;
  signal?: AbortSignal;
  metadataDate?: string;
  latitude?: number;
  longitude?: number;
  locationName?: string;
  locale?: string;
  userApiKeyConfig?: UserApiKeyConfig | null;
  /** 하이라이트 생성 방식 (기본: story - 기존 감성 하이라이트) */
  highlightMode?: HighlightMode;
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

// 추출된 프레임 시퀀스를 api-gateway의 video.analyzeHighlights 잡으로 전송해 극적인 구간을 추출한다.
// 프레임 추출만 로컬에서 하고, 프롬프트·AI 호출·응답 정제는 서버가 한다.
export async function analyzeVideoHighlights({
  frames,
  videoDuration,
  videoId,
  videoName,
  model,
  // 컷 타임스탬프 JSON 추출에는 장문 thinking이 불필요하므로 기본 추론 강도를 낮춘다.
  reasoningEffort = 'low',
  config = DEFAULT_CONFIG,
  signal,
  metadataDate,
  latitude,
  longitude,
  locationName,
  locale = 'en',
  userApiKeyConfig,
  onStreamOpen,
  onReasoningDelta,
  onContentDelta,
  onFallback,
  onActivity,
  highlightMode = 'story',
}: AnalyzeVideoParams): Promise<HighlightSegment[]> {
  void onReasoningDelta;
  void onFallback;
  const rawDuration =
    Number.isFinite(videoDuration) && videoDuration > 0
      ? videoDuration
      : frames.length > 0
        ? Math.max(
            1.0,
            Math.max(...frames.map((f) => (Number.isFinite(f.timestamp) ? f.timestamp : 0))) + 0.5
          )
        : 3.0;
  const roundedDuration = Math.round(rawDuration * 10) / 10;

  // 사용자 직접 입력 API 키(BYOK) 확인
  // 명시적으로 전달된 설정은 항상 사용하고, 로컬 스토리지 설정은 BYOK 모드가 활성일 때만 사용한다.
  const activeUserKeyConfig =
    userApiKeyConfig !== undefined
      ? userApiKeyConfig
      : isByokActive()
        ? getStoredUserApiKeyConfig()
        : null;
  const hasUserKey = Boolean(activeUserKeyConfig?.apiKey?.trim());

  const defaultModelId = FALLBACK_VIDEO_MODELS[0]?.id || 'thinkingmachines/inkling-small:free';
  const effectiveModel = hasUserKey
    ? activeUserKeyConfig?.model?.trim() || model || 'gpt-4o-mini'
    : model || defaultModelId;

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

  onStreamOpen?.();
  onActivity?.();
  // 화면 복귀 시 무응답 판정(App의 타이머)이 오래된 활동 시각으로 오인하지 않게 주기적으로 알린다.
  // 실제 진행률은 서버 응답이 도착할 때 마지막에 한 번 더 알린다.
  const heartbeat = setInterval(() => onActivity?.(), 5000);

  let output: AnalyzeHighlightsOutput;
  try {
    output = await executeApiGatewayJob<AnalyzeHighlightsOutput>(
      'video.analyzeHighlights',
      {
        frames: frames.map((f) => ({ timestamp: f.timestamp, dataUrl: f.dataUrl })),
        videoDuration: roundedDuration,
        videoName,
        model: effectiveModel,
        ...(reasoningEffort && reasoningEffort !== 'none'
          ? { reasoningEffort }
          : {}),
        highlightMode,
        locale,
      },
      { config, signal, headers: byokHeaders, timeoutMs: 300_000 }
    );
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('작업이 취소되었습니다.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      detail
        ? `AI 컷 분석에 실패했어요: 유효한 하이라이트 구간을 받지 못했습니다. (${detail})`
        : 'AI 컷 분석에 실패했어요: 유효한 하이라이트 구간을 받지 못했습니다.'
    );
  } finally {
    clearInterval(heartbeat);
  }

  if (!output || !Array.isArray(output.segments) || output.segments.length === 0) {
    throw new Error('AI 컷 분석에 실패했어요: 유효한 하이라이트 구간을 받지 못했습니다.');
  }

  if (output.rawText) {
    onContentDelta?.(output.rawText, output.rawText);
  }
  onActivity?.();

  const segments: HighlightSegment[] = output.segments.map((seg) => ({
    id: `${videoId}-${Number(seg.start).toFixed(1)}-${Number(seg.end).toFixed(1)}`,
    sourceVideoId: videoId,
    sourceVideoName: videoName,
    start: Number(seg.start),
    end: Number(seg.end),
    duration: Number(seg.duration),
    reason: seg.reason || 'AI가 감지한 극적 순간',
    cropOffsetYRatio: Number(seg.cropOffsetYRatio ?? 0.2),
    cropOffsetXRatio: Number(seg.cropOffsetXRatio ?? 0.5),
    subtitleDate: metadataDate || '',
    ...(seg.rotation ? { rotation: Number(seg.rotation) } : {}),
    locationName,
    latitude,
    longitude,
  }));

  Object.assign(segments, {
    suggestedTitle: output.videoTitle,
    bestThumbnailTimestamp: output.bestThumbnailTimestamp,
    bestThumbnailReason: output.bestThumbnailReason,
  });

  return segments;
}

interface AnalyzeSegmentResult {
  start: number;
  end: number;
  duration: number;
  reason: string;
  rotation?: number;
  cropOffsetYRatio?: number;
  cropOffsetXRatio?: number;
}

interface AnalyzeHighlightsOutput {
  videoTitle?: string;
  bestThumbnailTimestamp?: number;
  bestThumbnailReason?: string;
  segments: AnalyzeSegmentResult[];
  model?: string;
  rawText?: string;
}
