// messages.ts - POST /v1/messages (Anthropic Claude Messages API 표준 번역 게이트웨이)

import { Elysia, t } from 'elysia';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import {
  deriveSessionKeyFromAnthropicRequest,
  normalizeExplicitSessionKey,
} from '../domain/proxy/SessionKey.ts';
import type {
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ChatToolCall,
  ChatUsage,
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
  top_p?: number;
  top_k?: number;
  stop_sequences?: string[] | string;
  stream?: boolean;
  tools?: Array<{ name: string; description?: string; input_schema?: unknown }>;
  tool_choice?: { type?: string; name?: string } | string;
  thinking?: { type?: string; budget_tokens?: number } | string;
  output_config?: { effort?: string } | string;
  metadata?: unknown;
  service_tier?: string;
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

function mapReasoningEffort(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  switch (value.toLowerCase().trim()) {
    case 'none':
    case 'off':
      return 'none';
    case 'minimal':
    case 'low':
      return 'low';
    case 'medium':
      return 'medium';
    case 'high':
      return 'high';
    case 'extra':
      return 'extra';
    case 'max':
      return 'max';
    default:
      return undefined;
  }
}

/**
 * Claude의 adaptive/extended thinking 설정을 OpenAI 호환 reasoning_effort로 보수적으로 변환한다.
 * DeepSeek 등 비-Anthropic 모델이 thinking 전용 파라미터를 몰라 400을 내지 않도록 effort만 전달한다.
 */
function thinkingToReasoningEffort(input: AnthropicRequestLike): string | undefined {
  const outputConfig = input.output_config;
  const effortFromOutput = mapReasoningEffort(
    typeof outputConfig === 'string'
      ? outputConfig
      : outputConfig && typeof outputConfig === 'object'
        ? outputConfig.effort
        : undefined
  );
  const thinking = input.thinking;
  if (thinking === undefined) return effortFromOutput;
  if (typeof thinking === 'string') {
    const normalized = thinking.toLowerCase().trim();
    if (normalized === 'disabled' || normalized === 'none' || normalized === 'off') return 'none';
    const direct = mapReasoningEffort(normalized);
    if (direct) return direct;
    return effortFromOutput ?? 'medium';
  }
  if (thinking && typeof thinking === 'object') {
    const type = typeof thinking.type === 'string' ? thinking.type.toLowerCase().trim() : '';
    if (type === 'disabled' || type === 'none' || type === 'off') return 'none';
    if (type === 'adaptive' || type === 'auto') return effortFromOutput ?? 'medium';
    if (effortFromOutput) return effortFromOutput;
    const budget = thinking.budget_tokens;
    if (typeof budget === 'number' && Number.isFinite(budget)) {
      if (budget <= 2048) return 'low';
      if (budget <= 8192) return 'medium';
      return 'high';
    }
    return 'medium';
  }
  return effortFromOutput;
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
  if (typeof input.top_p === 'number' && Number.isFinite(input.top_p)) {
    request.top_p = Math.max(0, Math.min(1, input.top_p));
  }
  if (input.stop_sequences !== undefined) {
    const stops = Array.isArray(input.stop_sequences)
      ? input.stop_sequences.filter(
          (value): value is string => typeof value === 'string' && value.length > 0
        )
      : typeof input.stop_sequences === 'string' && input.stop_sequences.length > 0
        ? [input.stop_sequences]
        : [];
    if (stops.length > 0) request.stop = stops;
  }
  const reasoningEffort = thinkingToReasoningEffort(input);
  if (reasoningEffort) request.reasoning_effort = reasoningEffort;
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

/** 비-Anthropic 모델의 추론 과정을 Claude thinking 블록으로 돌려줄 때 쓰는 결정적 서명. */
function gatewayThinkingSignature(messageId: string, index: number): string {
  return `sig_gateway_${messageId}_${index}`;
}

/** Anthropic Messages 응답에서 쓰는 usage 형태로 캐시 토큰을 매핑한다. */
function toNonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.round(value));
}

function readCacheTokenCounts(usage?: Partial<ChatUsage> | null): {
  cached: number;
  creation: number;
} {
  const record = (usage ?? {}) as Record<string, unknown>;
  const details = record.prompt_tokens_details;
  const detailsCached =
    details && typeof details === 'object' && !Array.isArray(details)
      ? toNonNegativeInt((details as Record<string, unknown>).cached_tokens)
      : undefined;
  const cachedValues = [
    detailsCached,
    toNonNegativeInt(record.prompt_cache_hit_tokens),
    toNonNegativeInt(record.cached_tokens),
    toNonNegativeInt(record.cache_read_input_tokens),
  ].filter((value): value is number => value !== undefined);
  const creationValues = [
    toNonNegativeInt(record.cache_creation_input_tokens),
    toNonNegativeInt(record.cache_creation_tokens),
  ].filter((value): value is number => value !== undefined);
  return {
    cached: cachedValues.length > 0 ? Math.max(...cachedValues) : 0,
    creation: creationValues.length > 0 ? Math.max(...creationValues) : 0,
  };
}

interface AnthropicUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

/**
 * OpenAI/DeepSeek usage를 Anthropic usage로 매핑한다.
 * prompt_tokens는 캐시 히트/생성 토큰을 포함하므로 input_tokens에서 제외한다.
 */
function mapUsageToAnthropic(
  usage?: Partial<ChatUsage> | null,
  includeOutput = true
): AnthropicUsage {
  const promptTokens = toNonNegativeInt(usage?.prompt_tokens) ?? 0;
  const completionTokens = toNonNegativeInt(usage?.completion_tokens) ?? 0;
  const { cached, creation } = readCacheTokenCounts(usage);
  const mapped: AnthropicUsage = {
    input_tokens: Math.max(0, promptTokens - cached - creation),
    output_tokens: includeOutput ? completionTokens : 0,
  };
  if (cached > 0 || creation > 0) {
    mapped.cache_read_input_tokens = cached;
    mapped.cache_creation_input_tokens = creation;
  }
  return mapped;
}

/** 내부 ChatResponse를 Anthropic Messages 응답으로 변환한다. */
export function chatResponseToAnthropic(res: ChatResponse) {
  const message = res.choices[0]?.message;
  const content: Array<Record<string, unknown>> = [];
  const reasoning =
    typeof message?.reasoning_content === 'string' && message.reasoning_content
      ? message.reasoning_content
      : typeof message?.reasoning === 'string' && message.reasoning
        ? message.reasoning
        : '';
  if (reasoning) {
    content.push({
      type: 'thinking',
      thinking: reasoning,
      signature: gatewayThinkingSignature(toAnthropicId(res.id), 0),
    });
  }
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
    usage: mapUsageToAnthropic(res.usage),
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
      reasoning_content?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: Partial<ChatUsage>;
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
  let lastUsage: Partial<ChatUsage> | undefined;
  let pendingFinishReason: string | null | undefined;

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
            usage: mapUsageToAnthropic(chunk.usage, false),
          },
        });
      };

      const closeTextBlocks = () => {
        for (const [kind, index] of [...openTextBlocks]) {
          if (kind === 'thinking') {
            enqueue({
              type: 'content_block_delta',
              index,
              delta: {
                type: 'signature_delta',
                signature: gatewayThinkingSignature(messageId, index),
              },
            });
          }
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
        const finalUsage = mapUsageToAnthropic(lastUsage, false);
        const usage: Record<string, number> = {};
        if (typeof lastUsage?.prompt_tokens === 'number') {
          usage.input_tokens = finalUsage.input_tokens;
        }
        if (finalUsage.cache_read_input_tokens !== undefined) {
          usage.cache_read_input_tokens = finalUsage.cache_read_input_tokens;
        }
        if (finalUsage.cache_creation_input_tokens !== undefined) {
          usage.cache_creation_input_tokens = finalUsage.cache_creation_input_tokens;
        }
        usage.output_tokens = toNonNegativeInt(lastUsage?.completion_tokens) ?? 0;
        enqueue({
          type: 'message_delta',
          delta: {
            stop_reason: STOP_REASON_MAP[finishReason ?? 'stop'] ?? 'end_turn',
            stop_sequence: null,
          },
          usage,
        });
        enqueue({ type: 'message_stop' });
      };

      const handleChunk = (chunk: OpenAiStreamChunk) => {
        ensureStarted(chunk);
        if (chunk.usage) lastUsage = chunk.usage;
        const choice = chunk.choices?.[0];
        const delta = choice?.delta;
        const reasoningDelta =
          typeof delta?.reasoning_content === 'string' && delta.reasoning_content
            ? delta.reasoning_content
            : typeof delta?.reasoning === 'string' && delta.reasoning
              ? delta.reasoning
              : '';
        if (reasoningDelta) {
          const index = ensureTextBlock('thinking');
          enqueue({
            type: 'content_block_delta',
            index,
            delta: { type: 'thinking_delta', thinking: reasoningDelta },
          });
        }
        if (typeof delta?.content === 'string' && delta.content) {
          const index = ensureTextBlock('text');
          enqueue({
            type: 'content_block_delta',
            index,
            delta: { type: 'text_delta', text: delta.content },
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
        if (choice?.finish_reason) pendingFinishReason = choice.finish_reason;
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
        finish(pendingFinishReason ?? null);
        controller.close();
      } catch (err) {
        controller.error(err);
      }
    },
  });
}

/**
 * Claude Code가 호출하는 /v1/messages/count_tokens용 로컬 추정기.
 * 정확한 토크나이저 대신 문자 수 기반 보수적 추정으로 외부 의존 없이 응답한다.
 */
export function estimateAnthropicInputTokens(input: AnthropicRequestLike): number {
  const chunks: string[] = [];
  const push = (value: string) => {
    if (value) chunks.push(value);
  };

  if (typeof input.system === 'string') {
    push(input.system);
  } else if (Array.isArray(input.system)) {
    for (const block of input.system) push(blockText(block));
  }

  let imageCount = 0;
  for (const msg of input.messages ?? []) {
    if (typeof msg.content === 'string') {
      push(msg.content);
      continue;
    }
    if (!Array.isArray(msg.content)) continue;
    for (const block of msg.content) {
      if (!block || typeof block !== 'object') continue;
      if (block.type === 'text') {
        push(blockText(block));
      } else if (block.type === 'image') {
        imageCount += 1;
        push('image');
      } else if (block.type === 'tool_use') {
        push(typeof block.name === 'string' ? block.name : '');
        push(JSON.stringify(block.input ?? {}));
      } else if (block.type === 'tool_result') {
        push(flattenToolResultContent(block.content));
      } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
        push(block.thinking);
      }
    }
  }

  if (Array.isArray(input.tools)) push(JSON.stringify(input.tools));
  if (input.tool_choice !== undefined) push(JSON.stringify(input.tool_choice));
  if (input.thinking !== undefined) push(JSON.stringify(input.thinking));

  const text = chunks.join('\n');
  let cjkChars = 0;
  let otherChars = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x2e80) cjkChars += 1;
    else otherChars += 1;
  }
  const messageOverhead = (input.messages?.length ?? 0) * 4;
  const toolOverhead = Array.isArray(input.tools) ? input.tools.length * 8 : 0;
  const imageTokens = imageCount * 1000;
  return Math.max(
    1,
    Math.ceil(cjkChars + otherChars / 4) + messageOverhead + toolOverhead + imageTokens
  );
}

export const messagesRoute = new Elysia()
  .post(
    '/v1/messages/count_tokens',
    ({ body }) => ({
      input_tokens: estimateAnthropicInputTokens(body as unknown as AnthropicRequestLike),
    }),
    {
      body: t.Object({
        model: t.Optional(t.String()),
        system: t.Optional(t.Any()),
        messages: t.Array(t.Object({ role: t.String(), content: t.Optional(t.Any()) })),
        tools: t.Optional(t.Array(t.Any())),
        tool_choice: t.Optional(t.Any()),
        thinking: t.Optional(t.Any()),
        output_config: t.Optional(t.Any()),
        max_tokens: t.Optional(t.Integer({ minimum: 1 })),
      }),
      detail: {
        summary: 'Count tokens (Anthropic)',
        description:
          'Claude Code 호환용 토큰 수 추정 엔드포인트. 요청 메시지/시스템/도구 정의를 로컬에서 추정합니다.',
        tags: ['Messages'],
      },
    }
  )
  .post(
    '/v1/messages',
    async ({ body, headers, set, request }) => {
      const chatReq = anthropicRequestToChat(body as unknown as AnthropicRequestLike);
      const wantsStream = (body as { stream?: boolean }).stream === true;
      const explicitSessionKey =
        normalizeExplicitSessionKey(headers['x-session-id']) ??
        normalizeExplicitSessionKey(headers['x-conversation-id']) ??
        normalizeExplicitSessionKey(headers['x-claude-code-session-id']);
      const sessionKey =
        explicitSessionKey ??
        deriveSessionKeyFromAnthropicRequest(body as unknown as AnthropicRequestLike);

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
        const streamResult = await proxyService.chatStream(chatReq, opencodeKey, { sessionKey });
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
        sessionKey,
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
        top_k: t.Optional(t.Number()),
        stream: t.Optional(t.Boolean()),
        stop_sequences: t.Optional(t.Array(t.String())),
        tools: t.Optional(t.Array(t.Any())),
        tool_choice: t.Optional(t.Any()),
        metadata: t.Optional(t.Any()),
        thinking: t.Optional(t.Any()),
        output_config: t.Optional(t.Any()),
        service_tier: t.Optional(t.String()),
        context_management: t.Optional(t.Any()),
      }),
      detail: {
        summary: 'Messages (Anthropic)',
        description:
          'Anthropic Claude Messages API 표준 엔드포인트. system/tools/tool_use를 내부 OpenAI 호환 호출로 번역합니다.',
        tags: ['Messages'],
      },
    }
  );
