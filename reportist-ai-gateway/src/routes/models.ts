// models.ts - GET /v1/models

import { Elysia } from 'elysia';
import { modelService } from '../domain/models/ModelService.ts';
import { buildOpenCodeConfig, normalizeGatewayBaseUrl } from '../domain/models/OpenCodeConfig.ts';
import { buildVsCodeConfig } from '../domain/models/VsCodeConfig.ts';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import type { FreeModelMeta, LLMProvider } from '../domain/types.ts';

const PROVIDERS: LLMProvider[] = [
  'openrouter',
  'cline',
  'kilo',
  'opencode',
  'gemini',
  'orcarouter',
  'vaaya',
  'sandbase',
  'tokenharbor',
  'moonmath',
  'naga',
  'xkiro',
  'huggingface',
];

type KeyMatrixCell = {
  status: 'y' | 'n';
  reason?: 'cooldown' | 'daily_exhausted' | 'in_use' | 'unknown_error';
  blockedUntil?: string | null;
};
type KeyMatrixRow = {
  keyLabel: string;
  provider: LLMProvider;
  keyIndex: number;
  keyHash: string;
  active: number;
  availableCount: number;
  blockedCount: number;
  modelStates: Record<string, KeyMatrixCell>;
};

function isTrue(raw: unknown): boolean {
  return raw === '1' || raw === 'true';
}

function toModelLimit(raw: unknown): number {
  const parsed = Number.parseInt(String(raw ?? '12'), 10);
  if (Number.isNaN(parsed)) return 12;
  return Math.min(20, Math.max(1, parsed));
}

function toProvider(raw: unknown): LLMProvider | 'all' {
  const value = typeof raw === 'string' ? raw.toLowerCase() : 'all';
  return value === 'openrouter' ||
    value === 'cline' ||
    value === 'kilo' ||
    value === 'opencode' ||
    value === 'orcarouter' ||
    value === 'vaaya' ||
    value === 'sandbase' ||
    value === 'tokenharbor' ||
    value === 'moonmath' ||
    value === 'naga' ||
    value === 'xkiro' ||
    value === 'huggingface' ||
    value === 'gemini'
    ? value
    : 'all';
}

function includeAllOutputs(raw: unknown): boolean {
  return typeof raw === 'string' && raw.toLowerCase() === 'all';
}

function isSupportedModel(provider: LLMProvider, modelId: string): boolean {
  if (provider === 'opencode') return modelId.startsWith('opencode/');
  if (provider === 'gemini') return modelId.startsWith('gemini-');
  // Vaaya 무료 전용 모델은 id 표기가 OpenRouter와 겹치므로 출처 집합으로 구분한다.
  if (modelService.isVaayaFreeModel(modelId)) return provider === 'vaaya';
  if (provider === 'vaaya') return false;
  // SandBase 언어 모델도 id 표기가 OpenRouter와 겹치므로 출처 집합으로 구분한다.
  if (modelService.isSandbaseModel(modelId)) return provider === 'sandbase';
  if (provider === 'sandbase') return false;
  // TokenHarbor/MoonMath/Naga/xKiro 전용 모델도 같은 방식으로 출처 집합으로 구분한다.
  if (modelService.isTokenharborModel(modelId)) return provider === 'tokenharbor';
  if (provider === 'tokenharbor') return false;
  if (modelService.isMoonmathModel(modelId)) return provider === 'moonmath';
  if (provider === 'moonmath') return false;
  if (modelService.isNagaModel(modelId)) return provider === 'naga';
  if (provider === 'naga') return false;
  if (modelService.isXkiroModel(modelId)) return provider === 'xkiro';
  if (provider === 'xkiro') return false;
  // OrcaRouter 무료 모델은 id 표기가 OpenRouter와 겹치므로 출처 집합으로 구분한다.
  if (modelService.isOrcaRouterFreeModel(modelId)) return provider === 'orcarouter';
  if (provider === 'orcarouter') return false;
  if (provider === 'openrouter' || provider === 'cline' || provider === 'kilo') {
    return !modelId.startsWith('opencode/') && !modelId.startsWith('gemini-');
  }
  return false;
}

function buildStateKey(provider: LLMProvider, modelId: string, keyHash: string): string {
  return `${provider}:${modelId}:${keyHash}`;
}

/** 인증 실패(401/403) 키는 모델과 무관하게 막히므로 와일드카드 상태도 함께 조회한다. */
function buildProviderStateKey(provider: LLMProvider, keyHash: string): string {
  return `${provider}:*:${keyHash}`;
}

function toIsoOrNull(ms: number | null): string | null {
  if (ms === null) return null;
  return new Date(ms).toISOString();
}

function getProviderModels(
  provider: LLMProvider,
  allModels: FreeModelMeta[],
  limit: number
): FreeModelMeta[] {
  return allModels.filter((model) => isSupportedModel(provider, model.id)).slice(0, limit);
}

export const modelsRoute = new Elysia()
  .get(
    '/v1/models',
    async ({ query }) => {
      const forceRefresh = isTrue(query.refresh);
      const models = await modelService.getPublicFreeModels({ forceRefresh });
      // OpenAI 호환 클라이언트(VS Code Copilot 등)가 기대하는 최소 필드를 유지한다.
      const data = models.map((model) => ({
        ...model,
        object: 'model',
        owned_by:
          model.id === 'deepseek-4.1'
            ? 'reportist'
            : modelService.isVaayaFreeModel(model.id)
              ? 'vaaya'
              : modelService.isSandbaseModel(model.id)
                ? 'sandbase'
                : modelService.isTokenharborModel(model.id)
                  ? 'tokenharbor'
                  : modelService.isMoonmathModel(model.id)
                    ? 'moonmath'
                    : modelService.isNagaModel(model.id)
                      ? 'naga'
                      : modelService.isXkiroModel(model.id)
                        ? 'xkiro'
                        : model.id.startsWith('opencode/')
                          ? 'opencode'
                          : model.id.startsWith('gemini-')
                            ? 'google'
                            : model.id.split('/')[0] || 'openrouter',
      }));
      return {
        object: 'list',
        data,
        total: data.length,
      };
    },
    {
      detail: {
        summary: 'List Free Models',
        description: 'OpenRouter/OpenCode 무료 모델 목록과 모달리티/정책 메타데이터를 반환합니다.',
        tags: ['Models'],
      },
    }
  )
  .get(
    '/v1/models/opencode-config',
    async ({ query, request }) => {
      const forceRefresh = isTrue(query.refresh);
      const baseUrlOverride = typeof query.baseUrl === 'string' ? query.baseUrl : undefined;
      const models = await modelService.getPublicFreeModels({ forceRefresh });
      const baseURL = normalizeGatewayBaseUrl(baseUrlOverride, new URL(request.url).origin);
      return buildOpenCodeConfig(models, baseURL);
    },
    {
      detail: {
        summary: 'OpenCode Config Snippet',
        description:
          '무료 모델로 opencode.json의 providers 블록을 생성합니다. opencode/openrouter 프리픽스로 모델 목록이 표시됩니다.',
        tags: ['Models'],
      },
    }
  )
  .get(
    '/v1/models/vscode-config',
    async ({ query, request }) => {
      const forceRefresh = isTrue(query.refresh);
      const baseUrlOverride = typeof query.baseUrl === 'string' ? query.baseUrl : undefined;
      const apiKeyInput = typeof query.apiKeyInput === 'string' ? query.apiKeyInput : undefined;
      const models = await modelService.getPublicFreeModels({ forceRefresh });
      const baseURL = normalizeGatewayBaseUrl(baseUrlOverride, new URL(request.url).origin);
      return buildVsCodeConfig(models, baseURL, apiKeyInput);
    },
    {
      detail: {
        summary: 'VS Code Language Models Config',
        description:
          'VS Code chatLanguageModels.json에 붙여넣을 Custom Endpoint 프로바이더 배열을 생성합니다.',
        tags: ['Models'],
      },
    }
  )
  .get('/v1/models/status', async ({ query }) => {
    const forceRefresh = isTrue(query.refresh);
    return modelService.getPublicCatalogStatus(forceRefresh, includeAllOutputs(query.scope));
  })
  .get('/v1/models/key-matrix', async ({ query }) => {
    const forceRefresh = isTrue(query.refresh);
    const providerQuery = toProvider(query.provider);
    const modelLimit = toModelLimit(query.modelLimit);
    const providers = providerQuery === 'all' ? PROVIDERS : [providerQuery];

    const status = await modelService.getCatalogStatus(forceRefresh);
    const now = Date.now();
    const cooldownMap = proxyService.getCooldownMap();
    const exhaustedMap = proxyService.getExhaustedMap();

    const rowsByProvider = providers.map((provider) => {
      const keyStates = proxyService.getKeyStates(provider);
      const models = getProviderModels(provider, status.data, modelLimit);

      const rows: KeyMatrixRow[] = keyStates.map((key) => {
        const modelStates: Record<string, KeyMatrixCell> = {};
        let availableCount = 0;
        let blockedCount = 0;

        for (const model of models) {
          const stateKey = buildStateKey(provider, model.id, key.apiKeyHash);
          const providerStateKey = buildProviderStateKey(provider, key.apiKeyHash);
          const exhaustedUntil = exhaustedMap.get(stateKey) ?? exhaustedMap.get(providerStateKey);
          const cooldownState = cooldownMap.get(stateKey) ?? cooldownMap.get(providerStateKey);
          const isExhausted = typeof exhaustedUntil === 'number' && exhaustedUntil > now;
          const isCoolingDown = Boolean(
            cooldownState && (cooldownState.expiresAt === null || cooldownState.expiresAt > now)
          );
          // 처리 중인 키는 다른 요청이 쓰지 않으므로 사용 불가(n)로 표시한다.
          const inUse = key.active > 0;
          const blocked = isExhausted || isCoolingDown || inUse;
          if (blocked) blockedCount++;
          else availableCount++;

          let reason: KeyMatrixCell['reason'];
          let blockedUntil: string | null | undefined;
          if (isExhausted) {
            reason = 'daily_exhausted';
            blockedUntil = toIsoOrNull(exhaustedUntil ?? null);
          } else if (isCoolingDown) {
            if (cooldownState?.reason === 'unknown') {
              reason = 'unknown_error';
              blockedUntil = null;
            } else {
              reason = 'cooldown';
              blockedUntil = toIsoOrNull(cooldownState?.expiresAt ?? null);
            }
          } else if (inUse) {
            reason = 'in_use';
          }

          modelStates[model.id] = {
            status: blocked ? 'n' : 'y',
            reason: blocked ? reason : undefined,
            blockedUntil: blocked ? blockedUntil : undefined,
          };
        }

        return {
          keyLabel: `${provider}-${key.index}`,
          provider,
          keyIndex: key.index,
          keyHash: key.apiKeyHash,
          active: key.active,
          availableCount,
          blockedCount,
          modelStates,
        };
      });

      return {
        provider,
        modelColumns: models.map((model) => model.id),
        rows,
      };
    });

    return {
      updatedAt: new Date().toISOString(),
      modelLimit,
      providers: rowsByProvider,
    };
  })
  .get('/v1/models/live', async () => {
    // 기존 실시간 상태 페이지는 새 관리 UI(/gateway)로 대체됐다.
    return new Response(null, {
      status: 302,
      headers: { Location: '/gateway' },
    });
  });
