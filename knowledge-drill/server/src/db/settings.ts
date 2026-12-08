import type { LLMProviderId, LLMSettingsView, LearningSettings } from '@shared/types';
import { config } from '../config.ts';
import { getDb, nowIso, parseJson } from './index.ts';

export interface LLMConfig {
  provider: LLMProviderId;
  baseUrl: string;
  apiKey: string;
  fastModel: string;
  smartModel: string;
  enabled: boolean;
  fromEnv: boolean;
}

export const PROVIDER_DEFAULTS: Record<
  LLMProviderId,
  { baseUrl: string; fastModel: string; smartModel: string; label: string }
> = {
  'seedtick-gateway': {
    baseUrl: 'http://localhost:3000/v1',
    fastModel: '',
    smartModel: '',
    label: 'Seedtick AI Gateway',
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    fastModel: 'gpt-4.1-mini',
    smartModel: 'gpt-4.1',
    label: 'OpenAI',
  },
  anthropic: {
    baseUrl: 'https://api.anthropic.com',
    fastModel: 'claude-3-5-haiku-latest',
    smartModel: 'claude-sonnet-4-20250514',
    label: 'Anthropic',
  },
  gemini: {
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    fastModel: 'gemini-2.5-flash',
    smartModel: 'gemini-2.5-pro',
    label: 'Google Gemini',
  },
  openrouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    fastModel: 'openai/gpt-4o-mini',
    smartModel: 'anthropic/claude-sonnet-4',
    label: 'OpenRouter',
  },
  ollama: {
    baseUrl: 'http://localhost:11434/v1',
    fastModel: 'qwen2.5:7b',
    smartModel: 'qwen2.5:14b',
    label: 'Ollama (로컬)',
  },
  custom: { baseUrl: '', fastModel: '', smartModel: '', label: '직접 입력 (OpenAI 호환)' },
  none: { baseUrl: '', fastModel: '', smartModel: '', label: '사용 안 함' },
};

export const DEFAULT_LEARNING: LearningSettings = {
  dailyNewLimit: 10,
  dailyReviewLimit: 40,
  targetRetention: 0.9,
  drillMode: 'auto-ladder',
  autoAdvanceStage: true,
  sessionRecheckMinutes: 10,
  useLlmQuestions: false,
  theme: 'auto',
};

function readSetting<T>(key: string): T | null {
  const row = getDb().query('SELECT value_json FROM app_settings WHERE key = ?').get(key) as {
    value_json: string;
  } | null;
  return row ? parseJson<T | null>(row.value_json, null) : null;
}

export function readAppSetting<T>(key: string): T | null {
  return readSetting<T>(key);
}

function writeSetting(key: string, value: unknown): void {
  getDb()
    .query(
      `INSERT INTO app_settings(key, value_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .run(key, JSON.stringify(value), nowIso());
}

export function writeAppSetting(key: string, value: unknown): void {
  writeSetting(key, value);
}

export function getLLMConfig(): LLMConfig {
  const stored = readSetting<Partial<LLMConfig>>('llm');
  const provider = (stored?.provider ??
    (config.env.llmProvider as LLMProviderId) ??
    'seedtick-gateway') as LLMProviderId;
  const defaults = PROVIDER_DEFAULTS[provider] ?? PROVIDER_DEFAULTS.custom;
  const envKey = config.env.llmApiKey || config.env.gatewaySecret;
  const storedKey = stored?.apiKey?.trim() ?? '';
  return {
    provider,
    baseUrl: stored?.baseUrl?.trim() || config.env.llmBaseUrl || defaults.baseUrl,
    apiKey: storedKey || envKey,
    fastModel: stored?.fastModel?.trim() || config.env.llmFastModel || defaults.fastModel,
    smartModel: stored?.smartModel?.trim() || config.env.llmSmartModel || defaults.smartModel,
    enabled: stored?.enabled ?? config.env.llmEnabled,
    fromEnv: !storedKey && Boolean(envKey),
  };
}

export function saveLLMConfig(input: {
  provider: LLMProviderId;
  baseUrl?: string;
  apiKey?: string;
  fastModel?: string;
  smartModel?: string;
  enabled?: boolean;
  keepApiKey?: boolean;
}): LLMConfig {
  const current = getLLMConfig();
  const defaults = PROVIDER_DEFAULTS[input.provider] ?? PROVIDER_DEFAULTS.custom;
  writeSetting('llm', {
    provider: input.provider,
    baseUrl:
      input.baseUrl?.trim() ||
      (input.provider === current.provider ? current.baseUrl : defaults.baseUrl),
    apiKey: input.keepApiKey ? current.apiKey : (input.apiKey?.trim() ?? ''),
    fastModel: input.fastModel?.trim() ?? '',
    smartModel: input.smartModel?.trim() ?? '',
    enabled: input.enabled ?? true,
  } satisfies Partial<LLMConfig>);
  return getLLMConfig();
}

export function saveLLMPing(result: {
  ok: boolean;
  latencyMs: number;
  model: string;
  error?: string;
}): void {
  writeSetting('llm_ping', { ...result, checkedAt: nowIso() });
}

export function getLLMSettingsView(): LLMSettingsView {
  const llm = getLLMConfig();
  const stored = readSetting<LLMSettingsView['lastPing']>('llm_ping');
  return {
    provider: llm.provider,
    baseUrl: llm.baseUrl,
    fastModel: llm.fastModel,
    smartModel: llm.smartModel,
    enabled: llm.enabled,
    hasApiKey: Boolean(llm.apiKey),
    apiKeyMasked: llm.apiKey
      ? `${llm.apiKey.slice(0, 4)}${'•'.repeat(Math.min(12, Math.max(4, llm.apiKey.length - 8)))}${llm.apiKey.slice(-4)}`
      : '',
    fromEnv: llm.fromEnv,
    lastPing: stored ?? null,
  };
}

export function getLearningSettings(): LearningSettings {
  return { ...DEFAULT_LEARNING, ...(readSetting<Partial<LearningSettings>>('learning') ?? {}) };
}

export function saveLearningSettings(input: Partial<LearningSettings>): LearningSettings {
  const merged = { ...getLearningSettings(), ...input };
  merged.dailyNewLimit = clamp(merged.dailyNewLimit, 0, 100);
  merged.dailyReviewLimit = clamp(merged.dailyReviewLimit, 5, 300);
  merged.targetRetention = clamp(merged.targetRetention, 0.7, 0.98);
  merged.sessionRecheckMinutes = clamp(merged.sessionRecheckMinutes, 1, 120);
  writeSetting('learning', merged);
  return merged;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}
