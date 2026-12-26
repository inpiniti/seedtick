// OpenAICompatAdapter.ts - OpenAI 호환 제공사 어댑터 (Cline, Kilo, OpenRouter)

import { readResetAtHeader } from '../../key-rotator/ResetAtParser.ts';
import type {
  ChatRequest,
  ChatResponse,
  ChatToolCall,
  ChatUsage,
  ProviderConfig,
} from '../../types.ts';
import type { ILLMAdapter } from './ILLMAdapter.ts';

/** 문자열(JSON이거나 문장 속에 묻힌 JSON 포함)을 객체로 풀어 본다. */
function parseEmbeddedJsonObject(text: string): Record<string, unknown> | null {
  const candidates = [text];
  const braceAt = text.indexOf('{');
  if (braceAt > 0) candidates.push(text.slice(braceAt));
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 다음 후보를 시도한다.
    }
  }
  return null;
}

/**
 * 중첩 JSON 에러 본문에서 가장 읽을 수 있는 메시지를 꺼낸다.
 * Cline은 OpenRouter 에러를 문자열로 감싸 500으로 돌려주므로 원본 그대로는
 * 이스케이프된 JSON 덩어리가 돼 "Provider returned error" 같은 무의미한 문구만 남는다.
 * error.metadata.raw가 있으면 그 실제 업스트림 메시지를 우선한다.
 */
function findNestedRawMessage(value: unknown, depth: number): string | null {
  if (depth > 4) return null;
  if (typeof value === 'string') {
    const parsed = parseEmbeddedJsonObject(value);
    return parsed ? findNestedRawMessage(parsed, depth + 1) : null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const error = record.error as Record<string, unknown> | undefined;
  const raw = (error?.metadata as Record<string, unknown> | undefined)?.raw;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (typeof error?.message === 'string') return findNestedRawMessage(error.message, depth + 1);
  if (typeof record.error === 'string') return findNestedRawMessage(record.error, depth + 1);
  return null;
}

/** 중첩 JSON 에러에서 실제 업스트림 HTTP 코드(429 등)를 찾는다. */
function findNestedErrorCode(value: unknown, depth: number): number | null {
  if (depth > 4) return null;
  if (typeof value === 'string') {
    const parsed = parseEmbeddedJsonObject(value);
    return parsed ? findNestedErrorCode(parsed, depth + 1) : null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const error = record.error as Record<string, unknown> | undefined;
  if (typeof error?.code === 'number' && error.code >= 400 && error.code < 600) return error.code;
  if (typeof error?.message === 'string') return findNestedErrorCode(error.message, depth + 1);
  if (typeof record.error === 'string') return findNestedErrorCode(record.error, depth + 1);
  return null;
}

/** 제공사 에러 본문을 UI/로그에 쓸 읽을 수 있는 한 줄 메시지로 요약한다. */
function summarizeProviderError(
  errorBody: string,
  fallbackStatus: number
): { message: string; status: number } {
  const rawMessage = findNestedRawMessage(errorBody, 0);
  if (rawMessage) {
    return { message: rawMessage, status: findNestedErrorCode(errorBody, 0) ?? fallbackStatus };
  }
  const parsed = parseEmbeddedJsonObject(errorBody);
  const error = parsed?.error as Record<string, unknown> | string | undefined;
  const plain =
    typeof error === 'string'
      ? error
      : typeof error?.message === 'string'
        ? error.message
        : typeof parsed?.message === 'string'
          ? parsed.message
          : null;
  // 평문 메시지가 있으면 이스케이프된 JSON 덩어리 대신 그 문구를 쓴다.
  // 단, 본문이 JSON이 아니면 원본(예: HTML 에러 페이지)을 그대로 유지한다.
  return {
    message: plain ?? errorBody,
    status: findNestedErrorCode(errorBody, 0) ?? fallbackStatus,
  };
}

function normalizeReasoningEffort(effort?: string): string | null {
  if (!effort) return null;
  const lower = effort.toLowerCase().trim();
  // 'none'은 끄라는 명시적 지시이므로 버리지 않고 상위 API로 그대로 전달한다.
  if (lower === 'none' || lower === 'off' || lower === '기본' || lower === '끄기') return 'none';
  if (lower === 'low' || lower === '낮음') return 'low';
  if (lower === 'medium' || lower === '중간') return 'medium';
  if (lower === 'high' || lower === '높음') return 'high';
  if (lower === 'extra' || lower === '엑스트라') return 'extra';
  if (lower === 'max' || lower === '최대') return 'max';
  return lower;
}

/**
 * 출력 토큰 제한 필드 조합. 기본값 'both'는 종전 동작(max_tokens 센티널 +
 * max_completion_tokens 실제 요청값)이며, 엄격한 업스트림이 두 필드 동시 전송을
 * 거부하면 'max_tokens', 이어서 'max_completion_tokens' 단일 필드로 재시도한다.
 */
type OutputLimitMode = 'both' | 'max_tokens' | 'max_completion_tokens';

const OUTPUT_LIMIT_MODES: OutputLimitMode[] = ['both', 'max_tokens', 'max_completion_tokens'];

/**
 * 업스트림이 출력 제한 필드 조합을 거부했는지 판정한다.
 * SandBase/OpenAI 계열은 "max_completion_tokens and max_tokens disagree. Send only
 * one output limit."를, 반대 케이스는 "max_tokens is not supported" 류를 돌려준다.
 */
function shouldRetryWithNextOutputLimit(errorBody: string): boolean {
  if (!errorBody) return false;
  const mentionsBoth =
    errorBody.includes('max_completion_tokens') && errorBody.includes('max_tokens');
  if (mentionsBoth && /disagree|only one output limit/i.test(errorBody)) return true;
  return (
    /(max_tokens|max_completion_tokens)[^.\n]{0,80}(not supported|unsupported|unrecognized|unknown|invalid)/i.test(
      errorBody
    ) ||
    /(not supported|unsupported|unrecognized|unknown parameter)[^.\n]{0,80}(max_tokens|max_completion_tokens)/i.test(
      errorBody
    )
  );
}

function isStreamOptionsRejected(errorBody: string): boolean {
  return /stream_options|include_usage/i.test(errorBody);
}

/**
 * 업스트림이 reasoning 파라미터를 거부했는지 판정한다.
 * SandBase 등 일부 제공사는 `reasoning`/`reasoning_effort`를 모르는 필드로 보고
 * "Validation: Unsupported parameter(s): `reasoning`" 400을 돌려준다.
 * 키를 바꿔도 결과가 같으므로 추론 필드를 제거하고 한 번만 재시도한다.
 */
function isReasoningParamRejected(errorBody: string): boolean {
  if (!errorBody) return false;
  const rejectedBeforeParam =
    /(unsupported|unknown|unrecognized|invalid|not supported)[^.\n]{0,60}reasoning/i;
  const rejectedAfterParam =
    /reasoning[^.\n]{0,40}(unsupported|not supported|unknown field|unrecognized)/i;
  return rejectedBeforeParam.test(errorBody) || rejectedAfterParam.test(errorBody);
}

function readRoundedTokenCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.max(0, Math.round(value));
}

function maxTokenCount(values: Array<number | undefined>): number | undefined {
  const present = values.filter((value): value is number => value !== undefined);
  return present.length > 0 ? Math.max(...present) : undefined;
}

/**
 * OpenAI 호환 usage의 캐시 토큰 필드를 정규화한다.
 * - OpenAI: prompt_tokens_details.cached_tokens
 * - DeepSeek: prompt_cache_hit_tokens / prompt_cache_miss_tokens
 * - Anthropic 호환 응답: cache_read_input_tokens / cache_creation_input_tokens
 */
export function normalizeOpenAiCompatUsage(usageRaw: Record<string, unknown>): ChatUsage {
  const promptTokens = readRoundedTokenCount(usageRaw.prompt_tokens) ?? 0;
  const completionTokens = readRoundedTokenCount(usageRaw.completion_tokens) ?? 0;
  const totalTokens = readRoundedTokenCount(usageRaw.total_tokens) ?? 0;
  const details = usageRaw.prompt_tokens_details;
  const detailsCached =
    details && typeof details === 'object' && !Array.isArray(details)
      ? readRoundedTokenCount((details as Record<string, unknown>).cached_tokens)
      : undefined;
  const deepseekHit = readRoundedTokenCount(usageRaw.prompt_cache_hit_tokens);
  const cachedTokens = maxTokenCount([
    detailsCached,
    deepseekHit,
    readRoundedTokenCount(usageRaw.cached_tokens),
    readRoundedTokenCount(usageRaw.cache_read_input_tokens),
  ]);
  const cacheCreationTokens = maxTokenCount([
    readRoundedTokenCount(usageRaw.cache_creation_input_tokens),
    readRoundedTokenCount(usageRaw.cache_creation_tokens),
  ]);
  const cacheMissTokens = readRoundedTokenCount(usageRaw.prompt_cache_miss_tokens);

  const usage: ChatUsage = {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: totalTokens,
  };
  if (cachedTokens !== undefined && cachedTokens > 0) {
    usage.cached_tokens = cachedTokens;
    usage.prompt_tokens_details = { cached_tokens: cachedTokens };
    usage.cache_read_input_tokens = cachedTokens;
  }
  if (deepseekHit !== undefined && deepseekHit > 0) {
    usage.prompt_cache_hit_tokens = deepseekHit;
  }
  if (cacheMissTokens !== undefined) {
    usage.prompt_cache_miss_tokens = cacheMissTokens;
  }
  if (cacheCreationTokens !== undefined && cacheCreationTokens > 0) {
    usage.cache_creation_tokens = cacheCreationTokens;
    usage.cache_creation_input_tokens = cacheCreationTokens;
  }
  return usage;
}

export class OpenAICompatAdapter implements ILLMAdapter {
  private readonly config: ProviderConfig;

  constructor(config: ProviderConfig) {
    this.config = config;
  }

  private buildRequestBody(
    request: ChatRequest,
    modelId: string,
    isStream: boolean,
    outputLimitMode: OutputLimitMode = 'both',
    includeStreamUsage = true,
    includeReasoning = true
  ) {
    const requestedOutputTokens = request.max_tokens ?? 32768;
    const normalizedEffort = normalizeReasoningEffort(request.reasoning_effort);

    const body: Record<string, unknown> = {
      model: modelId,
      messages: request.messages,
      temperature: request.temperature ?? 0.7,
      stream: isStream,
    };
    if (isStream && includeStreamUsage) {
      // 스트리밍 응답에서도 최종 usage(캐시 히트 토큰 포함)를 받기 위한 표준 옵션.
      body.stream_options = { include_usage: true };
    }

    if (typeof request.top_p === 'number') {
      body.top_p = request.top_p;
    }
    if (request.stop !== undefined) {
      const hasStop = Array.isArray(request.stop)
        ? request.stop.some((value) => typeof value === 'string' && value.length > 0)
        : request.stop.length > 0;
      if (hasStop) body.stop = request.stop;
    }

    // 출력 제한 필드. 'both'는 종전 조합(센티널 max_tokens + 실제 요청값
    // max_completion_tokens)이고, 거부 시 단일 필드로 재시도한다.
    if (outputLimitMode === 'both') {
      body.max_tokens = 32768;
      body.max_completion_tokens = requestedOutputTokens;
    } else if (outputLimitMode === 'max_tokens') {
      body.max_tokens = requestedOutputTokens;
    } else {
      body.max_completion_tokens = requestedOutputTokens;
    }

    if (normalizedEffort && includeReasoning) {
      body.reasoning = { effort: normalizedEffort };
      body.reasoning_effort = normalizedEffort;
    }

    if (request.data_collection) {
      body.data_collection = request.data_collection;
    }
    if (request.zdr !== undefined) {
      body.zdr = request.zdr;
    }

    // 도구 호출(에이전트 모드) 요청은 정규화하지 않고 그대로 전달한다.
    // 제공사별 확장 필드가 있어도 그대로 보내야 tool call이 깨지지 않는다.
    if (request.tools?.length) {
      body.tools = request.tools;
    }
    if (request.tool_choice !== undefined) {
      body.tool_choice = request.tool_choice;
    }

    // 구조화 출력은 클라이언트가 명시한 경우에만 그대로 전달한다.
    // (모델이 response_format을 지원하지 않으면 upstream이 400을 반환하므로 게이트웨이가 강제하지 않는다.)
    if (request.response_format !== undefined) {
      body.response_format = request.response_format;
    }

    return body;
  }

  async call(
    request: ChatRequest,
    modelId: string,
    apiKey: string,
    timeoutMs = 120_000,
    signal?: AbortSignal
  ): Promise<{
    ok: boolean;
    status: number;
    response?: ChatResponse;
    errorBody: string;
    resetAt?: string | null;
  }> {
    const headers: Record<string, string> = {
      ...(this.config.keyHeaderName
        ? { [this.config.keyHeaderName]: apiKey }
        : { Authorization: `Bearer ${apiKey}` }),
      'Content-Type': 'application/json',
      ...this.config.defaultHeaders,
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = (): void => controller.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) controller.abort(signal.reason);
      else signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      // 출력 제한 필드 조합을 거부하는 엄격한 업스트림(SandBase/OpenAI 계열)에서는
      // 단일 필드 조합으로 재시도한다. 검증 실패(400)는 과금되지 않으므로 안전하다.
      let response: Response | null = null;
      let responseText = '';
      let rawData: Record<string, unknown> = {};
      let accepted = false;
      // reasoning 파라미터를 모르는 제공사(SandBase 등)는 400을 돌려주므로
      // 추론 필드를 제거하고 한 번만 처음부터 재시도한다.
      const hasReasoningParam = Boolean(normalizeReasoningEffort(request.reasoning_effort));
      let includeReasoning = true;

      for (let modeIndex = 0; modeIndex < OUTPUT_LIMIT_MODES.length; modeIndex++) {
        const mode = OUTPUT_LIMIT_MODES[modeIndex];
        const body = this.buildRequestBody(request, modelId, false, mode, true, includeReasoning);
        const attemptResponse = await fetch(this.config.baseUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        response = attemptResponse;
        responseText = await attemptResponse.text();

        if (!attemptResponse.ok) {
          // Cline처럼 업스트림 429를 500으로 감싸는 제공사는 중첩 에러를 풀어 상태를 복원한다.
          const summarized = summarizeProviderError(responseText, attemptResponse.status);
          if (
            includeReasoning &&
            hasReasoningParam &&
            isReasoningParamRejected(summarized.message)
          ) {
            console.info('[OpenAICompatAdapter] reasoning 파라미터 거부 → 추론 필드 없이 재시도');
            includeReasoning = false;
            // for-loop 증감식이 0이 되도록 되돌려 출력 제한 'both' 모드부터 다시 시도한다.
            modeIndex = -1;
            continue;
          }
          const hasNextMode = modeIndex < OUTPUT_LIMIT_MODES.length - 1;
          if (hasNextMode && shouldRetryWithNextOutputLimit(summarized.message)) {
            console.info(
              `[OpenAICompatAdapter] 출력 제한 필드 조합 거부 → ${OUTPUT_LIMIT_MODES[modeIndex + 1]} 단일 필드로 재시도`
            );
            continue;
          }
          return {
            ok: false,
            status: summarized.status,
            errorBody: summarized.message,
            resetAt: readResetAtHeader(attemptResponse.headers),
          };
        }

        try {
          rawData = JSON.parse(responseText);
        } catch {
          return {
            ok: false,
            status: 502,
            errorBody: `Invalid JSON response: ${responseText.slice(0, 200)}`,
          };
        }

        // 0) Cline 등 일부 제공자가 {"data": {"choices": [...]}} 형태로 감싸서 반환한 경우 언래핑
        if (
          rawData.data &&
          typeof rawData.data === 'object' &&
          !Array.isArray(rawData.data) &&
          ('choices' in (rawData.data as Record<string, unknown>) ||
            'error' in (rawData.data as Record<string, unknown>))
        ) {
          rawData = rawData.data as Record<string, unknown>;
        }

        // OpenRouter 등 상위 제공자가 HTTP 200 안에 error 객체를 반환하는 경우 방어
        if (rawData.error && typeof rawData.error === 'object') {
          const errObj = rawData.error as Record<string, unknown>;
          const errCode = typeof errObj.code === 'number' ? errObj.code : 503;
          const errMsg = typeof errObj.message === 'string' ? errObj.message : responseText;
          const summarized = summarizeProviderError(errMsg, errCode);
          const hasNextMode = modeIndex < OUTPUT_LIMIT_MODES.length - 1;
          if (hasNextMode && shouldRetryWithNextOutputLimit(summarized.message)) {
            console.info(
              `[OpenAICompatAdapter] 출력 제한 필드 조합 거부 → ${OUTPUT_LIMIT_MODES[modeIndex + 1]} 단일 필드로 재시도`
            );
            continue;
          }
          return {
            ok: false,
            status: summarized.status,
            errorBody: summarized.message,
            resetAt: readResetAtHeader(attemptResponse.headers),
          };
        }

        accepted = true;
        break;
      }

      if (!accepted || !response) {
        return {
          ok: false,
          status: 0,
          errorBody: 'No response from provider after output-limit retries',
        };
      }

      // OpenAI 규격 안전 정규화
      const choicesRaw = Array.isArray(rawData.choices) ? rawData.choices : [];
      const choices = choicesRaw.map((c: Record<string, unknown>, i: number) => {
        const msg = (c?.message as Record<string, unknown>) ?? {};
        // 영어 reasoning 사고 과정을 content로 덮어쓰면 200 Success로 위장된 오염 응답이 된다.
        // 빈 content는 아래 검증에서 실패로 처리해 다음 키/모델로 폴백한다.
        const content = typeof msg.content === 'string' ? msg.content : '';
        // tool_calls만 있고 content가 빈 응답은 정상적인 tool call이다.
        // 기존 정규화는 이를 버려 422로 오분류했으므로 그대로 보존한다.
        const toolCalls = Array.isArray(msg.tool_calls)
          ? (msg.tool_calls as ChatToolCall[])
          : undefined;
        const refusal = typeof msg.refusal === 'string' ? msg.refusal : undefined;
        const reasoningContent =
          typeof msg.reasoning_content === 'string'
            ? msg.reasoning_content
            : typeof msg.reasoning === 'string'
              ? msg.reasoning
              : undefined;
        return {
          index: typeof c?.index === 'number' ? c.index : i,
          message: {
            role: (msg.role as 'system' | 'user' | 'assistant' | 'tool') || 'assistant',
            content,
            ...(toolCalls?.length ? { tool_calls: toolCalls } : {}),
            ...(typeof msg.tool_call_id === 'string' ? { tool_call_id: msg.tool_call_id } : {}),
            ...(refusal !== undefined ? { refusal } : {}),
            ...(reasoningContent ? { reasoning_content: reasoningContent } : {}),
          },
          finish_reason: (typeof c?.finish_reason === 'string' && c.finish_reason
            ? c.finish_reason
            : toolCalls?.length
              ? 'tool_calls'
              : 'stop') as ChatResponse['choices'][number]['finish_reason'],
        };
      });

      const usageRaw = (rawData.usage as Record<string, unknown>) ?? {};
      const usage = normalizeOpenAiCompatUsage(usageRaw);

      // choices가 비어있거나 content도 tool_calls도 없으면 모델 오류로 처리 → 다음 키/모델로 폴백
      const hasValidContent = choices.some(
        (c) => c.message.content.trim().length > 0 || (c.message.tool_calls?.length ?? 0) > 0
      );
      if (choices.length === 0 || !hasValidContent) {
        // 추론이 출력 예산을 소진한 경우는 서버 장애가 아니라 모델 스펙/토큰 예산 문제다.
        // 422로 별도 분류해 남은 키를 낭비하지 않고 즉시 다음 모델로 전환한다.
        return {
          ok: false,
          status: 422,
          errorBody: `Empty choices or empty content in response (reasoning_exhausted: model consumed output tokens during reasoning): ${responseText.slice(0, 200)}`,
        };
      }

      const normalizedResponse: ChatResponse = {
        id: (rawData.id as string) || `chatcmpl-${Date.now()}`,
        object: 'chat.completion',
        model: modelId,
        choices,
        usage,
      };

      return {
        ok: true,
        status: response.status,
        response: normalizedResponse,
        errorBody: '',
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Network error';
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        errorBody: isTimeout ? `Timeout after ${timeoutMs}ms` : message,
      };
    } finally {
      clearTimeout(timeoutId);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  async callStream(
    request: ChatRequest,
    modelId: string,
    apiKey: string,
    timeoutMs = 120_000
  ): Promise<{
    ok: boolean;
    status: number;
    stream?: ReadableStream<Uint8Array>;
    errorBody: string;
    resetAt?: string | null;
  }> {
    const headers: Record<string, string> = {
      ...(this.config.keyHeaderName
        ? { [this.config.keyHeaderName]: apiKey }
        : { Authorization: `Bearer ${apiKey}` }),
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...this.config.defaultHeaders,
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      // call()와 동일하게 출력 제한 필드 조합 거부 시 단일 필드로 재시도한다.
      // stream_options를 모르는 엄격한 업스트림은 같은 모드에서 옵션 없이 1회 재시도한다.
      let response: Response | null = null;
      const hasReasoningParam = Boolean(normalizeReasoningEffort(request.reasoning_effort));
      let includeReasoning = true;

      outer: for (let modeIndex = 0; modeIndex < OUTPUT_LIMIT_MODES.length; modeIndex++) {
        const mode = OUTPUT_LIMIT_MODES[modeIndex];
        let includeStreamUsage = true;
        while (true) {
          const body = this.buildRequestBody(
            request,
            modelId,
            true,
            mode,
            includeStreamUsage,
            includeReasoning
          );
          const attemptResponse = await fetch(this.config.baseUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          if (!attemptResponse.ok) {
            const errorBody = await attemptResponse.text();
            const summarized = summarizeProviderError(errorBody, attemptResponse.status);
            if (
              includeReasoning &&
              hasReasoningParam &&
              isReasoningParamRejected(summarized.message)
            ) {
              console.info('[OpenAICompatAdapter] reasoning 파라미터 거부 → 추론 필드 없이 재시도');
              includeReasoning = false;
              // outer for-loop 증감식이 0이 되도록 되돌려 'both' 모드부터 다시 시도한다.
              modeIndex = -1;
              continue outer;
            }
            if (includeStreamUsage && isStreamOptionsRejected(summarized.message)) {
              console.info(
                '[OpenAICompatAdapter] 스트리밍 usage 옵션 거부 → stream_options 없이 재시도'
              );
              includeStreamUsage = false;
              continue;
            }
            const hasNextMode = modeIndex < OUTPUT_LIMIT_MODES.length - 1;
            if (hasNextMode && shouldRetryWithNextOutputLimit(summarized.message)) {
              console.info(
                `[OpenAICompatAdapter] 출력 제한 필드 조합 거부 → ${OUTPUT_LIMIT_MODES[modeIndex + 1]} 단일 필드로 재시도`
              );
              continue outer;
            }
            return {
              ok: false,
              status: summarized.status,
              errorBody: summarized.message,
              resetAt: readResetAtHeader(attemptResponse.headers),
            };
          }

          response = attemptResponse;
          break outer;
        }
      }

      clearTimeout(timeoutId);

      if (!response) {
        return {
          ok: false,
          status: 0,
          errorBody: 'No response from provider after output-limit retries',
        };
      }

      if (!response.body) {
        return {
          ok: false,
          status: 500,
          errorBody: 'No response body received from provider',
        };
      }

      // 첫 번째 실제 SSE 이벤트 사전 검증 (Peek & Validate)
      // opencode-shim 등은 콜드 스타트 중 `: ping\n\n` 하트비트 주석을 먼저 보낼 수 있으므로
      // 주석 라인만 온 청크는 건너뛰고 실제 data/에러 이벤트가 올 때까지 남은 타임아웃 예산 안에서 읽는다.
      const reader = response.body.getReader();
      const firstChunkTimeoutMs = 60_000;
      const peekDeadline = Date.now() + firstChunkTimeoutMs;
      const decoder = new TextDecoder();

      let firstChunkValue: Uint8Array | undefined;
      let firstChunkText = '';

      while (true) {
        const remainingMs = peekDeadline - Date.now();
        if (remainingMs <= 0) {
          try {
            await reader.cancel('First token timeout');
          } catch {}
          return {
            ok: false,
            status: 408,
            errorBody: `First token timeout after ${firstChunkTimeoutMs}ms (model hung/cold)`,
          };
        }

        let firstChunkTimer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<{ done: true; value: undefined; timedOut: true }>(
          (resolve) => {
            firstChunkTimer = setTimeout(
              () => resolve({ done: true, value: undefined, timedOut: true }),
              remainingMs
            );
          }
        );

        const readPromise = reader.read().then((res) => ({ ...res, timedOut: false }));
        const firstResult = await Promise.race([readPromise, timeoutPromise]);
        clearTimeout(firstChunkTimer);

        if (firstResult.timedOut) {
          try {
            await reader.cancel('First token timeout');
          } catch {}
          return {
            ok: false,
            status: 408,
            errorBody: `First token timeout after ${firstChunkTimeoutMs}ms (model hung/cold)`,
          };
        }

        if (firstResult.done) {
          try {
            await reader.cancel('Empty stream');
          } catch {}
          return {
            ok: false,
            status: 502,
            errorBody: 'Empty stream received from provider (0 bytes before stream completion)',
          };
        }

        if (!firstResult.value || firstResult.value.byteLength === 0) {
          continue;
        }

        const chunkText = decoder.decode(firstResult.value, { stream: true });
        const hasNonCommentContent = chunkText.split(/\r?\n/).some((line) => {
          const trimmed = line.trim();
          return trimmed.length > 0 && !trimmed.startsWith(':');
        });
        if (!hasNonCommentContent) {
          continue;
        }

        firstChunkValue = firstResult.value;
        firstChunkText = chunkText;
        break;
      }

      const nonCommentText = firstChunkText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith(':'))
        .join('\n');

      let isStreamError = false;
      let errorStatus = 500;
      let errorMessage = '';

      if (nonCommentText.includes('"error":') || nonCommentText.includes('"error" :')) {
        isStreamError = true;
        errorMessage = nonCommentText;
        if (
          nonCommentText.includes('429') ||
          nonCommentText.includes('rate-limited') ||
          nonCommentText.includes('RateLimit') ||
          nonCommentText.includes('quota') ||
          // OpenCode/free 티어 한도 에러는 위 키워드에 하나도 걸리지 않아 500으로 오분류됐다.
          nonCommentText.includes('FreeUsageLimitError') ||
          nonCommentText.includes('Free usage limit reached') ||
          nonCommentText.includes('provider.free-limit') ||
          nonCommentText.includes('BudgetLimitError') ||
          nonCommentText.includes('GoUsageLimitError')
        ) {
          errorStatus = 429;
        } else if (
          /workspace access denied|"status"\s*:\s*403|\b403\b|forbidden/i.test(nonCommentText)
        ) {
          errorStatus = 403;
        } else if (
          /unauthorized|"status"\s*:\s*401|\b401\b|invalid.?api.?key|api_key_expired/i.test(
            nonCommentText
          )
        ) {
          errorStatus = 401;
        } else if (
          /\bprovider\.no-route\b|model (?:is )?unavailable|model_not_found/i.test(nonCommentText)
        ) {
          // provider.no-route (Model unavailable: opencode/...) 도 모델 비가용으로 분류한다.
          errorStatus = 502;
        } else if (
          nonCommentText.includes('503') ||
          nonCommentText.includes('overloaded') ||
          nonCommentText.includes('temporarily unavailable')
        ) {
          errorStatus = 503;
        } else if (nonCommentText.includes('stream_initialization_failed')) {
          errorStatus = nonCommentText.includes('429') ? 429 : 502;
        }
      } else if (nonCommentText === 'data: [DONE]' || nonCommentText === '[DONE]') {
        isStreamError = true;
        errorStatus = 502;
        errorMessage = 'Provider sent immediate [DONE] without any completion tokens';
      }

      if (isStreamError) {
        try {
          await reader.cancel('Stream initialization error');
        } catch {}
        return {
          ok: false,
          status: errorStatus,
          errorBody: errorMessage,
          // HTTP 200으로 오는 스트림 에러도 헤더에 리셋 시각이 있을 수 있다.
          resetAt: readResetAtHeader(response.headers),
        };
      }

      // 정상 청크 확인 완료: 첫 청크를 프리펜드(Prepend)한 새 ReadableStream 생성
      const validatedFirstChunk = firstChunkValue;
      const prependedStream = new ReadableStream<Uint8Array>({
        async start(streamController) {
          try {
            // 1. 검증된 첫 번째 청크 먼저 방출
            streamController.enqueue(validatedFirstChunk);

            // 2. 이후 청크 계속 파이프
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value) {
                streamController.enqueue(value);
              }
            }
            streamController.close();
          } catch (streamErr) {
            streamController.error(streamErr);
          }
        },
        cancel(reason) {
          try {
            reader.cancel(reason);
          } catch {}
        },
      });

      return {
        ok: true,
        status: 200,
        stream: prependedStream,
        errorBody: '',
      };
    } catch (error) {
      clearTimeout(timeoutId);
      const message = error instanceof Error ? error.message : 'Network error';
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        errorBody: isTimeout ? `Timeout after ${timeoutMs}ms` : message,
      };
    }
  }
}
