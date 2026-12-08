import { type LLMConfig, getLLMConfig, saveLLMPing } from '../db/settings.ts';
import { AnthropicProvider } from './anthropic.ts';
import { OpenAICompatibleProvider } from './openai.ts';
import type { ILLMProvider } from './types.ts';

export * from './types.ts';
export { AnthropicProvider } from './anthropic.ts';
export { OpenAICompatibleProvider } from './openai.ts';

export function createProvider(config: LLMConfig): ILLMProvider | null {
  if (!config.enabled || config.provider === 'none') return null;
  if (config.provider === 'anthropic') return new AnthropicProvider(config);
  return new OpenAICompatibleProvider(config);
}

export function getProvider(): ILLMProvider | null {
  return createProvider(getLLMConfig());
}

export async function pingProvider(provider?: ILLMProvider | null): Promise<{
  ok: boolean;
  latencyMs: number;
  model: string;
  error?: string;
}> {
  const active = provider ?? getProvider();
  if (!active) {
    return {
      ok: false,
      latencyMs: 0,
      model: '',
      error: 'LLM이 비활성화되어 있어요. 제공사와 키를 설정해 주세요.',
    };
  }
  const result = await active.ping();
  saveLLMPing(result);
  return result;
}

export function llmAvailable(): boolean {
  const config = getLLMConfig();
  if (!config.enabled || config.provider === 'none') return false;
  if (config.provider === 'anthropic') return Boolean(config.apiKey);
  if (config.provider === 'ollama') return Boolean(config.baseUrl);
  if (config.provider === 'custom') return Boolean(config.baseUrl);
  return Boolean(config.apiKey && config.baseUrl);
}
