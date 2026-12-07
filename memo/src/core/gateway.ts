// reportist-ai-gateway OpenAI 호환 클라이언트 + 결정적 JSON 추출/재시도
// 설계 근거: docs/architecture.md 2절, docs/prompts.md 4절. 볼트(vault)에 대한 의존성 없음.

import { z } from 'zod';
import { LENGTH_RETRY_MESSAGE, validationRetryMessage } from './prompts.ts';

export const JSON_OUTPUT_MAX_TOKENS = 768;
export const CLARIFY_MAX_TOKENS = 512;
export const RENDER_MAX_TOKENS = 1024;

const gatewayResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable().optional(),
        message: z.object({ content: z.string() }),
      })
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
    })
    .optional(),
});

export type OutputLanguage = 'ko' | 'any';

export interface GatewayConfig {
  baseUrl: string;
  secret: string;
  timeoutMs?: number;
  logger?: (line: string) => void;
}

export interface ChatOptions {
  system: string;
  user: string;
  maxTokens: number;
  temperature: number;
  outputLanguage: OutputLanguage;
  label: string;
}

export interface GatewayClient {
  chatJson<T>(options: ChatOptions, schema: z.ZodType<T>): Promise<T>;
  chatText(options: ChatOptions): Promise<string>;
}

export class GatewayError extends Error {}
export class GatewayLanguageRejectedError extends GatewayError {}
export class JsonValidationError extends Error {
  constructor(readonly summary: string) {
    super(`AI 응답을 해석할 수 없어요 — ${summary}`);
    this.name = 'JsonValidationError';
  }
}

export function gatewayConfigFromEnv(): GatewayConfig {
  const secret = process.env.GATEWAY_SECRET;
  if (!secret || !secret.trim()) {
    throw new GatewayError(
      'GATEWAY_SECRET 환경 변수가 필요해요. memo/.env.example을 확인해 주세요.'
    );
  }
  return {
    baseUrl: (process.env.GATEWAY_BASE_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    secret: secret.trim(),
    timeoutMs: 19_000,
    logger: (line) => console.error(line),
  };
}

/** <think> → 코드 펜스 → balanced brace → JSON.parse */
export function extractJson(text: string): unknown {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/<\/?think>/gi, '');
  const fenced = /```(?:json)?\s*\n?([\s\S]*?)```/i.exec(cleaned);
  if (fenced) cleaned = fenced[1];
  cleaned = cleaned.trim();
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/, '')
    .trim();

  const start = cleaned.indexOf('{');
  if (start >= 0) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < cleaned.length; i++) {
      const char = cleaned[i];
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
        if (depth === 0) {
          const slice = cleaned.slice(start, i + 1);
          return JSON.parse(slice) as unknown;
        }
      }
    }
  }
  return JSON.parse(cleaned) as unknown;
}

function errorSummary(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .slice(0, 5)
      .join(' / ');
  }
  return error instanceof Error ? error.message : String(error);
}

interface RawReply {
  content: string;
  finishReason: string | null;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class Gateway implements GatewayClient {
  constructor(readonly config: GatewayConfig) {}

  private async request(
    options: ChatOptions,
    maxTokens: number,
    extraUser: string
  ): Promise<RawReply> {
    const started = Date.now();
    const url = `${this.config.baseUrl}/v1/chat/completions`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.config.secret}`,
          'Content-Type': 'application/json',
          'x-text-only-models': '1',
          'x-output-language': options.outputLanguage,
        },
        body: JSON.stringify({
          temperature: options.temperature,
          max_tokens: maxTokens,
          reasoning_effort: 'none',
          messages: [
            { role: 'system', content: options.system },
            { role: 'user', content: `${options.user}${extraUser}` },
          ],
        }),
        signal: AbortSignal.timeout(this.config.timeoutMs ?? 19_000),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new GatewayError(`게이트웨이에 연결하지 못했어요 — ${message}`);
    }

    const bodyText = await response.text();
    if (!response.ok) {
      if (bodyText.includes('GATEWAY_OUTPUT_LANGUAGE_REJECTED')) {
        throw new GatewayLanguageRejectedError('게이트웨이가 한국어 출력을 거부했어요.');
      }
      throw new GatewayError(`게이트웨이 응답 ${response.status} — ${bodyText.slice(0, 300)}`);
    }

    let parsed: z.infer<typeof gatewayResponseSchema>;
    try {
      parsed = gatewayResponseSchema.parse(JSON.parse(bodyText));
    } catch (error) {
      throw new GatewayError(`게이트웨이 응답 형식이 달라요 — ${errorSummary(error)}`);
    }

    const choice = parsed.choices[0];
    this.config.logger?.(
      `[memo:gateway] ${options.label} ${Date.now() - started}ms ` +
        `tokens=${parsed.usage?.prompt_tokens ?? '?'}/${parsed.usage?.completion_tokens ?? '?'} ` +
        `finish=${choice.finish_reason ?? 'null'} lang=${options.outputLanguage}`
    );
    return {
      content: choice.message.content,
      finishReason: choice.finish_reason ?? null,
      usage: parsed.usage,
    };
  }

  async chatJson<T>(options: ChatOptions, schema: z.ZodType<T>): Promise<T> {
    let maxTokens = options.maxTokens;
    let suffix = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const reply = await this.request(options, maxTokens, suffix);
      if (reply.finishReason === 'length') {
        maxTokens = maxTokens >= 1024 ? Math.ceil(maxTokens * 1.3) : 1024;
        suffix += `\n\n${LENGTH_RETRY_MESSAGE}`;
        continue;
      }
      try {
        return schema.parse(extractJson(reply.content));
      } catch (error) {
        const summary = errorSummary(error);
        suffix += `\n\n${validationRetryMessage(summary)}`;
        if (attempt === 1) throw new JsonValidationError(summary);
      }
    }
    throw new JsonValidationError('응답이 계속 잘렸어요.');
  }

  async chatText(options: ChatOptions): Promise<string> {
    try {
      const reply = await this.request(options, options.maxTokens, '');
      return reply.content.trim();
    } catch (error) {
      if (error instanceof GatewayLanguageRejectedError && options.outputLanguage === 'ko') {
        const reply = await this.request(
          { ...options, outputLanguage: 'any' },
          options.maxTokens,
          ''
        );
        return reply.content.trim();
      }
      throw error;
    }
  }
}

/** AI 브리핑 입력에 한자 2연속 또는 일본어 가나가 있으면 any로 폴백한다. */
export function needsAnyLanguage(text: string): boolean {
  return /[\u3400-\u9fff]{2}|[\u3040-\u30ff]/.test(text);
}
