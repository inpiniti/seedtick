// messages.ts - POST /v1/messages (Anthropic Claude Messages API 표준 번역 게이트웨이)

import { Elysia, t } from 'elysia';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import type {
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ChatToolCall,
  GatewayError,
  MessageContentPart,
} from '../domain/types.ts';

export interface AnthropicContentBlock {
  type: string;
  [key: string]: unknown;
}

export interface AnthropicRequestLike {
  model?: string;
  system?: string | AnthropicContentBlock[];
  messages: Array<{ role: string; content?: string | AnthropicContentBlock[] }>;
  max_tokens?: number;
  temperature?: number;
  stream?: boolean;
  tools?: Array<{ name: string; description?: string; input_schema?: unknown }>;
  tool_choice?: { type?: string; name?: string } | string;
  [key: string]: unknown;
}

function blockText(block: AnthropicContentBlock): string {
  return typeof block.text === 'string' ? block.text : '';
}

function flattenToolResultContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (
          part &&
          typeof part === 'object' &&
          typeof (part as { text?: unknown }).text === 'string'
        ) {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('');
  }
  return content == null ? '' : String(content);
}

function toToolChoice(choice: AnthropicRequestLike['tool_choice']): ChatRequest['tool_choice'] {
  if (!choice) return undefined;
  if (typeof choice === 'string') return choice;
  switch (choice.type) {
    case 'auto':
      return 'auto';
    case 'any':
      return 'required';
    case 'none':
      return 'none';
    case 'tool':
      return choice.name ? { type: 'function', function: { name: choice.name } } : 'required';
    default:
      return undefined;
  }
}

/** Anthropic Messages 요청을 내부(OpenAI 호환) ChatRequest로 변환한다. */
export function anthropicRequestToChat(input: AnthropicRequestLike): ChatRequest {
  const messages: ChatMessage[] = [];

  const systemText =
    typeof input.system === 'string'
      ? input.system
      : Array.isArray(input.system)
        ? input.system.map(blockText).filter(Boolean).join('\n\n')
        : '';
  if (systemText) messages.push({ role: 'system', content: systemText });

  for (const msg of input.messages ?? []) {
    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    if (typeof msg.content === 'string') {
      messages.push({ role, content: msg.content });
      continue;
    }
    if (!Array.isArray(msg.content)) continue;

    const parts: MessageContentPart[] = [];
    const toolCalls: ChatToolCall[] = [];
    const toolResults: ChatMessage[] = [];

    for (const block of msg.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text') {
        parts.push({ type: 'text', text: blockText(block) });
      } else if (block.type === 'image') {
        const source = block.source as
          | { type?: string; media_type?: string; data?: string; url?: string }
          | undefined;
        if (source?.type === 'base64' && source.data) {
          parts.push({
            type: 'image_url',
            image_url: { url: `data:${source.media_type ?? 'image/png'};base64,${source.data}` },
          });
        } else if (source?.type === 'url' && source.url) {
          parts.push({ type: 'image_url', image_url: { url: source.url } });
        }
      } else if (block.type === 'tool_use') {
        toolCalls.push({
          id: typeof block.id === 'string' ? block.id : `toolu_${toolCalls.length}`,
          type: 'function',
          function: {
            name: typeof block.name === 'string' ? block.name : '',
            arguments: JSON.stringify(block.input ?? {}),
          },
        });
      } else if (block.type === 'tool_result') {
        toolResults.push({
          role: 'tool',
          tool_call_id: typeof block.tool_use_id === 'string' ? block.tool_use_id : '',
          content: flattenToolResultContent(block.content),
        });
      }
    }

    messages.push(...toolResults);
    if (parts.length > 0 || toolCalls.length > 0) {
      const content: ChatMessage['content'] =
        parts.length === 1 &&
        parts[0].type === 'text' &&
        typeof (parts[0] as { text: string }).text === 'string'
          ? (parts[0] as { text: string }).text
          : parts;
      messages.push({
        role,
        content,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
    }
  }

  const request: ChatRequest = {
    model: input.model,
    messages,
    max_tokens: input.max_tokens ?? 1024,
  };
  if (typeof input.temperature === 'number') request.temperature = input.temperature;
  if (Array.isArray(input.tools) && input.tools.length > 0) {
    request.tools = input.tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        parameters: tool.input_schema ?? { type: 'object', properties: {} },
      },
    }));
  }
  const toolChoice = toToolChoice(input.tool_choice);
  if (toolChoice !== undefined) request.tool_choice = toolChoice;
  return request;
}

const STOP_REASON_MAP: Record<string, string> = {
  stop: 'end_turn',
  length: 'max_tokens',
  tool_calls: 'tool_use',
  function_call: 'tool_use',
  content_filter: 'refusal',
  error: 'end_turn',
};

function toAnthropicId(id?: string): string {
  if (!id) return `msg_${Date.now()}`;
  return id.startsWith('msg_') ? id : `msg_${id.replace(/^chatcmpl-/, '')}`;
}

/** 내부 ChatResponse를 Anthropic Messages 응답으로 변환한다. */
export function chatResponseToAnthropic(res: ChatResponse) {
  const message = res.choices[0]?.message;
  const content: Array<Record<string, unknown>> = [];
  const text = typeof message?.content === 'string' ? message.content : '';
  if (text) content.push({ type: 'text', text });
  for (const call of message?.tool_calls ?? []) {
    let input: unknown = {};
    try {
      input = JSON.parse(call.function.arguments || '{}');
    } catch {
      input = { raw: call.function.arguments };
    }
    content.push({ type: 'tool_use', id: call.id, name: call.function.name, input });
  }

  return {
    id: toAnthropicId(res.id),
    type: 'message',
    role: 'assistant',
    content,
    model: res.model,
    stop_reason: STOP_REASON_MAP[res.choices[0]?.finish_reason ?? 'stop'] ?? 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: res.usage?.prompt_tokens ?? 0,
      output_tokens: res.usage?.completion_tokens ?? 0,
    },
  };
}

export function toAnthropicError(error: GatewayError['error']) {
  return {
    type: 'error',
    error: { type: 'api_error', message: error.message },
  };
}

interface OpenAiStreamChunk {
  id?: string;
  model?: string;
  choices?: Array<{
    delta?: {
      content?: string;
      reasoning?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** OpenAI 호환 SSE 스트림을 Anthropic SSE 이벤트 스트림으로 변환한다. */
export function openAiStreamToAnthropic(
  stream: ReadableStream<Uint8Array>,
  fallbackModel = ''
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let started = false;
  let finished = false;
  let messageId = toAnthropicId();
  let model = fallbackModel;
  let nextBlockIndex = 0;
  const openTextBlocks = new Map<'text' | 'thinking', number>();
  const openToolBlocks = new Map<number, number>();
  let lastUsage: OpenAiStreamChunk['usage'];

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      const enqueue = (event: Record<string, unknown>) => {
        controller.enqueue(
          encoder.encode(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
        );
      };
      const closeBlock = (index: number) => enqueue({ type: 'content_block_stop', index });

      const ensureStarted = (chunk: OpenAiStreamChunk) => {
        if (started) return;
        started = true;
        messageId = toAnthropicId(chunk.id);
        model = chunk.model ?? fallbackModel;
        enqueue({
          type: 'message_start',
          message: {
            id: messageId,
            type: 'message',
            role: 'assistant',
            model,
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: chunk.usage?.prompt_tokens ?? 0, output_tokens: 0 },
          },
        });
      };

      const closeTextBlocks = () => {
        for (const [kind, index] of openTextBlocks) {
          closeBlock(index);
          openTextBlocks.delete(kind);
        }
      };

      const ensureTextBlock = (kind: 'text' | 'thinking') => {
        if (openTextBlocks.has(kind)) return openTextBlocks.get(kind) as number;
        closeTextBlocks();
        const index = nextBlockIndex++;
        openTextBlocks.set(kind, index);
        enqueue({
          type: 'content_block_start',
          index,
          content_block:
            kind === 'text'
              ? { type: 'text', text: '' }
              : { type: 'thinking', thinking: '', signature: '' },
        });
        return index;
      };

      const ensureToolBlock = (toolIndex: number, callId?: string, name?: string) => {
        const existing = openToolBlocks.get(toolIndex);
        if (existing !== undefined) return existing;
        closeTextBlocks();
        const index = nextBlockIndex++;
        openToolBlocks.set(toolIndex, index);
        enqueue({
          type: 'content_block_start',
          index,
          content_block: {
            type: 'tool_use',
            id: callId ?? `toolu_${index}`,
            name: name ?? '',
            input: {},
          },
        });
        return index;
      };

      const finish = (finishReason?: string | null) => {
        if (finished) return;
        finished = true;
        closeTextBlocks();
        for (const index of [...openToolBlocks.values()].sort((a, b) => a - b)) closeBlock(index);
        openToolBlocks.clear();
        enqueue({
          type: 'message_delta',
          delta: {
            stop_reason: STOP_REASON_MAP[finishReason ?? 'stop'] ?? 'end_turn',
            stop_sequence: null,
          },
          usage: { output_tokens: lastUsage?.completion_tokens ?? 0 },
        });
        enqueue({ type: 'message_stop' });
      };

      const handleChunk = (chunk: OpenAiStreamChunk) => {
        ensureStarted(chunk);
        if (chunk.usage) lastUsage = chunk.usage;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta;
        if (typeof delta?.content === 'string' && delta.content) {
          const index = ensureTextBlock('text');
          enqueue({
            type: 'content_block_delta',
            index,
            delta: { type: 'text_delta', text: delta.content },
          });
        }
        if (typeof delta?.reasoning === 'string' && delta.reasoning) {
          const index = ensureTextBlock('thinking');
          enqueue({
            type: 'content_block_delta',
            index,
            delta: { type: 'thinking_delta', thinking: delta.reasoning },
          });
        }
        for (const call of delta?.tool_calls ?? []) {
          const toolIndex = call.index ?? 0;
          const index = ensureToolBlock(toolIndex, call.id, call.function?.name);
          const fragment = call.function?.arguments;
          if (fragment) {
            enqueue({
              type: 'content_block_delta',
              index,
              delta: { type: 'input_json_delta', partial_json: fragment },
            });
          }
        }
        if (choice?.finish_reason) finish(choice.finish_reason);
      };

      const reader = stream.getReader();
      let buffer = '';
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            try {
              handleChunk(JSON.parse(payload) as OpenAiStreamChunk);
            } catch {
              // 파싱 불가 라인 무시
            }
          }
        }
        if (buffer.trim().startsWith('data:')) {
          try {
            const payload = buffer.trim().slice(5).trim();
            if (payload && payload !== '[DONE]')
              handleChunk(JSON.parse(payload) as OpenAiStreamChunk);
          } catch {}
        }
        if (!started) ensureStarted({});
        finish(null);
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

export const messagesRoute = new Elysia().post(
  '/v1/messages',
  async ({ body, headers, set, request }) => {
    const chatReq = anthropicRequestToChat(body as unknown as AnthropicRequestLike);
    const wantsStream = (body as { stream?: boolean }).stream === true;

    const userApiKey = headers['x-user-api-key'];
    if (userApiKey && typeof userApiKey === 'string' && userApiKey.trim()) {
      const passConfig = {
        apiKey: userApiKey.trim(),
        provider:
          typeof headers['x-user-provider'] === 'string' && headers['x-user-provider'].trim()
            ? headers['x-user-provider'].trim()
            : 'anthropic',
        model:
          typeof headers['x-user-model'] === 'string' && headers['x-user-model'].trim()
            ? headers['x-user-model'].trim()
            : chatReq.model,
        baseUrl:
          typeof headers['x-user-base-url'] === 'string' && headers['x-user-base-url'].trim()
            ? headers['x-user-base-url'].trim()
            : undefined,
      };
      if (wantsStream) {
        const streamResult = await proxyService.chatStreamPassThrough(chatReq, passConfig);
        if ('error' in streamResult) {
          set.status = 503;
          return toAnthropicError(streamResult.error);
        }
        return new Response(openAiStreamToAnthropic(streamResult.stream, chatReq.model ?? ''), {
          headers: {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            Connection: 'keep-alive',
            'X-Accel-Buffering': 'no',
          },
        });
      }
      const result = await proxyService.chatPassThrough(chatReq, passConfig);
      if ('error' in result) {
        set.status = 503;
        return toAnthropicError(result.error);
      }
      return chatResponseToAnthropic(result);
    }

    const opencodeOverride = headers['x-opencode-api-key'];
    const opencodeKey =
      typeof opencodeOverride === 'string' && opencodeOverride.trim()
        ? opencodeOverride.trim()
        : undefined;

    if (wantsStream) {
      const streamResult = await proxyService.chatStream(chatReq, opencodeKey);
      if ('error' in streamResult) {
        set.status = 503;
        return toAnthropicError(streamResult.error);
      }
      return new Response(openAiStreamToAnthropic(streamResult.stream, chatReq.model ?? ''), {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    const result = await proxyService.chat(chatReq, opencodeKey, {
      signal: request.signal,
      deadlineMs: 18_000,
    });
    if ('error' in result) {
      set.status = 503;
      return toAnthropicError(result.error);
    }
    return chatResponseToAnthropic(result);
  },
  {
    body: t.Object({
      model: t.Optional(t.String()),
      system: t.Optional(t.Any()),
      messages: t.Array(t.Object({ role: t.String(), content: t.Optional(t.Any()) })),
      max_tokens: t.Optional(t.Integer({ minimum: 1 })),
      temperature: t.Optional(t.Number()),
      top_p: t.Optional(t.Number()),
      stream: t.Optional(t.Boolean()),
      stop_sequences: t.Optional(t.Array(t.String())),
      tools: t.Optional(t.Array(t.Any())),
      tool_choice: t.Optional(t.Any()),
    }),
    detail: {
      summary: 'Messages (Anthropic)',
      description:
        'Anthropic Claude Messages API 표준 엔드포인트. system/tools/tool_use를 내부 OpenAI 호환 호출로 번역합니다.',
      tags: ['Messages'],
    },
  }
);
