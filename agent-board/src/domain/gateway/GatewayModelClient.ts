// GatewayModelClient.ts - reportist-ai-gateway /v1/models 조회 및 모델 티어 분류

import type { GatewayModel, ModelTier } from '../types.ts';

interface RawGatewayModel {
  id?: string;
  model_id?: string;
  provider?: string;
  name?: string;
  display_name?: string;
  context_length?: number;
  available?: boolean;
  [key: string]: unknown;
}

export function inferModelTier(modelId: string): ModelTier {
  const lower = modelId.toLowerCase();
  if (
    lower.includes('opus') ||
    lower.includes('o3') ||
    lower.includes('o1') ||
    lower.includes('r1') ||
    lower.includes('thinking') ||
    lower.includes('pro')
  ) {
    return 'reasoning';
  }
  if (lower.includes('coder') || lower.includes('sonnet') || lower.includes('codex')) {
    return 'coding';
  }
  if (
    lower.includes('flash') ||
    lower.includes('haiku') ||
    lower.includes('mini') ||
    lower.includes('lite')
  ) {
    return 'fast';
  }
  return 'standard';
}

export function inferProvider(modelId: string, explicit?: string): string {
  if (explicit?.trim()) return explicit.trim().toLowerCase();
  if (modelId.startsWith('gemini-')) return 'gemini';
  if (modelId.startsWith('opencode/')) return 'opencode';
  const slash = modelId.indexOf('/');
  if (slash > 0) return modelId.slice(0, slash).toLowerCase();
  return 'gateway';
}

export class GatewayModelClient {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async fetchModels(): Promise<Omit<GatewayModel, 'synced_at'>[]> {
    if (!this.baseUrl) return [];

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (this.secret) {
        headers.Authorization = `Bearer ${this.secret}`;
      }
      const response = await this.fetchImpl(`${this.baseUrl}/v1/models`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`AI Gateway /v1/models HTTP ${response.status}`);
      }
      const json = (await response.json()) as {
        data?: RawGatewayModel[];
        models?: RawGatewayModel[];
      };
      const list = Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.models)
          ? json.models
          : [];

      const seen = new Set<string>();
      const results: Omit<GatewayModel, 'synced_at'>[] = [];
      for (const item of list) {
        const modelId = (item.id ?? item.model_id ?? '').trim();
        if (!modelId || seen.has(modelId)) continue;
        seen.add(modelId);
        results.push({
          model_id: modelId,
          provider: inferProvider(
            modelId,
            typeof item.provider === 'string' ? item.provider : undefined
          ),
          display_name:
            typeof item.display_name === 'string' && item.display_name.trim()
              ? item.display_name.trim()
              : typeof item.name === 'string' && item.name.trim()
                ? item.name.trim()
                : modelId,
          context_length: typeof item.context_length === 'number' ? item.context_length : null,
          available: item.available !== false,
          tier: inferModelTier(modelId),
          raw_json: item,
        });
      }
      return results;
    } finally {
      clearTimeout(timer);
    }
  }
}
