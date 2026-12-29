// opencodeModels.ts - Agent Board 웹 UI에서 허용하는 OpenCode Zen 무료 모델 목록

export const OPENCODE_FREE_MODELS = [
  'opencode/deepseek-v4.1-flash-free',
  'opencode/hy4-flash-free',
  'opencode/muse-ember-1.1-free',
] as const;

export const DEFAULT_OPENCODE_MODEL = OPENCODE_FREE_MODELS[0];

export function isAllowedOpenCodeModel(modelId: string | null | undefined): boolean {
  const trimmed = (modelId ?? '').trim();
  return (OPENCODE_FREE_MODELS as readonly string[]).includes(trimmed);
}

export function normalizeOpenCodeModelId(modelId: string | null | undefined): string {
  const trimmed = (modelId ?? '').trim();
  return isAllowedOpenCodeModel(trimmed) ? trimmed : DEFAULT_OPENCODE_MODEL;
}

export function normalizeOpenCodeFallbackModelId(
  modelId: string | null | undefined
): string | null {
  const trimmed = (modelId ?? '').trim();
  return isAllowedOpenCodeModel(trimmed) ? trimmed : null;
}
