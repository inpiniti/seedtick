import type { GatewayModel } from './types';

/**
 * 잡 폼의 모델 의존 규칙.
 * 선택한 모델 메타(모달리티/노력도/도구 지원)에 따라 보이는 필드와
 * 모델 교체 시 정리할 config 값을 여기서 결정한다 (순수 함수로 테스트한다).
 */

export const EFFORT_LABELS: Record<string, string> = {
  none: '끄기',
  minimal: '최소',
  low: '낮음',
  medium: '중간',
  high: '높음',
  xhigh: '아주 높음',
  extra: '엑스트라',
  max: '최대',
  '': '끄기',
  낮음: '낮음',
  중간: '중간',
  높음: '높음',
  엑스트라: '엑스트라',
  최대: '최대',
};

const KOREAN_EFFORT_ALIASES: Record<string, string> = {
  낮음: 'low',
  중간: 'medium',
  높음: 'high',
  엑스트라: 'extra',
  최대: 'max',
  최소: 'minimal',
  끄기: 'none',
};

/** effort 값을 게이트웨이가 쓰는 영어 키로 정규화한다. */
export function normalizeEffort(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return undefined;
  return KOREAN_EFFORT_ALIASES[trimmed] ?? trimmed;
}

export function effortLabel(effort: string): string {
  return EFFORT_LABELS[effort] ?? effort;
}

export function modelInputModalities(model: GatewayModel | undefined): string[] {
  if (!model) return ['text'];
  if (model.inputModalities?.length) return model.inputModalities;
  const left = model.modality?.split('->')[0] ?? '';
  const parsed = left
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : ['text'];
}

export function modelOutputModalities(model: GatewayModel | undefined): string[] {
  if (!model) return ['text'];
  if (model.outputModalities?.length) return model.outputModalities;
  const right = model.modality?.split('->')[1] ?? '';
  const parsed = right
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : ['text'];
}

export function modelSupportsTools(model: GatewayModel | undefined): boolean {
  if (!model) return true;
  if (typeof model.supportsTools === 'boolean') return model.supportsTools;
  if (model.supportedParameters) return model.supportedParameters.includes('tools');
  return true;
}

export function modelSupportsReasoning(model: GatewayModel | undefined): boolean {
  if (!model) return true;
  if (model.supportsReasoning === false) return false;
  if (model.supportedEfforts?.length) return true;
  if (model.supportsReasoning === true) return true;
  if (model.supportedParameters) {
    return (
      model.supportedParameters.includes('reasoning') ||
      model.supportedParameters.includes('reasoning_effort')
    );
  }
  return true;
}

/** 모델이 실제로 고를 수 있는 노력도 목록. 메타가 없으면 기본 단계만 보여준다. */
export function modelEfforts(model: GatewayModel | undefined): string[] {
  if (model?.supportedEfforts?.length) {
    const efforts = [...new Set(model.supportedEfforts.map((e) => normalizeEffort(e) ?? e))];
    return model.reasoningMandatory ? efforts.filter((e) => e !== 'none') : efforts;
  }
  const defaults = model?.reasoningMandatory
    ? ['low', 'medium', 'high']
    : ['none', 'low', 'medium', 'high'];
  return defaults;
}

export type ModelJobCategory = 'text' | 'image' | 'speech' | 'transcription' | 'all';

export function jobCategory(jobId: string | undefined): ModelJobCategory {
  switch (jobId) {
    case 'llm.imageGenerations':
    case 'llm.imagesLegacy':
      return 'image';
    case 'llm.speech':
    case 'llm.speechModels':
      return 'speech';
    case 'llm.transcriptions':
      return 'transcription';
    case 'llm.chatCompletions':
    case 'llm.messages':
      return 'text';
    default:
      return 'all';
  }
}

function matchesCategory(model: GatewayModel, category: ModelJobCategory): boolean {
  const outputs = modelOutputModalities(model);
  switch (category) {
    case 'all':
      return true;
    case 'image':
      return model.isImageGenerationModel === true || outputs.includes('image');
    case 'speech':
      return model.isSpeechGenerationModel === true || outputs.includes('speech');
    case 'transcription':
      return model.isTranscriptionModel === true || outputs.includes('transcription');
    case 'text':
      return (
        outputs.includes('text') &&
        model.isImageGenerationModel !== true &&
        !outputs.includes('speech') &&
        !outputs.includes('transcription')
      );
  }
}

export type LlmProviderId = 'reportist' | 'orcarouter';

/** 잡 config의 provider 입력을 정규화한다 (미지정/미인식은 기본 제공사). */
export function configProvider(config: Record<string, unknown> | undefined): LlmProviderId {
  return config?.provider === 'orcarouter' ? 'orcarouter' : 'reportist';
}

/** 모델 ID로 모델을 찾는다. 같은 ID가 여러 제공사에 있으면 선택한 제공사 것을 우선한다. */
export function findModel(
  models: GatewayModel[],
  modelId: string | undefined,
  provider?: LlmProviderId
): GatewayModel | undefined {
  if (!modelId) return undefined;
  if (provider) {
    const matched = models.find((model) => model.id === modelId && model.provider === provider);
    if (matched) return matched;
  }
  return models.find((model) => model.id === modelId);
}

/** 잡이 요구하는 출력 유형에 맞는 모델만 남긴다. 결과가 비면 전체 목록으로 폴백한다.
 *  provider를 주면 해당 제공사 모델만 남긴다 (태그 없는 모델은 통과시킨다). */
export function modelsForJob(
  jobId: string | undefined,
  models: GatewayModel[],
  provider?: LlmProviderId
): GatewayModel[] {
  const category = jobCategory(jobId);
  const byCategory =
    category === 'all'
      ? models
      : (() => {
          const filtered = models.filter((model) => matchesCategory(model, category));
          return filtered.length > 0 ? filtered : models;
        })();
  if (!provider || !byCategory.some((model) => model.provider)) return byCategory;
  return byCategory.filter((model) => !model.provider || model.provider === provider);
}

export type ModelInputTypeFilter = 'all' | 'text' | 'image' | 'audio' | 'video';

export interface ModelInputTypeOption {
  value: ModelInputTypeFilter;
  label: string;
  count: number;
}

const INPUT_TYPE_LABELS: Record<string, string> = {
  text: '텍스트 전용',
  image: '이미지 입력',
  audio: '오디오 입력',
  video: '영상 입력',
};

/** 모델 유형 필터 선택지 (모델 유형을 먼저 고른 뒤 모델을 고르게 한다). */
export function modelInputTypeOptions(models: GatewayModel[]): ModelInputTypeOption[] {
  const textOnly = models.filter((model) => {
    const inputs = modelInputModalities(model);
    return inputs.length === 1 && inputs[0] === 'text';
  }).length;
  const options: ModelInputTypeOption[] = [
    { value: 'all', label: '전체 유형', count: models.length },
    { value: 'text', label: INPUT_TYPE_LABELS.text, count: textOnly },
  ];
  for (const type of ['image', 'audio', 'video'] as const) {
    const count = models.filter((model) => modelInputModalities(model).includes(type)).length;
    if (count > 0) options.push({ value: type, label: INPUT_TYPE_LABELS[type], count });
  }
  return options;
}

export function matchesInputType(
  model: GatewayModel,
  filter: ModelInputTypeFilter
): boolean {
  if (filter === 'all') return true;
  const inputs = modelInputModalities(model);
  if (filter === 'text') return inputs.length === 1 && inputs[0] === 'text';
  return inputs.includes(filter);
}

export function modalityLabel(modality: string): string {
  switch (modality) {
    case 'text':
      return '텍스트';
    case 'image':
      return '이미지';
    case 'audio':
      return '오디오';
    case 'video':
      return '영상';
    case 'speech':
      return '음성';
    case 'transcription':
      return '전사';
    default:
      return modality;
  }
}

const IMAGE_FIELDS = ['imageUrl', 'imageBase64', 'imageMimeType', 'images'] as const;

/**
 * 모델을 바꿀 때 함께 정리해야 할 config 패치.
 * 반환값의 키가 undefined면 그 필드를 지우고, 값이 있으면 그 값으로 바꾼다.
 */
export function patchForModelChange(
  config: Record<string, unknown>,
  model: GatewayModel | undefined
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (!model) return patch;

  if (!modelSupportsTools(model)) {
    if ('tools' in config) patch.tools = undefined;
    if ('toolChoice' in config) patch.toolChoice = undefined;
  }

  // 노력도 목록을 실제로 아는 모델일 때만 현재 값을 새 목록에 맞춘다.
  if (model.supportedEfforts?.length) {
    const efforts = modelEfforts(model);
    const currentEffort = normalizeEffort(config.reasoningEffort);
    if (currentEffort && !efforts.includes(currentEffort)) {
      const fallback = normalizeEffort(model.defaultEffort);
      patch.reasoningEffort =
        fallback && efforts.includes(fallback) ? fallback : (efforts[0] ?? undefined);
    }
  }

  const inputs = modelInputModalities(model);
  const knownInputs =
    model.inputModalities?.length || model.modality?.includes('->') || inputs.length > 0;
  if (knownInputs && !inputs.includes('image')) {
    for (const field of IMAGE_FIELDS) {
      if (field in config) patch[field] = undefined;
    }
  }

  return patch;
}

/**
 * 실행 입력에서 선택 모델이 지원하지 않는 필드를 제거한 새 객체를 만든다.
 * 폼에서 비활성화된 필드가 워크플로 입력/연결로 새어 들어가지 않게 실행 시에도 적용한다.
 */
export function stripUnsupportedFields(
  input: Record<string, unknown>,
  model: GatewayModel | undefined
): Record<string, unknown> {
  if (!model) return input;
  const patch = patchForModelChange(input, model);
  if (Object.keys(patch).length === 0) return input;
  const next = { ...input };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}
