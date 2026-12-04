// llmFailover.ts - 게이트웨이 릴레이 공용 LLM 호출 · 페일오버 · JSON 파싱 유틸리티

import { proxyService } from '../proxy/ProxyService.ts';
import type { Anchor, LlmCall, LlmClient, ModelPolicy, Verdict } from './types.ts';

export const ANCHOR_BY_VERDICT: Record<Verdict, Anchor> = {
  우호: 'left',
  중립: 'center',
  경계: 'right',
};

export const LOCAL_ANALYZER_URL = 'http://127.0.0.1:8000';
/** Vercel 등 서버리스에서는 localhost Analyzer가 없으므로 배포된 HF Space를 기본으로 쓴다. */
export const DEPLOYED_ANALYZER_URL = 'https://younginpiniti-coin-bridge.hf.space';
export const DEFAULT_ANALYZER_URL = process.env.VERCEL ? DEPLOYED_ANALYZER_URL : LOCAL_ANALYZER_URL;

export const DEEPSEEK_MODEL = 'opencode/deepseek-v4.1-flash-free';
export const HY4_MODEL = 'opencode/hy4-flash-free';
export const AUTO_MODEL = 'auto';

export const MODEL_CHAINS: Record<ModelPolicy, readonly string[]> = {
  fast: [HY4_MODEL, AUTO_MODEL],
  deep: [DEEPSEEK_MODEL, HY4_MODEL, 'opencode/flint-40b-free', AUTO_MODEL],
  auto: [HY4_MODEL, 'opencode/flint-40b-free', DEEPSEEK_MODEL, AUTO_MODEL],
};

/** 키/모델 문제로 즉시 떨어진 실패는 같은 모델을 두 번 호출하지 않는다. */
const NO_RETRY_CATEGORIES = new Set([
  'daily_exhausted',
  'model_not_found',
  'forbidden',
  'unauthorized',
  'reasoning_mandatory',
  'reasoning_exhausted',
]);

export class RelayLlmError extends Error {
  readonly category?: string;

  constructor(message: string, category?: string) {
    super(message);
    this.name = 'RelayLlmError';
    this.category = category;
  }
}

export interface AttemptResult {
  text: string;
  model: string;
  elapsedMs: number;
  degraded: boolean;
  /** 이번 호출에서 실제로 실패한 모델 목록 (세션 단위 스킵에 사용). */
  failedModels: string[];
}

export function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function pickString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function pickNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function extractJsonRecord(text: string): Record<string, unknown> | null {
  let candidate = text.trim();
  if (candidate.startsWith('```')) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return asRecord(JSON.parse(candidate.slice(start, end + 1)));
  } catch {
    return null;
  }
}

/** 데스크 배치 호출용 JSON 배열 파서. 코드블록·앞뒤 설명이 붙어도 배열만 추출한다. */
export function extractJsonArray(text: string): Record<string, unknown>[] | null {
  let candidate = text.trim();
  if (candidate.startsWith('```')) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  }
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try {
    const parsed: unknown = JSON.parse(candidate.slice(start, end + 1));
    if (!Array.isArray(parsed)) return null;
    return parsed.filter((item) => item !== null && typeof item === 'object').map(asRecord);
  } catch {
    return null;
  }
}

export async function fetchJsonWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit = {},
  timeoutMs = 3000
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

export function firstSentence(text: string): string {
  const match = /^[^.!?。]*[.!?。]?/.exec(text);
  return (match?.[0] ?? text).trim().slice(0, 160);
}

export function reasoningEffortFor(model: string): 'none' | 'low' {
  return model === HY4_MODEL || model === AUTO_MODEL ? 'none' : 'low';
}

export async function defaultGatewayLlm(
  call: LlmCall,
  timeoutMs: number,
  maxTokens = 600
): Promise<string> {
  const result = await proxyService.chat(
    {
      model: call.model === AUTO_MODEL ? undefined : call.model,
      messages: call.messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
      temperature: 0.4,
      reasoning_effort: call.reasoningEffort,
      max_tokens: maxTokens,
      stream: false,
    },
    undefined,
    {
      outputLanguage: 'ko',
      textOnlyModels: false,
      preferFastNonReasoning: true,
      deadlineMs: timeoutMs,
      signal: call.signal,
    }
  );
  if ('error' in result) {
    const attempts = result.error.attempts ?? [];
    throw new RelayLlmError(result.error.message, attempts.at(-1)?.errorCategory);
  }
  call.onModel?.(result.model || call.model);
  const content = result.choices[0]?.message?.content;
  return typeof content === 'string' ? content : '';
}

export async function callLlmWithFailover(params: {
  llm: LlmClient;
  messages: Array<{ role: string; content: string }>;
  policy: ModelPolicy;
  timeoutMs: number;
  skipDeepseek: boolean;
  skipModels?: Set<string>;
  fallbackText: string;
}): Promise<AttemptResult> {
  const { llm, messages, policy, timeoutMs, skipDeepseek, skipModels, fallbackText } = params;
  const skipped = new Set<string>(skipModels ?? []);
  if (skipDeepseek) skipped.add(DEEPSEEK_MODEL);
  let degraded = skipped.size > 0;
  const chain = MODEL_CHAINS[policy].filter((model) => !skipped.has(model));
  const failedModels = new Set<string>();

  for (const model of chain) {
    let responseModel = model;
    for (let attempt = 0; attempt < 2; attempt++) {
      const controller = new AbortController();
      const startedAt = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      try {
        const text = await Promise.race([
          llm({
            model,
            messages,
            signal: controller.signal,
            reasoningEffort: reasoningEffortFor(model),
            onModel: (actual) => {
              responseModel = actual;
            },
          }),
          new Promise<never>((resolve, reject) => {
            void resolve;
            timer = setTimeout(() => {
              timedOut = true;
              controller.abort();
              reject(new Error('릴레이 모델 응답 시간 초과'));
            }, timeoutMs);
          }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
        return {
          text,
          model: responseModel,
          elapsedMs: Date.now() - startedAt,
          degraded,
          failedModels: [...failedModels],
        };
      } catch (error) {
        const failedFast = Date.now() - startedAt < 2000;
        const category = error instanceof RelayLlmError ? error.category : undefined;
        const noRetry = category !== undefined && NO_RETRY_CATEGORIES.has(category);
        if (timer !== undefined) clearTimeout(timer);
        controller.abort();
        if (noRetry || timedOut || !failedFast || attempt === 1) {
          failedModels.add(model);
          if (model === DEEPSEEK_MODEL) degraded = true;
          break;
        }
      }
    }
  }

  return {
    text: fallbackText,
    model: 'local-fallback',
    elapsedMs: 0,
    degraded: true,
    failedModels: [...failedModels],
  };
}
