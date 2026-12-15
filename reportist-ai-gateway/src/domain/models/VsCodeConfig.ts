// VsCodeConfig.ts - VS Code Copilot의 chatLanguageModels.json용 프로바이더 설정 생성
//
// VS Code는 OpenCode와 달리 `models[].id`를 그대로 chat completions 본문의
// `model`로 보낸다. 따라서 OpenRouter 모델에는 `openrouter/` 접두를 붙이면 안 되고
// 업스트림 원본 ID를 사용해야 한다. 표시용 `openrouter/...`는 `name`에 넣는다.
//
// 무료 모델이 도구/비전을 실제로 지원하지 않는 경우가 있어 Copilot의 초기
// "Optimizing tool selection" 단계에서 실패하기 쉽다. 생성되는 설정은 실제
// capability에 맞춘 toolCalling/vision과 보수적인 토큰 한도를 사용한다.

import type { FreeModelMeta } from '../types.ts';

export interface VsCodeModelConfig {
  id: string;
  name: string;
  url: string;
  toolCalling: boolean;
  vision: boolean;
  maxInputTokens: number;
  maxOutputTokens: number;
}

export interface VsCodeProviderGroup {
  name: string;
  vendor: string;
  apiKey: string;
  apiType: string;
  models: VsCodeModelConfig[];
}

const FALLBACK_MAX_INPUT_TOKENS = 128_000;
const MAX_OUTPUT_TOKENS = 16_000;

function toModelConfig(model: FreeModelMeta, baseURL: string): VsCodeModelConfig {
  const inputs = model.inputModalities?.length ? model.inputModalities : ['text'];
  const displayId = model.id.startsWith('opencode/')
    ? model.id
    : model.id.startsWith('gemini-')
      ? `gemini/${model.id}`
      : `openrouter/${model.id}`;

  return {
    id: model.id,
    name: displayId,
    url: `${baseURL}/chat/completions`,
    toolCalling: model.supportsTools === true,
    vision: inputs.includes('image'),
    // Copilot이 너무 큰 컨텍스트를 한 번에 보내면 요청이 잘릴 수 있어 상한을 둔다.
    maxInputTokens:
      model.contextLength > 0
        ? Math.min(model.contextLength, FALLBACK_MAX_INPUT_TOKENS)
        : FALLBACK_MAX_INPUT_TOKENS,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  };
}

export function buildVsCodeConfig(
  models: FreeModelMeta[],
  baseURL: string,
  apiKeyInput?: string
): VsCodeProviderGroup[] {
  const chatModels = models.filter((model) => {
    if (model.isImageGenerationModel) return false;
    const outputs = model.outputModalities?.length ? model.outputModalities : ['text'];
    return outputs.includes('text');
  });

  const apiKey = apiKeyInput ? `\${input:${apiKeyInput}}` : 'REPLACE_WITH_GATEWAY_SECRET';

  return [
    {
      name: 'Reportist Gateway',
      vendor: 'customendpoint',
      apiKey,
      apiType: 'chat-completions',
      models: chatModels.map((model) => toModelConfig(model, baseURL)),
    },
  ];
}
