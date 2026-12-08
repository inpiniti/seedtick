import type { ZodType } from 'zod';

export type LLMTier = 'fast' | 'smart';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LLMUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LLMResponse {
  content: string;
  model: string;
  usage?: LLMUsage;
  latencyMs: number;
}

export interface LLMPingResult {
  ok: boolean;
  latencyMs: number;
  model: string;
  error?: string;
}

export interface CompleteOptions {
  tier?: LLMTier;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface ILLMProvider {
  readonly name: string;
  ping(): Promise<LLMPingResult>;
  complete(messages: ChatMessage[], options?: CompleteOptions): Promise<LLMResponse>;
  completeJSON<T>(
    messages: ChatMessage[],
    schema: ZodType<T>,
    options?: CompleteOptions & { maxRetries?: number }
  ): Promise<{ data: T; raw: LLMResponse }>;
  streamChat(messages: ChatMessage[], options?: CompleteOptions): AsyncIterable<string>;
}

export class LLMError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly provider?: string
  ) {
    super(message);
    this.name = 'LLMError';
  }
}

export function extractJsonObject(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) return trimmed;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    const candidate = fenced[1].trim();
    if (candidate.startsWith('{')) return candidate;
  }
  const start = trimmed.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < trimmed.length; index += 1) {
    const char = trimmed[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return trimmed.slice(start, index + 1);
    }
  }
  return null;
}
