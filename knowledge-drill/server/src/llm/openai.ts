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

interface OpenAIChoice {
  message?: { content?: string | null };
  delta?: { content?: string | null };
  finish_reason?: string | null;
}

interface OpenAIResponse {
  model?: string;
  choices?: OpenAIChoice[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
  error?: { message?: string; code?: string; type?: string };
}

function normalizeEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  if (trimmed.endsWith('/chat/completions')) return trimmed;
  return `${trimmed}/chat/completions`;
}

function modelFor(config: LLMConfig, tier: 'fast' | 'smart'): string {
  return tier === 'smart' ? config.smartModel : config.fastModel;
}

export class OpenAICompatibleProvider implements ILLMProvider {
  readonly name: string;

  constructor(private readonly config: LLMConfig) {
    this.name = config.provider;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'x-output-language': 'ko',
      'x-text-only-models': '1',
    };
    if (this.config.apiKey) headers.Authorization = `Bearer ${this.config.apiKey}`;
    if (this.config.provider === 'openrouter') {
      headers['HTTP-Referer'] = 'http://localhost:4100';
      headers['X-Title'] = 'Knowledge Drill';
    }
    return headers;
  }

  private body(
    messages: ChatMessage[],
    options: CompleteOptions,
    stream: boolean
  ): Record<string, unknown> {
    const model = modelFor(this.config, options.tier ?? 'fast');
    const body: Record<string, unknown> = {
      messages,
      temperature: options.temperature ?? 0.3,
      stream,
    };
    if (model) body.model = model;
    if (options.maxTokens) body.max_tokens = options.maxTokens;
    return body;
  }

  private ensureConfigured(): void {
    if (!this.config.baseUrl) {
      throw new LLMError('LLM Base URL이 설정되지 않았어요.', undefined, this.name);
    }
    const isLocal =
      this.config.baseUrl.includes('localhost') || this.config.baseUrl.includes('127.0.0.1');
    if (!this.config.apiKey && !isLocal && this.config.provider !== 'ollama') {
      throw new LLMError('API Key가 설정되지 않았어요.', undefined, this.name);
    }
    if (
      !modelFor(this.config, 'fast') &&
      !modelFor(this.config, 'smart') &&
      !this.config.baseUrl.includes('localhost') &&
      !this.config.baseUrl.includes('127.0.0.1') &&
      this.config.provider !== 'custom'
    ) {
      throw new LLMError('사용할 모델 이름이 비어 있어요.', undefined, this.name);
    }
  }

  async ping(): Promise<LLMPingResult> {
    const started = performance.now();
    try {
      this.ensureConfigured();
      const response = await fetch(normalizeEndpoint(this.config.baseUrl), {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          ...this.body([{ role: 'user', content: 'ping' }], { tier: 'fast', maxTokens: 8 }, false),
          temperature: 0,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await response.json().catch(() => ({}))) as OpenAIResponse;
      if (!response.ok) {
        return {
          ok: false,
          latencyMs: Math.round(performance.now() - started),
          model: data.model ?? modelFor(this.config, 'fast'),
          error: data.error?.message ?? `HTTP ${response.status}`,
        };
      }
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - started),
        model: data.model ?? modelFor(this.config, 'fast') ?? this.name,
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        model: modelFor(this.config, 'fast') || this.name,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async complete(messages: ChatMessage[], options: CompleteOptions = {}): Promise<LLMResponse> {
    this.ensureConfigured();
    const started = performance.now();
    const response = await fetch(normalizeEndpoint(this.config.baseUrl), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(this.body(messages, options, false)),
      signal: AbortSignal.timeout(options.timeoutMs ?? 90_000),
    });
    const data = (await response.json().catch(() => ({}))) as OpenAIResponse;
    if (!response.ok) {
      throw new LLMError(
        data.error?.message ?? `LLM 요청이 실패했어요 (HTTP ${response.status})`,
        response.status,
        this.name
      );
    }
    const content = data.choices?.[0]?.message?.content ?? '';
    if (!content.trim()) throw new LLMError('LLM이 빈 응답을 반환했어요.', undefined, this.name);
    return {
      content,
      model: data.model ?? modelFor(this.config, options.tier ?? 'fast'),
      usage: data.usage
        ? {
            promptTokens: data.usage.prompt_tokens ?? 0,
            completionTokens: data.usage.completion_tokens ?? 0,
            totalTokens: data.usage.total_tokens ?? 0,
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
    throw new LLMError(`JSON 응답 검증에 실패했어요: ${lastError}`, undefined, this.name);
  }

  async *streamChat(messages: ChatMessage[], options: CompleteOptions = {}): AsyncIterable<string> {
    this.ensureConfigured();
    const response = await fetch(normalizeEndpoint(this.config.baseUrl), {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(this.body(messages, options, true)),
      signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
    });
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '');
      throw new LLMError(
        `스트리밍 요청이 실패했어요 (HTTP ${response.status}) ${text.slice(0, 200)}`,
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
        if (!payload || payload === '[DONE]') continue;
        try {
          const data = JSON.parse(payload) as OpenAIResponse;
          const content = data.choices?.[0]?.delta?.content;
          if (content) yield content;
        } catch {
          // Ignore malformed keep-alive lines.
        }
      }
    }
  }
}
