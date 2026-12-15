// GeminiAdapter.ts - Gemini API 어댑터 (OpenAI 규격 변환)

import { readResetAtHeader } from '../../key-rotator/ResetAtParser.ts';
import type { ChatMessage, ChatRequest, ChatResponse, ProviderConfig } from '../../types.ts';
import type { ILLMAdapter } from './ILLMAdapter.ts';

// ChatMessage.content는 unknown이라 어댑터에서 읽는 최소 형태로 좁혀 사용한다.
interface ContentPart {
  type?: string;
  text?: string;
  image_url?: { url?: string };
  input_audio?: { data?: string; format?: string };
}

const AUDIO_FORMAT_MIME: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  ogg: 'audio/ogg',
  webm: 'audio/webm',
  aac: 'audio/aac',
  aiff: 'audio/aiff',
  pcm16: 'audio/l16',
  pcm24: 'audio/l24',
};

/** OpenAI input_audio.format 값을 Gemini inlineData MIME 타입으로 변환한다. */
export function audioFormatToMime(format?: string): string {
  const key = (format ?? '').trim().toLowerCase();
  return AUDIO_FORMAT_MIME[key] ?? (key ? `audio/${key}` : 'audio/mpeg');
}

interface GeminiFunctionCall {
  name: string;
  args?: Record<string, unknown>;
}

interface GeminiPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
  functionCall?: GeminiFunctionCall;
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
}

interface GeminiFunctionDeclaration {
  name: string;
  description?: string;
  parameters?: Record<string, unknown>;
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiRequest {
  contents: GeminiContent[];
  generationConfig?: {
    temperature?: number;
    maxOutputTokens?: number;
  };
  tools?: Array<{ functionDeclarations: GeminiFunctionDeclaration[] }>;
  toolConfig?: {
    functionCallingConfig: {
      mode: string;
      allowedFunctionNames?: string[];
    };
  };
}

/** OpenAI 도구 인자(JSON 문자열)를 Gemini functionCall.args 객체로 변환한다. */
function parseArgumentsObject(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
    return {};
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  return {};
}

/** OpenAI tools 배열을 Gemini functionDeclarations로 변환한다 (function 타입만). */
function toFunctionDeclarations(tools: ChatRequest['tools']): GeminiFunctionDeclaration[] {
  const declarations: GeminiFunctionDeclaration[] = [];
  for (const tool of tools ?? []) {
    const fn = (tool as { function?: Record<string, unknown> }).function;
    const name = typeof fn?.name === 'string' ? fn.name : '';
    if (!name) continue;
    const declaration: GeminiFunctionDeclaration = { name };
    if (typeof fn?.description === 'string') declaration.description = fn.description;
    if (fn?.parameters && typeof fn.parameters === 'object') {
      declaration.parameters = fn.parameters as Record<string, unknown>;
    }
    declarations.push(declaration);
  }
  return declarations;
}

/** OpenAI tool_choice를 Gemini functionCallingConfig로 변환한다. */
function toToolConfig(
  toolChoice: ChatRequest['tool_choice']
): GeminiRequest['toolConfig'] | undefined {
  if (typeof toolChoice === 'string') {
    if (toolChoice === 'none') return { functionCallingConfig: { mode: 'NONE' } };
    if (toolChoice === 'required') return { functionCallingConfig: { mode: 'ANY' } };
    if (toolChoice === 'auto') return { functionCallingConfig: { mode: 'AUTO' } };
    return undefined;
  }
  if (toolChoice && typeof toolChoice === 'object') {
    const fn = (toolChoice as { function?: Record<string, unknown> }).function;
    const name = typeof fn?.name === 'string' ? fn.name : '';
    if (name) {
      return { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [name] } };
    }
  }
  return undefined;
}

interface GeminiCandidate {
  content: GeminiContent;
  finishReason: string;
  index: number;
}

interface GeminiUsage {
  promptTokenCount: number;
  candidatesTokenCount: number;
  totalTokenCount: number;
}

interface GeminiRawResponse {
  candidates: GeminiCandidate[];
  usageMetadata?: GeminiUsage;
}

export class GeminiAdapter implements ILLMAdapter {
  private readonly baseUrl: string;

  constructor(config: ProviderConfig) {
    this.baseUrl = config.baseUrl.replace('{model}', '');
  }

  async call(
    request: ChatRequest,
    modelId: string,
    apiKey: string,
    timeoutMs = 120_000
  ): Promise<{
    ok: boolean;
    status: number;
    response?: ChatResponse;
    errorBody: string;
    resetAt?: string | null;
  }> {
    const geminiRequest = this.transformRequest(request);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `${this.baseUrl}${modelId}:generateContent`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // 키는 쿼리 대신 헤더로 보낸다 (URL이 로그에 남아도 키가 노출되지 않게).
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(geminiRequest),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      const responseText = await response.text();

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          errorBody: responseText,
          resetAt: readResetAtHeader(response.headers),
        };
      }

      const rawData = JSON.parse(responseText) as GeminiRawResponse;

      // candidates가 비어있으면 오류로 처리 → 다음 키/모델로 폴백
      if (!rawData.candidates || rawData.candidates.length === 0) {
        return {
          ok: false,
          status: 500,
          errorBody: `Empty candidates in Gemini response: ${responseText.slice(0, 200)}`,
        };
      }

      const chatResponse = this.transformResponse(rawData, modelId);

      return {
        ok: true,
        status: response.status,
        response: chatResponse,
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
    const geminiRequest = this.transformRequest(request);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const url = `${this.baseUrl}${modelId}:streamGenerateContent?alt=sse`;
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(geminiRequest),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorBody = await response.text();
        return {
          ok: false,
          status: response.status,
          errorBody,
          resetAt: readResetAtHeader(response.headers),
        };
      }

      if (!response.body) {
        return {
          ok: false,
          status: 500,
          errorBody: 'No response body received from Gemini',
        };
      }

      const reader = response.body.getReader();
      const firstChunkTimeoutMs = 60_000;
      let firstTimer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<{ done: true; value: undefined; timedOut: true }>(
        (resolve) => {
          firstTimer = setTimeout(
            () => resolve({ done: true, value: undefined, timedOut: true }),
            firstChunkTimeoutMs
          );
        }
      );
      const firstResult = await Promise.race([
        reader.read().then((res) => ({ ...res, timedOut: false })),
        timeoutPromise,
      ]);
      clearTimeout(firstTimer);

      if (firstResult.timedOut) {
        try {
          await reader.cancel('First token timeout');
        } catch {}
        return {
          ok: false,
          status: 408,
          errorBody: `Gemini first token timeout after ${firstChunkTimeoutMs}ms`,
        };
      }

      if (firstResult.done || !firstResult.value || firstResult.value.byteLength === 0) {
        try {
          await reader.cancel('Empty stream');
        } catch {}
        return {
          ok: false,
          status: 502,
          errorBody: 'Empty stream received from Gemini',
        };
      }

      const decoder = new TextDecoder();
      const encoder = new TextEncoder();
      const firstText = decoder.decode(firstResult.value, { stream: true });
      if (firstText.includes('"error":') || firstText.includes('"error" :')) {
        try {
          await reader.cancel('Gemini stream error');
        } catch {}
        const status = firstText.includes('429') ? 429 : 502;
        return {
          ok: false,
          status,
          errorBody: firstText,
          resetAt: readResetAtHeader(response.headers),
        };
      }

      const streamId = `chatcmpl-gemini-${Date.now()}`;
      let sentRole = false;
      let toolCallIndex = 0;
      let buffer = firstText;

      const emitLine = (
        line: string,
        streamController: ReadableStreamDefaultController<Uint8Array>
      ) => {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) return;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') return;

        let parsed: GeminiRawResponse;
        try {
          parsed = JSON.parse(payload) as GeminiRawResponse;
        } catch {
          return;
        }

        const candidate = parsed.candidates?.[0];
        if (!candidate) return;
        const parts = candidate.content?.parts ?? [];
        const text = parts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
        // functionCall 파트를 OpenAI delta.tool_calls로 변환한다.
        const streamedToolCalls = parts
          .filter((p): p is GeminiPart & { functionCall: GeminiFunctionCall } =>
            Boolean(p.functionCall?.name)
          )
          .map((p) => ({
            index: toolCallIndex++,
            id: `call_gemini_${streamId}_${toolCallIndex - 1}`,
            type: 'function',
            function: {
              name: p.functionCall.name,
              arguments: JSON.stringify(p.functionCall.args ?? {}),
            },
          }));
        const finishReason =
          streamedToolCalls.length > 0
            ? 'tool_calls'
            : candidate.finishReason
              ? this.mapFinishReason(candidate.finishReason)
              : null;

        if (!text && !finishReason && streamedToolCalls.length === 0) return;

        const delta: Record<string, unknown> = {};
        if (!sentRole) {
          delta.role = 'assistant';
          sentRole = true;
        }
        if (text) delta.content = text;
        if (streamedToolCalls.length > 0) delta.tool_calls = streamedToolCalls;

        const openAiChunk = {
          id: streamId,
          object: 'chat.completion.chunk',
          model: modelId,
          choices: [
            {
              index: 0,
              delta,
              finish_reason: finishReason,
            },
          ],
        };
        streamController.enqueue(encoder.encode(`data: ${JSON.stringify(openAiChunk)}\n\n`));
      };

      const transformedStream = new ReadableStream<Uint8Array>({
        async start(streamController) {
          try {
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop() ?? '';
            for (const line of lines) emitLine(line, streamController);

            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (!value) continue;
              buffer += decoder.decode(value, { stream: true });
              const nextLines = buffer.split(/\r?\n/);
              buffer = nextLines.pop() ?? '';
              for (const line of nextLines) emitLine(line, streamController);
            }

            buffer += decoder.decode();
            if (buffer.trim()) emitLine(buffer, streamController);
            streamController.enqueue(encoder.encode('data: [DONE]\n\n'));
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
        stream: transformedStream,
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

  private extractText(content: unknown): string {
    if (typeof content === 'string') {
      return content;
    }
    if (Array.isArray(content)) {
      return (content as ContentPart[])
        .filter((part): part is ContentPart & { text: string } => typeof part?.text === 'string')
        .map((part) => part.text)
        .join('\n');
    }
    return String(content ?? '');
  }

  private transformRequest(request: ChatRequest): GeminiRequest {
    const contents: GeminiContent[] = [];

    // 시스템 메시지 추출
    const systemMsg = request.messages.find((m: ChatMessage) => m.role === 'system');
    const systemText = systemMsg ? this.extractText(systemMsg.content) : '';

    let isFirstUser = true;

    // tool 결과 메시지는 tool_call_id로 어떤 함수 호출에 대한 응답인지 연결한다.
    const functionNameByCallId = new Map<string, string>();
    for (const msg of request.messages) {
      for (const call of msg.tool_calls ?? []) {
        if (call.id && call.function?.name) functionNameByCallId.set(call.id, call.function.name);
      }
    }

    for (const msg of request.messages) {
      if (msg.role === 'system') {
        continue;
      }

      // 도구 실행 결과는 Gemini functionResponse 파트로 전달한다.
      if (msg.role === 'tool') {
        const name =
          msg.name ||
          (msg.tool_call_id ? functionNameByCallId.get(msg.tool_call_id) : undefined) ||
          'function';
        const resultText = this.extractText(msg.content);
        let response: Record<string, unknown>;
        try {
          const parsed = JSON.parse(resultText) as unknown;
          response =
            parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : { result: parsed };
        } catch {
          response = { result: resultText };
        }
        contents.push({
          role: 'user',
          parts: [{ functionResponse: { name, response } }],
        });
        continue;
      }
      const role = msg.role === 'assistant' ? 'model' : 'user';
      const parts: GeminiPart[] = [];

      if (typeof msg.content === 'string') {
        const text = isFirstUser && systemText ? `${systemText}\n\n${msg.content}` : msg.content;
        parts.push({ text });
        if (role === 'user') isFirstUser = false;
      } else if (Array.isArray(msg.content)) {
        let prependedSystem = false;
        for (const item of msg.content as ContentPart[]) {
          if (item?.type === 'text' && typeof item.text === 'string') {
            const text =
              isFirstUser && !prependedSystem && systemText
                ? `${systemText}\n\n${item.text}`
                : item.text;
            parts.push({ text });
            prependedSystem = true;
          } else if (item?.type === 'image_url' && typeof item.image_url?.url === 'string') {
            const dataUrl = item.image_url.url;
            const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              parts.push({
                inlineData: {
                  mimeType: match[1],
                  data: match[2],
                },
              });
            }
          } else if (item?.type === 'input_audio' && typeof item.input_audio?.data === 'string') {
            parts.push({
              inlineData: {
                mimeType: audioFormatToMime(item.input_audio.format),
                data: item.input_audio.data,
              },
            });
          }
        }
        if (role === 'user') isFirstUser = false;
      }

      // 이전 턴의 도구 호출은 model 발화의 functionCall 파트로 되살린다.
      for (const call of msg.tool_calls ?? []) {
        if (!call.function?.name) continue;
        parts.push({
          functionCall: {
            name: call.function.name,
            args: parseArgumentsObject(call.function.arguments),
          },
        });
      }

      if (parts.length > 0) {
        contents.push({ role, parts });
      }
    }

    const functionDeclarations = toFunctionDeclarations(request.tools);
    const toolConfig = toToolConfig(request.tool_choice);

    return {
      contents,
      generationConfig: {
        temperature: request.temperature ?? 0.7,
        maxOutputTokens: request.max_tokens ?? 32768,
      },
      ...(functionDeclarations.length > 0 ? { tools: [{ functionDeclarations }] } : {}),
      ...(toolConfig ? { toolConfig } : {}),
    };
  }

  private transformResponse(raw: GeminiRawResponse, modelId: string): ChatResponse {
    const candidate = raw.candidates[0];
    const allParts = candidate?.content?.parts ?? [];
    const content = allParts.map((p) => (typeof p.text === 'string' ? p.text : '')).join('');
    // functionCall 파트를 OpenAI tool_calls로 변환한다 (에이전트 루프 필수).
    const toolCalls = allParts
      .filter((p): p is GeminiPart & { functionCall: GeminiFunctionCall } =>
        Boolean(p.functionCall?.name)
      )
      .map((p, i) => ({
        id: `call_gemini_${Date.now()}_${i}`,
        type: 'function',
        function: {
          name: p.functionCall.name,
          arguments: JSON.stringify(p.functionCall.args ?? {}),
        },
      }));
    const finishReason =
      toolCalls.length > 0 ? 'tool_calls' : this.mapFinishReason(candidate?.finishReason);
    const usage = raw.usageMetadata;

    return {
      id: `chatcmpl-gemini-${Date.now()}`,
      object: 'chat.completion',
      model: modelId,
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content,
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
          },
          finish_reason: finishReason,
        },
      ],
      usage: {
        prompt_tokens: usage?.promptTokenCount ?? 0,
        completion_tokens: usage?.candidatesTokenCount ?? 0,
        total_tokens: usage?.totalTokenCount ?? 0,
      },
    };
  }

  private mapFinishReason(reason?: string): 'stop' | 'length' | 'content_filter' | 'error' {
    if (!reason) return 'stop';
    const lower = reason.toLowerCase();
    if (lower.includes('max_token') || lower.includes('length')) return 'length';
    if (lower.includes('safety') || lower.includes('filter')) return 'content_filter';
    if (lower.includes('error') || lower.includes('fail')) return 'error';
    return 'stop';
  }
}
