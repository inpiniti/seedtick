import { JobError } from '../errors.ts';

export interface GatewayClientOptions {
  baseUrl: string;
  secret: string;
  fetchImpl?: typeof fetch;
}

export type SpeechResult =
  | { kind: 'binary'; bytes: ArrayBuffer; contentType: string; generationId?: string }
  | { kind: 'json'; data: unknown; contentType: string }
  | { kind: 'text'; text: string; contentType: string };

interface OpenAiStreamChunk {
  id?: string;
  model?: string;
  choices?: Array<{
    delta?: {
      content?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: Record<string, unknown>;
}

interface AnthropicStreamEvent {
  type?: string;
  message?: { id?: string; model?: string; usage?: Record<string, unknown> };
  delta?: { stop_reason?: string | null; text?: string; thinking?: string; partial_json?: string };
  usage?: Record<string, unknown>;
  index?: number;
  content_block?: { type?: string; id?: string; name?: string };
}

/** Reportist AI Gateway(OpenAI/Anthropic 호환 + 음성/이미지) HTTP 클라이언트. */
export class GatewayClient {
  private readonly baseUrl: string;
  readonly secret: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: GatewayClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.secret = options.secret;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private headers(extra?: Record<string, string>): Record<string, string> {
    const headers: Record<string, string> = { ...extra };
    if (this.secret) {
      headers.Authorization = `Bearer ${this.secret}`;
      headers['x-api-key'] = this.secret;
    }
    return headers;
  }

  private async raw(path: string, init: RequestInit & { signal?: AbortSignal }): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        ...init,
        headers: this.headers(init.headers as Record<string, string> | undefined),
      });
    } catch (err) {
      throw JobError.upstream(
        `Failed to reach AI gateway: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  private async parseBody(response: Response): Promise<{ value: unknown; isJson: boolean }> {
    const text = await response.text();
    if (!text) return { value: null, isJson: false };
    try {
      return { value: JSON.parse(text) as unknown, isJson: true };
    } catch {
      return { value: text, isJson: false };
    }
  }

  private async ensureOk(response: Response, action: string): Promise<unknown> {
    const { value } = await this.parseBody(response);
    if (!response.ok) {
      throw JobError.upstream(`${action} failed (${response.status})`, response.status, value);
    }
    return value;
  }

  async getJson(
    path: string,
    query: Record<string, string | undefined>,
    signal?: AbortSignal
  ): Promise<unknown> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') params.set(key, value);
    }
    const suffix = params.toString() ? `?${params.toString()}` : '';
    const response = await this.raw(path + suffix, { method: 'GET', signal });
    return this.ensureOk(response, `GET ${path}`);
  }

  /** stream=true면 SSE를 끝까지 읽어 최종 텍스트로 합산한다. */
  async postJson(
    path: string,
    body: Record<string, unknown>,
    options: { signal?: AbortSignal; stream?: boolean; anthropicStream?: boolean } = {}
  ): Promise<unknown> {
    const response = await this.raw(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: options.signal,
    });
    if (!response.ok) {
      return this.ensureOk(response, `POST ${path}`);
    }
    if (options.stream) {
      return options.anthropicStream
        ? this.aggregateAnthropicStream(response)
        : this.aggregateOpenAiStream(response);
    }
    const { value } = await this.parseBody(response);
    return value;
  }

  async postForm(
    path: string,
    form: FormData,
    options: { signal?: AbortSignal } = {}
  ): Promise<{ value: unknown; isJson: boolean }> {
    const response = await this.raw(path, { method: 'POST', body: form, signal: options.signal });
    if (!response.ok) {
      return { value: await this.ensureOk(response, `POST ${path}`), isJson: false };
    }
    return this.parseBody(response);
  }

  async postSpeech(
    path: string,
    body: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<SpeechResult> {
    const response = await this.raw(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.ok) {
      throw JobError.upstream(`POST ${path} failed (${response.status})`, response.status, {
        body: await this.parseBody(response).then((r) => r.value),
      });
    }
    const generationId = response.headers.get('x-generation-id') ?? undefined;
    if (contentType.includes('json')) {
      const { value } = await this.parseBody(response);
      return { kind: 'json', data: value, contentType };
    }
    if (contentType.startsWith('text/event-stream')) {
      const text = await response.text();
      return { kind: 'text', text, contentType };
    }
    const bytes = await response.arrayBuffer();
    return { kind: 'binary', bytes, contentType, ...(generationId ? { generationId } : {}) };
  }

  async aggregateOpenAiStream(response: Response): Promise<Record<string, unknown>> {
    if (!response.body) throw JobError.upstream('Streaming response has no body');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let model: string | undefined;
    let finishReason: string | null = null;
    let usage: Record<string, unknown> | undefined;
    let chunkCount = 0;
    const toolMap = new Map<
      number,
      { id?: string; type?: string; function: { name: string; arguments: string } }
    >();

    const handlePayload = (payload: string) => {
      if (!payload || payload === '[DONE]') return;
      let chunk: OpenAiStreamChunk;
      try {
        chunk = JSON.parse(payload) as OpenAiStreamChunk;
      } catch {
        return;
      }
      chunkCount += 1;
      if (chunk.model) model = chunk.model;
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      const delta = choice?.delta;
      if (typeof delta?.content === 'string') text += delta.content;
      for (const call of delta?.tool_calls ?? []) {
        const index = call.index ?? 0;
        const existing = toolMap.get(index) ?? {
          function: { name: '', arguments: '' },
        };
        if (call.id) existing.id = call.id;
        if (call.type) existing.type = call.type;
        if (call.function?.name) existing.function.name += call.function.name;
        if (call.function?.arguments) existing.function.arguments += call.function.arguments;
        toolMap.set(index, existing);
      }
      if (choice?.finish_reason) finishReason = choice.finish_reason;
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) handlePayload(trimmed.slice(5).trim());
      }
    }
    if (buffer.trim().startsWith('data:')) handlePayload(buffer.trim().slice(5).trim());

    const toolCalls = [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([, call]) => call);
    return {
      streamed: true,
      chunkCount,
      ...(model ? { model } : {}),
      text,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      finishReason,
      ...(usage ? { usage } : {}),
    };
  }

  async aggregateAnthropicStream(response: Response): Promise<Record<string, unknown>> {
    if (!response.body) throw JobError.upstream('Streaming response has no body');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let text = '';
    let model: string | undefined;
    let stopReason: string | null = null;
    let chunkCount = 0;
    let usage: Record<string, unknown> | undefined;
    const toolMap = new Map<number, { id?: string; name: string; inputText: string }>();

    const handlePayload = (payload: string) => {
      if (!payload || payload === '[DONE]') return;
      let event: AnthropicStreamEvent;
      try {
        event = JSON.parse(payload) as AnthropicStreamEvent;
      } catch {
        return;
      }
      chunkCount += 1;
      if (event.type === 'message_start' && event.message) {
        model = event.message.model ?? model;
        if (event.message.usage) usage = { ...event.message.usage };
      }
      if (event.type === 'content_block_start' && event.index !== undefined) {
        if (event.content_block?.type === 'tool_use') {
          toolMap.set(event.index, {
            id: event.content_block.id,
            name: event.content_block.name ?? '',
            inputText: '',
          });
        }
      }
      if (event.type === 'content_block_delta') {
        if (typeof event.delta?.text === 'string') text += event.delta.text;
        if (typeof event.delta?.partial_json === 'string' && event.index !== undefined) {
          const existing = toolMap.get(event.index);
          if (existing) existing.inputText += event.delta.partial_json;
        }
      }
      if (event.type === 'message_delta') {
        if (event.delta?.stop_reason) stopReason = event.delta.stop_reason;
        if (event.usage) usage = { ...(usage ?? {}), ...event.usage };
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith('data:')) handlePayload(trimmed.slice(5).trim());
      }
    }
    if (buffer.trim().startsWith('data:')) handlePayload(buffer.trim().slice(5).trim());

    const toolUses = [...toolMap.entries()].sort((a, b) => a[0] - b[0]).map(([, tool]) => tool);
    return {
      streamed: true,
      chunkCount,
      ...(model ? { model } : {}),
      text,
      content: text ? [{ type: 'text', text }] : [],
      ...(toolUses.length > 0 ? { toolUses } : {}),
      stopReason,
      ...(usage ? { usage } : {}),
    };
  }
}
