/**
 * Reportist AI Gateway `GET /v1/models` 응답 정규화.
 *
 * 업스트림 모델 메타는 제공사마다 필드 유무가 달라서, 폼 UI가 실제로 쓰는
 * 필드(id/name/모달리티/추론 노력도/도구·구조화 출력 지원)만 추려 낸다.
 * 알 수 없는 필드는 버리고, 모달리티는 `modality` 문자열("text+image->text")에서 유도한다.
 */

export interface GatewayModel {
  id: string;
  name: string;
  /** 업스트림 제공사 식별자 (reportist|orcarouter). 서버가 응답에 스탬프한다. */
  provider?: string;
  providerName?: string;
  modality?: string;
  inputModalities: string[];
  outputModalities: string[];
  isImageGenerationModel?: boolean;
  isSpeechGenerationModel?: boolean;
  isTranscriptionModel?: boolean;
  supportedEfforts?: string[];
  defaultEffort?: string;
  reasoningMandatory?: boolean;
  supportsReasoning?: boolean;
  supportsTools?: boolean;
  supportsStructuredOutput?: boolean;
  reasoningToggle?: boolean;
  supportedParameters?: string[];
  contextLength?: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function bool(record: Record<string, unknown>, key: string): boolean | undefined {
  const value = record[key];
  return typeof value === 'boolean' ? value : undefined;
}

function strArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value.filter((item): item is string => typeof item === 'string' && item !== '');
  return items.length > 0 ? items : undefined;
}

function parseModalitySide(side: string | undefined): string[] {
  if (!side) return [];
  return side
    .split('+')
    .map((part) => part.trim())
    .filter((part) => part !== '');
}

function modalitiesFromModalityString(modality: string | undefined): {
  inputs: string[];
  outputs: string[];
} {
  const [left = '', right = ''] = (modality ?? '').split('->');
  return { inputs: parseModalitySide(left), outputs: parseModalitySide(right) };
}

export function normalizeGatewayModel(
  raw: unknown,
  provider?: string
): GatewayModel | undefined {
  if (!isRecord(raw)) return undefined;
  const id = str(raw, 'id');
  if (!id) return undefined;

  // OrcaRouter/OpenRouter 원본은 모달리티·지원 파라미터가 중첩/snake_case로 온다.
  const architecture = isRecord(raw.architecture) ? raw.architecture : undefined;
  const modality = str(raw, 'modality') ?? (architecture ? str(architecture, 'modality') : undefined);
  const fromModality = modalitiesFromModalityString(modality);
  const inputModalities =
    strArray(raw.inputModalities) ??
    (architecture
      ? (strArray(architecture.input_modalities) ?? strArray(architecture.inputModalities))
      : undefined) ??
    (fromModality.inputs.length > 0 ? fromModality.inputs : ['text']);
  const outputModalities =
    strArray(raw.outputModalities) ??
    (architecture
      ? (strArray(architecture.output_modalities) ?? strArray(architecture.outputModalities))
      : undefined) ??
    (fromModality.outputs.length > 0 ? fromModality.outputs : ['text']);

  const supportedParameters =
    strArray(raw.supportedParameters) ?? strArray(raw.supported_parameters);
  const supportedEfforts = strArray(raw.supportedEfforts);
  // 빈 배열도 "지원 파라미터 없음"이라는 정보이므로 도구는 지원하지 않는 것으로 본다.
  const hasSupportedParameters =
    Array.isArray(raw.supportedParameters) || Array.isArray(raw.supported_parameters);
  const supportsTools =
    bool(raw, 'supportsTools') ??
    (hasSupportedParameters ? supportedParameters?.includes('tools') === true : undefined);
  const supportsReasoning =
    bool(raw, 'supportsReasoning') ??
    (supportedEfforts
      ? supportedEfforts.length > 0
      : supportedParameters
        ? supportedParameters.includes('reasoning') ||
          supportedParameters.includes('reasoning_effort')
        : undefined);

  const contextLength =
    typeof raw.contextLength === 'number'
      ? raw.contextLength
      : typeof raw.context_length === 'number'
        ? raw.context_length
        : undefined;

  return {
    id,
    name: str(raw, 'name') ?? id,
    ...(provider ? { provider } : {}),
    ...(str(raw, 'providerName')
      ? { providerName: str(raw, 'providerName') }
      : provider === 'orcarouter'
        ? { providerName: 'OrcaRouter' }
        : {}),
    ...(modality ? { modality } : {}),
    inputModalities,
    outputModalities,
    ...(bool(raw, 'isImageGenerationModel') !== undefined
      ? { isImageGenerationModel: bool(raw, 'isImageGenerationModel') }
      : outputModalities.length === 1 && outputModalities[0] === 'image'
        ? { isImageGenerationModel: true }
        : {}),
    ...(bool(raw, 'isSpeechGenerationModel') !== undefined
      ? { isSpeechGenerationModel: bool(raw, 'isSpeechGenerationModel') }
      : outputModalities.includes('speech')
        ? { isSpeechGenerationModel: true }
        : {}),
    ...(bool(raw, 'isTranscriptionModel') !== undefined
      ? { isTranscriptionModel: bool(raw, 'isTranscriptionModel') }
      : outputModalities.includes('transcription')
        ? { isTranscriptionModel: true }
        : {}),
    ...(supportedEfforts ? { supportedEfforts } : {}),
    ...(str(raw, 'defaultEffort') ? { defaultEffort: str(raw, 'defaultEffort') } : {}),
    ...(bool(raw, 'reasoningMandatory') !== undefined
      ? { reasoningMandatory: bool(raw, 'reasoningMandatory') }
      : {}),
    ...(supportsReasoning !== undefined ? { supportsReasoning } : {}),
    ...(supportsTools !== undefined ? { supportsTools } : {}),
    ...(bool(raw, 'supportsStructuredOutput') !== undefined
      ? { supportsStructuredOutput: bool(raw, 'supportsStructuredOutput') }
      : supportedParameters
        ? { supportsStructuredOutput: supportedParameters.includes('structured_outputs') }
        : {}),
    ...(bool(raw, 'reasoningToggle') !== undefined
      ? { reasoningToggle: bool(raw, 'reasoningToggle') }
      : {}),
    ...(supportedParameters ? { supportedParameters } : {}),
    ...(contextLength !== undefined ? { contextLength } : {}),
  };
}

/** `{ data: [...] }` 또는 배열 형태의 업스트림 응답에서 정규화된 모델 목록을 만든다. */
export function normalizeGatewayModels(raw: unknown, provider?: string): GatewayModel[] {
  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.data) ? raw.data : [];
  const models: GatewayModel[] = [];
  for (const item of list) {
    const model = normalizeGatewayModel(item, provider);
    if (model) models.push(model);
  }
  return models;
}
