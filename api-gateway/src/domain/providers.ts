import { JobError } from './errors.ts';
import { optEnum, type InputRecord } from './validation.ts';

/** llm 잡이 호출할 수 있는 업스트림 제공사. 기본값은 reportist다. */
export type LlmProviderId = 'reportist' | 'orcarouter';

export const PROVIDER_IDS = ['reportist', 'orcarouter'] as const;

export const DEFAULT_PROVIDER: LlmProviderId = 'reportist';

export const PROVIDER_DISPLAY_NAMES: Record<LlmProviderId, string> = {
  reportist: 'Reportist AI Gateway',
  orcarouter: 'OrcaRouter',
};

/** 잡 입력의 provider를 검증해 제공사를 고른다 (미지정 시 기본값). */
export function resolveProviderId(input: InputRecord): LlmProviderId {
  return optEnum(input, 'provider', PROVIDER_IDS) ?? DEFAULT_PROVIDER;
}

/** 쿼리스트링의 provider 값을 검증한다. 비어 있으면 기본값, 'all'은 병합 조회다. */
export function parseProviderQuery(
  value: string | null | undefined
): LlmProviderId | 'all' {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return DEFAULT_PROVIDER;
  if (trimmed === 'all') return 'all';
  if ((PROVIDER_IDS as readonly string[]).includes(trimmed)) {
    return trimmed as LlmProviderId;
  }
  throw JobError.invalid(`provider must be one of: ${[...PROVIDER_IDS, 'all'].join(', ')}`);
}
