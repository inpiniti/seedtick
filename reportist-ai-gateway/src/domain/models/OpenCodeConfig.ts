// OpenCodeConfig.ts - 무료 모델 카탈로그를 OpenCode V2 설정 조각으로 변환
//
// OpenCode는 범용 OpenAI 호환 서버의 /v1/models를 자동 읽지 않고
// opencode.json의 providers.<id>.models 맵을 요구한다. 게이트웨이가
// 현재 무료 모델로 그 맵을 생성해 주므로 모델이 바뀔 때마다 수동으로
// 설정을 고칠 필요가 없다.
//
// 게이트웨이 라우팅 규칙과 모델 ID를 맞춰야 한다.
//   - opencode/* : 그대로 게이트웨이로 보내면 브릿지로 전달된다.
//   - 그 외       : OpenRouter 업스트림 ID를 그대로 보내야 한다.
// 따라서 OpenCode 표시 ID(models 맵 키)와 실제 전송 ID(modelID)를 분리한다.

import type { FreeModelMeta } from '../types.ts';

export interface OpenCodeModelConfig {
  name: string;
  /** OpenCode가 게이트웨이로 보내는 실제 모델 ID. 생략하면 맵 키를 그대로 사용한다. */
  modelID?: string;
  releaseDate?: string;
  limit?: { context: number };
  capabilities: { tools: boolean; input: string[]; output: string[] };
}

export interface OpenCodeProviderConfig {
  name: string;
  package: string;
  settings: { baseURL: string; apiKey: string };
  models: Record<string, OpenCodeModelConfig>;
}

export interface OpenCodeConfigFragment {
  $schema: string;
  model?: string;
  providers: {
    opencode: OpenCodeProviderConfig;
    openrouter: OpenCodeProviderConfig;
    /** Gemini 직통(gemini-*) 모델이 카탈로그에 있을 때만 포함한다. */
    gemini?: OpenCodeProviderConfig;
  };
}

const OPENCODE_PREFIX = 'opencode/';
const OPENCODE_COMPATIBLE_PACKAGE = '@opencode/ai/providers/openai-compatible';

function toModelConfig(model: FreeModelMeta, modelID?: string): OpenCodeModelConfig {
  const config: OpenCodeModelConfig = {
    name: model.name,
    capabilities: {
      tools: model.supportsTools !== false,
      input: model.inputModalities?.length ? model.inputModalities : ['text'],
      output: model.outputModalities?.length ? model.outputModalities : ['text'],
    },
  };
  if (modelID) config.modelID = modelID;
  if (/^\d{4}-\d{2}-\d{2}$/.test(model.createdDate)) config.releaseDate = model.createdDate;
  if (model.contextLength > 0) config.limit = { context: model.contextLength };
  return config;
}

function toProviderConfig(
  name: string,
  baseURL: string,
  models: Record<string, OpenCodeModelConfig>
): OpenCodeProviderConfig {
  return {
    name,
    package: OPENCODE_COMPATIBLE_PACKAGE,
    // GATEWAY_SECRET은 설정 파일에 쓰지 않고 환경 변수로 주입한다.
    settings: { baseURL, apiKey: '{env:GATEWAY_SECRET}' },
    models,
  };
}

/** 게이트웨이 publicly reachable base URL을 /v1 기준으로 정규화한다. */
export function normalizeGatewayBaseUrl(raw: string | undefined, fallback: string): string {
  const candidate = raw?.trim() || fallback;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    url = new URL(fallback);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    url = new URL(fallback);
  }
  const withoutTrailingSlash = url.href.replace(/\/+$/, '');
  return withoutTrailingSlash.endsWith('/v1') ? withoutTrailingSlash : `${withoutTrailingSlash}/v1`;
}

export function buildOpenCodeConfig(
  models: FreeModelMeta[],
  baseURL: string
): OpenCodeConfigFragment {
  // 이미지 생성/음성 모델은 채팅 셀렉터에 뜨면 안 된다.
  const chatModels = models.filter((model) => {
    if (model.isImageGenerationModel) return false;
    const outputs = model.outputModalities?.length ? model.outputModalities : ['text'];
    return outputs.includes('text');
  });

  const opencodeEntries: Record<string, OpenCodeModelConfig> = {};
  const geminiEntries: Record<string, OpenCodeModelConfig> = {};
  const openrouterEntries: Record<string, OpenCodeModelConfig> = {};
  const opencodeSelectableIds: string[] = [];

  for (const model of chatModels) {
    if (model.providerName === 'Reportist Gateway') {
      opencodeEntries[model.id] = toModelConfig(model, model.id);
      opencodeSelectableIds.push(`${OPENCODE_PREFIX}${model.id}`);
    } else if (model.id.startsWith(OPENCODE_PREFIX)) {
      const modelKey = model.id.slice(OPENCODE_PREFIX.length);
      opencodeEntries[modelKey] = toModelConfig(model, model.id);
      opencodeSelectableIds.push(`${OPENCODE_PREFIX}${modelKey}`);
    } else if (model.id.startsWith('gemini-')) {
      // Gemini 직통 모델: 게이트웨이가 gemini-* 요청을 GeminiAdapter로 라우팅한다.
      geminiEntries[model.id] = toModelConfig(model, model.id);
    } else {
      // OpenRouter 모델은 업스트림 ID가 곧 게이트웨이가 기대하는 ID다.
      openrouterEntries[model.id] = toModelConfig(model);
    }
  }

  const config: OpenCodeConfigFragment = {
    $schema: 'https://opencode.ai/config.json',
    providers: {
      opencode: toProviderConfig('OpenCode (Reportist Gateway)', baseURL, opencodeEntries),
      openrouter: toProviderConfig('OpenRouter (Reportist Gateway)', baseURL, openrouterEntries),
    },
  };

  if (Object.keys(geminiEntries).length > 0) {
    config.providers.gemini = toProviderConfig(
      'Gemini (Reportist Gateway)',
      baseURL,
      geminiEntries
    );
  }

  if (opencodeSelectableIds.length > 0) {
    config.model = opencodeSelectableIds[0];
  }

  return config;
}
