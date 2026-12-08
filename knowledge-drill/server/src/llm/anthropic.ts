import type { ZodType } from 'zod';
import type { LLMConfig } from '../db/settings.ts';
import {
  type ChatMessage,
  type CompleteOptions,
  type ILLMProvider,
  LLMError,
  type LLMPingResult,
  type LLMResponse,
  extractJsonObject,
} from './types.ts';

interface AnthropicResponse {
  model?: string;
  content?: { type: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string; type?: string };
}

function endpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/v1/messages')) return trimmed;
  return `${trimmed}/v1/messages`;
}

export class AnthropicProvider implements ILLMProvider {
  readonly name = 'anthropic';

  constructor(private readonly config: LLMConfig) {}

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      'x-api-key': this.config.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }

  private prepare(messages: ChatMessage[], options: CompleteOptions) {
    const system = messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    const rest = messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({ role: message.role, content: message.content }));
    const model =
      (options.tier ?? 'fast') === 'smart' ? this.config.smartModel : this.config.fastModel;
    if (!model) throw new LLMError('Claude 모델 이름이 비어 있어요.', undefined, this.name);
    return {
      model,
      system: system || undefined,
      messages: rest.length > 0 ? rest : [{ role: 'user', content: 'ping' }],
      max_tokens: options.maxTokens ?? 2048,
      temperature: options.temperature ?? 0.3,
    };
  }

  private ensureConfigured(): void {
    if (!this.config.apiKey) throw new LLMError('Claude API Key가 없어요.', undefined, this.name);
  }

  async ping(): Promise<LLMPingResult> {
    const started = performance.now();
    try {
      this.ensureConfigured();
      const response = await fetch(endpoint(this.config.baseUrl), {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          ...this.prepare([{ role: 'user', content: 'ping' }], { tier: 'fast', maxTokens: 8 }),
          temperature: 0,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json().catch(() => ({}))) as AnthropicResponse;
      return {
        ok: response.ok,
        latencyMs: Math.round(performance.now() - started),
        model: data.model ?? this.config.fastModel,
        error: response.ok ? undefined : (data.error?.message ?? `HTTP ${response.status}`),
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        model: this.config.fastModel,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async complete(messages: ChatMessage[], options: CompleteOptions = {}): Promise<LLMResponse> {
    this.ensureConfigured();
    const started = performance.now();
    const response = await fetch(endpoint(this.config.baseUrl), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(this.prepare(messages, options)),
      signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
    });
    const data = (await response.json().catch(() => ({}))) as AnthropicResponse;
    if (!response.ok) {
      throw new LLMError(
        data.error?.message ?? `Claude 요청 실패 (HTTP ${response.status})`,
        response.status,
        this.name
      );
    }
    const content = (data.content ?? [])
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('');
    if (!content.trim()) throw new LLMError('Claude가 빈 응답을 반환했어요.', undefined, this.name);
    return {
      content,
      model: data.model ?? this.config.fastModel,
      usage: data.usage
        ? {
            promptTokens: data.usage.input_tokens ?? 0,
            completionTokens: data.usage.output_tokens ?? 0,
            totalTokens: (data.usage.input_tokens ?? 0) + (data.usage.output_tokens ?? 0),
          }
        : undefined,
      latencyMs: Math.round(performance.now() - started),
    };
  }

  async completeJSON<T>(
    messages: ChatMessage[],
    schema: ZodType<T>,
    options: CompleteOptions & { maxRetries?: number } = {}
  ): Promise<{ data: T; raw: LLMResponse }> {
    const maxRetries = options.maxRetries ?? 2;
    let lastError = '';
    let workingMessages = [
      ...messages,
      {
        role: 'system' as const,
        content:
          'Return ONLY a single valid JSON object. No markdown fences, no commentary. Use Korean text for human-readable fields.',
      },
    ];
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const raw = await this.complete(workingMessages, {
        ...options,
        temperature: options.temperature ?? 0.2,
      });
      const jsonText = extractJsonObject(raw.content);
      if (jsonText) {
        try {
          const parsed = JSON.parse(jsonText);
          const result = schema.safeParse(parsed);
          if (result.success) return { data: result.data, raw };
          lastError = result.error.issues
            .slice(0, 4)
            .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
            .join('; ');
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
      } else {
        lastError = 'JSON object not found in response';
      }
      workingMessages = [
        ...workingMessages,
        { role: 'assistant', content: raw.content.slice(0, 6000) },
        {
          role: 'user',
          content: `JSON schema validation failed: ${lastError}. Return the corrected JSON only.`,
        },
      ];
    }
    throw new LLMError(`JSON 응답 검증 실패: ${lastError}`, undefined, this.name);
  }

  async *streamChat(messages: ChatMessage[], options: CompleteOptions = {}): AsyncIterable<string> {
    this.ensureConfigured();
    const response = await fetch(endpoint(this.config.baseUrl), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ ...this.prepare(messages, options), stream: true }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
    });
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '');
      throw new LLMError(
        `Claude 스트리밍 실패 (HTTP ${response.status}) ${text.slice(0, 200)}`,
        response.status,
        this.name
      );
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload) continue;
        try {
          const data = JSON.parse(payload) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (data.type === 'content_block_delta' && data.delta?.text) yield data.delta.text;
        } catch {
          // Ignore event lines that are not JSON.
        }
      }
    }
  }
}
