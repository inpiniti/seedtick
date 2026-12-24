import { Buffer } from 'node:buffer';
import { type GatewayClient, pickUserHeaders } from '../clients/GatewayClient.ts';
import { JobError } from '../errors.ts';
import { normalizeGatewayModels } from '../modelCatalog.ts';
import type { JobContext, JobDefinition } from '../types.ts';
import {
  type InputRecord,
  asRecord,
  field,
  optArray,
  optBoolean,
  optEnum,
  optInteger,
  optNumber,
  optRecord,
  optString,
  optStringArray,
  reqString,
  setIfDefined,
} from '../validation.ts';

const REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'extra',
  'max',
  '낮음',
  '중간',
  '높음',
  '엑스트라',
  '최대',
] as const;

const IMAGE_ASPECTS = [
  '1:1',
  '2:1',
  '1:2',
  '3:2',
  '2:3',
  '4:3',
  '3:4',
  '5:4',
  '4:5',
  '16:9',
  '9:16',
  'auto',
] as const;

const IMAGE_SIZES = ['256x256', '512x512', '1024x1024', '1792x1024', '1024x1792', 'auto'] as const;

const MAX_FILE_BYTES = 32 * 1024 * 1024;

function objSchema(
  properties: Record<string, unknown>,
  required: string[] = []
): Record<string, unknown> {
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

const strProp = (description: string): Record<string, unknown> => ({ type: 'string', description });
const numProp = (description: string): Record<string, unknown> => ({ type: 'number', description });
const boolProp = (description: string): Record<string, unknown> => ({
  type: 'boolean',
  description,
});

function recordAt(value: unknown, index: number): Record<string, unknown> | undefined {
  if (!Array.isArray(value)) return undefined;
  const item: unknown = value[index];
  if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
  return item as Record<string, unknown>;
}

function stringAt(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const fieldValue: unknown = (value as Record<string, unknown>)[key];
  return typeof fieldValue === 'string' ? fieldValue : undefined;
}

function collectImageUrls(input: InputRecord): string[] {
  const urls: string[] = [];
  const list = optStringArray(input, 'images');
  if (list) urls.push(...list);
  const single = optString(input, 'imageUrl', 'image_url');
  if (single) urls.push(single);
  const base64 = optString(input, 'imageBase64', 'image_base64');
  if (base64) {
    const mime = optString(input, 'imageMimeType', 'image_mime_type') ?? 'image/png';
    const clean = base64.startsWith('data:') ? base64 : `data:${mime};base64,${base64}`;
    urls.push(clean);
  }
  return urls;
}

function imageParts(urls: string[]): Array<Record<string, unknown>> {
  return urls.map((url) => ({ type: 'image_url', image_url: { url } }));
}

function buildChatMessages(input: InputRecord): Array<Record<string, unknown>> {
  const system = optString(input, 'system');
  const imageUrls = collectImageUrls(input);
  const rawMessages = optArray(input, 'messages');

  let messages: Array<Record<string, unknown>>;
  if (rawMessages && rawMessages.length > 0) {
    messages = rawMessages.map((item, index) => {
      const msg = asRecord(item, `messages[${index}]`);
      const role = reqString(msg, 'role');
      const content = field(msg, 'content');
      if (content === undefined) {
        throw JobError.invalid(`messages[${index}].content is required`);
      }
      const built: Record<string, unknown> = { role, content };
      setIfDefined(built, 'tool_call_id', optString(msg, 'tool_call_id'));
      setIfDefined(built, 'tool_calls', optArray(msg, 'tool_calls'));
      setIfDefined(built, 'name', optString(msg, 'name'));
      return built;
    });
  } else {
    const prompt = optString(input, 'prompt');
    if (!prompt) throw JobError.invalid('messages or prompt is required');
    const content: unknown =
      imageUrls.length > 0 ? [{ type: 'text', text: prompt }, ...imageParts(imageUrls)] : prompt;
    messages = [{ role: 'user', content }];
  }

  if (imageUrls.length > 0 && rawMessages && rawMessages.length > 0) {
    const lastIndex = messages.length - 1;
    const last = messages[lastIndex] as Record<string, unknown>;
    if (typeof last.content === 'string') {
      last.content = [{ type: 'text', text: last.content }, ...imageParts(imageUrls)];
    } else if (Array.isArray(last.content)) {
      last.content = [...last.content, ...imageParts(imageUrls)];
    }
  }

  if (system) messages.unshift({ role: 'system', content: system });
  return messages;
}

function normalizeChatResponse(raw: unknown): unknown {
  const choices: unknown =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>).choices : undefined;
  const first = recordAt(choices, 0);
  const message: unknown = first?.message;
  const text =
    typeof message === 'object' && message !== null ? stringAt(message, 'content') : undefined;
  const toolCallsRaw =
    message && typeof message === 'object' && !Array.isArray(message)
      ? (message as Record<string, unknown>).tool_calls
      : undefined;
  return {
    text: text ?? '',
    ...(stringAt(raw, 'model') ? { model: stringAt(raw, 'model') } : {}),
    finishReason: stringAt(first, 'finish_reason') ?? null,
    message,
    ...(Array.isArray(toolCallsRaw) && toolCallsRaw.length > 0 ? { toolCalls: toolCallsRaw } : {}),
    ...(raw && typeof raw === 'object' && (raw as Record<string, unknown>).usage
      ? { usage: (raw as Record<string, unknown>).usage }
      : {}),
    raw,
  };
}

function normalizeMessagesResponse(raw: unknown): unknown {
  const content: unknown =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>).content : undefined;
  let text = '';
  if (Array.isArray(content)) {
    for (const block of content) {
      if (block && typeof block === 'object' && stringAt(block, 'type') === 'text') {
        text += stringAt(block, 'text') ?? '';
      }
    }
  }
  return {
    text,
    ...(stringAt(raw, 'model') ? { model: stringAt(raw, 'model') } : {}),
    stopReason: stringAt(raw, 'stop_reason') ?? null,
    content,
    raw,
  };
}

function assertPublicFileUrl(rawUrl: string): URL {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw JobError.invalid('fileUrl must be a valid URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw JobError.invalid('fileUrl must use http or https');
  }
  const host = url.hostname.toLowerCase();
  const isPrivate =
    host === 'localhost' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.startsWith('127.') ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (isPrivate) throw JobError.invalid('fileUrl must be a public URL');
  return url;
}

interface ResolvedFile {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
}

async function resolveFileBytes(
  input: InputRecord,
  ctx: JobContext,
  fetchImpl: typeof fetch
): Promise<ResolvedFile> {
  const mimeInput = optString(input, 'mimeType', 'mime_type');
  const filenameInput = optString(input, 'filename');

  const base64 = optString(input, 'fileBase64', 'file_base64') ?? optString(input, 'audioBase64');
  if (base64) {
    const clean = base64.replace(/^data:[^;,]+;base64,/, '');
    const bytes = Buffer.from(clean, 'base64');
    if (bytes.length === 0) throw JobError.invalid('fileBase64 is empty or invalid');
    if (bytes.length > MAX_FILE_BYTES) throw JobError.invalid('file exceeds the 32MB limit');
    return {
      bytes: new Uint8Array(bytes),
      filename: filenameInput ?? 'audio.wav',
      mimeType: mimeInput ?? 'audio/wav',
    };
  }

  const fileUrl = optString(input, 'fileUrl', 'file_url');
  if (fileUrl) {
    const url = assertPublicFileUrl(fileUrl);
    let response: Response;
    try {
      response = await fetchImpl(url.toString(), { signal: ctx.signal });
    } catch (err) {
      throw JobError.upstream(
        `Failed to fetch fileUrl: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    if (!response.ok) {
      throw JobError.upstream(`Failed to fetch fileUrl (${response.status})`, response.status);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > MAX_FILE_BYTES) throw JobError.invalid('file exceeds the 32MB limit');
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim();
    const pathName = url.pathname.split('/').pop() ?? '';
    return {
      bytes,
      filename: filenameInput ?? (pathName || 'audio.wav'),
      mimeType: mimeInput ?? contentType ?? 'application/octet-stream',
    };
  }

  throw JobError.invalid('fileBase64 or fileUrl is required');
}

export function createLlmJobs(
  client: GatewayClient,
  fetchImpl: typeof fetch = fetch
): JobDefinition[] {
  const chatCompletions: JobDefinition = {
    id: 'llm.chatCompletions',
    name: 'Chat Completions',
    description:
      'POST /v1/chat/completions 래핑. prompt 또는 messages, system, 이미지(data URL/base64/URL), model, reasoningEffort, stream, tools를 받습니다. stream=true면 SSE를 합산해 text로 반환합니다.',
    version: 1,
    inputSchema: objSchema({
      prompt: strProp('messages가 없을 때 사용하는 단일 사용자 프롬프트'),
      system: strProp('시스템 프롬프트'),
      messages: { type: 'array', description: 'OpenAI 호환 messages 배열' },
      imageUrl: strProp('첨부 이미지 URL 또는 data URL'),
      imageBase64: strProp('첨부 이미지 base64 (data URL도 허용)'),
      imageMimeType: strProp('imageBase64의 MIME 타입, 기본 image/png'),
      images: { type: 'array', items: { type: 'string' }, description: '첨부 이미지 URL 목록' },
      model: strProp('모델 ID (미지정 시 게이트웨이가 자동 선택해요. 목록은 GET /models 참고)'),
      temperature: numProp('샘플링 온도 (0~2, 높을수록 다양해요)'),
      maxTokens: { type: 'integer', description: '최대 출력 토큰 (max_tokens 별칭 허용)' },
      reasoningEffort: {
        type: 'string',
        enum: [...REASONING_EFFORTS],
        description:
          '추론(thinking) 노력도예요. none이면 추론 없이 바로 답하고, 높을수록 오래 생각해요. 선택한 모델이 지원하는 단계만 고르게 보여줘요.',
      },
      stream: boolProp('켜면 스트리밍 응답을 끝까지 합산해 text로 반환해요'),
      tools: {
        type: 'array',
        description:
          '모델이 호출할 수 있는 도구(function) 정의예요. 선택한 모델이 도구 호출을 지원할 때만 쓸 수 있어요.',
      },
      toolChoice: { description: 'tool_choice (auto/none/required 또는 특정 도구 지정)' },
      dataCollection: {
        type: 'string',
        enum: ['allow', 'deny'],
        description:
          '제공자(OpenRouter 등)가 내 요청·응답을 학습/보관해도 되는지예요. allow=허용, deny=거부(거부 시 쓸 수 없는 모델이 생길 수 있어요). 비워 두면 게이트웨이 기본값을 써요.',
      },
      zdr: boolProp(
        'ZDR(Zero Data Retention)이에요. 켜면 제공사에 요청·응답을 보관하지 말라고 요청해요'
      ),
      extra: {
        type: 'object',
        description:
          '업스트림 요청 본문에 그대로 병합할 추가 JSON이에요 (예: provider 라우팅). prompt/messages/model 등 핵심 필드는 덮어쓰지 않아요.',
      },
    }),
    outputSchema: objSchema({
      text: strProp('응답 텍스트 (스트림 합산본 포함)'),
      model: strProp('실제 사용 모델'),
      finishReason: { description: '종료 사유' },
      usage: { type: 'object' },
      raw: { type: 'object', description: '업스트림 원본 응답 (논스트림만)' },
    }),
    async run(input, ctx) {
      const extra = optRecord(input, 'extra') ?? {};
      const stream = optBoolean(input, 'stream') ?? false;
      const body: Record<string, unknown> = { ...extra };
      body.messages = buildChatMessages(input);
      setIfDefined(body, 'model', optString(input, 'model'));
      setIfDefined(body, 'temperature', optNumber(input, 'temperature'));
      setIfDefined(body, 'max_tokens', optInteger(input, 'maxTokens', 'max_tokens'));
      setIfDefined(
        body,
        'reasoning_effort',
        optEnum(input, 'reasoningEffort', REASONING_EFFORTS, 'reasoning_effort')
      );
      setIfDefined(body, 'tools', optArray(input, 'tools'));
      const toolChoice = field(input, 'toolChoice', 'tool_choice');
      if (toolChoice !== undefined) body.tool_choice = toolChoice;
      setIfDefined(
        body,
        'data_collection',
        optEnum(input, 'dataCollection', ['allow', 'deny'] as const, 'data_collection')
      );
      setIfDefined(body, 'zdr', optBoolean(input, 'zdr'));
      body.stream = stream;
      const raw = await client.postJson('/v1/chat/completions', body, {
        signal: ctx.signal,
        stream,
        headers: pickUserHeaders(ctx.headers),
      });
      return stream ? raw : normalizeChatResponse(raw);
    },
  };

  const messages: JobDefinition = {
    id: 'llm.messages',
    name: 'Messages (Anthropic)',
    description:
      'POST /v1/messages 래핑. Anthropic 형식 messages/system/tools를 그대로 전달하고 text를 정규화해 반환합니다. stream=true면 SSE 이벤트를 합산합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        messages: {
          type: 'array',
          description: 'Anthropic messages (content는 문자열 또는 블록 배열)',
        },
        system: { description: '시스템 프롬프트 (문자열 또는 블록 배열)' },
        model: strProp('모델 ID'),
        maxTokens: { type: 'integer', description: 'max_tokens (기본값은 게이트웨이 1024)' },
        temperature: numProp('온도'),
        topP: numProp('top_p'),
        stream: boolProp('true면 스트리밍 합산본 반환'),
        tools: { type: 'array', description: 'Anthropic tools (input_schema 형식)' },
        toolChoice: { description: 'tool_choice' },
        stopSequences: { type: 'array', items: { type: 'string' } },
      },
      ['messages']
    ),
    outputSchema: objSchema({
      text: strProp('합쳐진 텍스트 블록'),
      model: strProp('실제 사용 모델'),
      stopReason: { description: 'stop_reason' },
      raw: { type: 'object' },
    }),
    async run(input, ctx) {
      const rawMessages = optArray(input, 'messages');
      if (!rawMessages || rawMessages.length === 0) {
        throw JobError.invalid('messages is required');
      }
      const builtMessages = rawMessages.map((item, index) => {
        const msg = asRecord(item, `messages[${index}]`);
        const role = reqString(msg, 'role');
        const content = field(msg, 'content');
        if (content === undefined) throw JobError.invalid(`messages[${index}].content is required`);
        return { role, content };
      });
      const stream = optBoolean(input, 'stream') ?? false;
      const body: Record<string, unknown> = { messages: builtMessages };
      const system = field(input, 'system');
      if (system !== undefined) body.system = system;
      setIfDefined(body, 'model', optString(input, 'model'));
      setIfDefined(body, 'max_tokens', optInteger(input, 'maxTokens', 'max_tokens'));
      setIfDefined(body, 'temperature', optNumber(input, 'temperature'));
      setIfDefined(body, 'top_p', optNumber(input, 'topP', 'top_p'));
      setIfDefined(body, 'tools', optArray(input, 'tools'));
      const toolChoice = field(input, 'toolChoice', 'tool_choice');
      if (toolChoice !== undefined) body.tool_choice = toolChoice;
      setIfDefined(
        body,
        'stop_sequences',
        optStringArray(input, 'stopSequences', 'stop_sequences')
      );
      body.stream = stream;
      const raw = await client.postJson('/v1/messages', body, {
        signal: ctx.signal,
        stream,
        anthropicStream: true,
        headers: pickUserHeaders(ctx.headers),
      });
      return stream ? raw : normalizeMessagesResponse(raw);
    },
  };

  const makeImageJob = (
    id: string,
    name: string,
    path: string,
    description: string
  ): JobDefinition => ({
    id,
    name,
    description,
    version: 1,
    inputSchema: objSchema(
      {
        prompt: strProp('이미지 생성 프롬프트'),
        model: strProp('이미지 모델 ID (명시 필요할 수 있음)'),
        n: { type: 'integer', minimum: 1, maximum: 6, description: '생성 개수' },
        aspectRatio: { type: 'string', enum: [...IMAGE_ASPECTS], description: '화면 비율' },
        size: { type: 'string', enum: [...IMAGE_SIZES], description: 'OpenAI 표준 크기' },
        responseFormat: { type: 'string', enum: ['url', 'b64_json'] },
        quality: strProp('품질 (업스트림이 수용하는 값)'),
        style: { type: 'string', enum: ['vivid', 'natural'] },
        user: strProp('사용자 식별'),
      },
      ['prompt']
    ),
    outputSchema: objSchema({
      created: { type: 'integer' },
      data: { type: 'array', description: 'b64_json 또는 url 목록 (레거시는 data URL)' },
    }),
    async run(input, ctx) {
      const body: Record<string, unknown> = { prompt: reqString(input, 'prompt') };
      setIfDefined(body, 'model', optString(input, 'model'));
      const n = optInteger(input, 'n');
      if (n !== undefined && (n < 1 || n > 6)) throw JobError.invalid('n must be between 1 and 6');
      setIfDefined(body, 'n', n);
      setIfDefined(
        body,
        'aspect_ratio',
        optEnum(input, 'aspectRatio', IMAGE_ASPECTS, 'aspect_ratio')
      );
      setIfDefined(body, 'size', optEnum(input, 'size', IMAGE_SIZES));
      setIfDefined(
        body,
        'response_format',
        optEnum(input, 'responseFormat', ['url', 'b64_json'] as const, 'response_format')
      );
      setIfDefined(body, 'quality', optString(input, 'quality'));
      setIfDefined(body, 'style', optEnum(input, 'style', ['vivid', 'natural'] as const));
      setIfDefined(body, 'user', optString(input, 'user'));
      return client.postJson(path, body, { signal: ctx.signal, headers: pickUserHeaders(ctx.headers) });
    },
  });

  const imageGenerations = makeImageJob(
    'llm.imageGenerations',
    'Image Generations',
    '/v1/images/generations',
    'POST /v1/images/generations 래핑 (OpenAI 표준, data[].b64_json|url).'
  );
  const imagesLegacy = makeImageJob(
    'llm.imagesLegacy',
    'Images (Legacy)',
    '/v1/images',
    'POST /v1/images 래핑 (레거시, 결과는 data URL).'
  );

  const speech: JobDefinition = {
    id: 'llm.speech',
    name: 'Speech (TTS)',
    description:
      'POST /v1/audio/speech 래핑. 바이너리 음성은 audioBase64로, url/SSE 전달이면 raw로 반환합니다.',
    version: 1,
    inputSchema: objSchema(
      {
        text: strProp('읽을 텍스트 (input 별칭 허용)'),
        model: strProp('TTS 모델 ID (미지정 시 무료 TTS 자동 선택)'),
        voice: strProp('음성 ID'),
        language: strProp('BCP 47 언어 태그'),
        instructions: strProp('연기/톤 지시문'),
        responseFormat: { type: 'string', enum: ['mp3', 'pcm', 'wav'] },
        speed: numProp('속도 0.25~4'),
        streamFormat: { type: 'string', enum: ['sse', 'audio'] },
        outputDelivery: { type: 'string', enum: ['stream', 'url'] },
        timestampGranularities: { type: 'array', items: { type: 'string' } },
      },
      ['text']
    ),
    outputSchema: objSchema({
      audioBase64: strProp('인코딩된 오디오 (바이너리 응답 시)'),
      mimeType: strProp('오디오 MIME 타입'),
      format: strProp('요청한 response_format'),
      bytes: { type: 'integer' },
      url: strProp('outputDelivery=url 인 JSON 응답의 URL'),
      raw: { description: 'JSON/SSE 원본' },
    }),
    flow: [
      {
        id: 'input',
        label: '요청 입력',
        sublabel: 'POST /jobs/llm.speech/execute',
        kind: 'client',
        description: '읽을 텍스트와 모델/음성/형식을 넘깁니다.',
      },
      {
        id: 'speech',
        label: 'AI 게이트웨이 호출',
        sublabel: 'POST /v1/audio/speech',
        kind: 'llm',
        description: '음성 합성을 요청합니다.',
      },
      {
        id: 'output',
        label: '오디오 반환',
        sublabel: 'audioBase64 / raw',
        kind: 'output',
        description: '바이너리는 audioBase64로, JSON/SSE 응답은 raw로 돌려줍니다.',
      },
    ],
    async run(input, ctx) {
      const text = optString(input, 'text') ?? optString(input, 'input');
      if (!text) throw JobError.invalid('text is required');
      const body: Record<string, unknown> = { input: text };
      setIfDefined(body, 'model', optString(input, 'model'));
      setIfDefined(body, 'voice', optString(input, 'voice'));
      setIfDefined(body, 'language', optString(input, 'language'));
      setIfDefined(body, 'instructions', optString(input, 'instructions'));
      const responseFormat = optEnum(
        input,
        'responseFormat',
        ['mp3', 'pcm', 'wav'] as const,
        'response_format'
      );
      setIfDefined(body, 'response_format', responseFormat);
      const speed = optNumber(input, 'speed');
      if (speed !== undefined && (speed < 0.25 || speed > 4)) {
        throw JobError.invalid('speed must be between 0.25 and 4');
      }
      setIfDefined(body, 'speed', speed);
      setIfDefined(
        body,
        'stream_format',
        optEnum(input, 'streamFormat', ['sse', 'audio'] as const, 'stream_format')
      );
      setIfDefined(
        body,
        'output_delivery',
        optEnum(input, 'outputDelivery', ['stream', 'url'] as const, 'output_delivery')
      );
      setIfDefined(
        body,
        'timestamp_granularities',
        optStringArray(input, 'timestampGranularities', 'timestamp_granularities')
      );
      const result = await client.postSpeech('/v1/audio/speech', body, ctx.signal, pickUserHeaders(ctx.headers));
      if (result.kind === 'binary') {
        return {
          audioBase64: Buffer.from(result.bytes).toString('base64'),
          mimeType: result.contentType,
          ...(responseFormat ? { format: responseFormat } : {}),
          bytes: result.bytes.byteLength,
          ...(result.generationId ? { generationId: result.generationId } : {}),
        };
      }
      if (result.kind === 'json') {
        return {
          contentType: result.contentType,
          ...(stringAt(result.data, 'url') ? { url: stringAt(result.data, 'url') } : {}),
          raw: result.data,
        };
      }
      return { contentType: result.contentType, raw: result.text };
    },
  };

  const models: JobDefinition = {
    id: 'llm.models',
    name: 'Models',
    description:
      'GET /v1/models 래핑. 게이트웨이가 노출하는 모델 목록(모달리티·추론 노력도·도구 지원 메타)을 정규화해 반환합니다.',
    version: 1,
    inputSchema: objSchema({
      refresh: boolProp('켜면 모델 캐시를 새로 불러와요'),
    }),
    outputSchema: objSchema({
      data: { type: 'array', description: '정규화된 모델 목록' },
      total: { type: 'integer', description: '모델 개수' },
    }),
    async run(input, ctx) {
      const raw = await client.getJson(
        '/v1/models',
        { refresh: optBoolean(input, 'refresh') ? '1' : undefined },
        ctx.signal
      );
      const data = normalizeGatewayModels(raw);
      return { object: 'list', data, total: data.length };
    },
  };

  const speechModels: JobDefinition = {
    id: 'llm.speechModels',
    name: 'Speech Models/Voices',
    description:
      'GET /v1/audio/speech/models?model=... 래핑. 모델별 음성 목록 카탈로그를 반환합니다.',
    version: 1,
    inputSchema: objSchema({ model: strProp('음성 모델 ID') }, ['model']),
    outputSchema: objSchema({
      model: strProp('모델 ID'),
      voices: { type: 'array' },
    }),
    flow: [
      {
        id: 'input',
        label: '모델 지정',
        sublabel: 'POST /jobs/llm.speechModels/execute',
        kind: 'client',
        description: '음성 목록을 볼 TTS 모델 ID를 넘깁니다.',
      },
      {
        id: 'catalog',
        label: '음성 카탈로그 조회',
        sublabel: 'GET /v1/audio/speech/models',
        kind: 'llm',
        description: '모델이 쓸 수 있는 음성·언어와 응답 형식을 조회합니다.',
      },
      {
        id: 'normalize',
        label: '목록 정규화',
        sublabel: 'voices -> string[]',
        kind: 'process',
        description: '객체 형태 음성도 문자열 ID 목록으로 정리해 돌려줍니다.',
      },
      {
        id: 'output',
        label: '카탈로그 반환',
        sublabel: 'voices / response_formats',
        kind: 'output',
        description: 'voice_type, voices, response_formats, timestamp_granularities를 반환합니다.',
      },
    ],
    async run(input, ctx) {
      const model = reqString(input, 'model');
      const raw = await client.getJson(
        '/v1/audio/speech/models',
        { model },
        ctx.signal,
        pickUserHeaders(ctx.headers)
      );
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
      const record = raw as Record<string, unknown>;
      const rawVoices = Array.isArray(record.voices) ? record.voices : [];
      const voices = rawVoices.flatMap((voice) => {
        if (typeof voice === 'string') return voice ? [voice] : [];
        if (voice && typeof voice === 'object') {
          const id = (voice as Record<string, unknown>).id;
          return typeof id === 'string' && id ? [id] : [];
        }
        return [];
      });
      return { ...record, voices };
    },
  };

  const transcriptions: JobDefinition = {
    id: 'llm.transcriptions',
    name: 'Transcriptions (STT)',
    description:
      'POST /v1/audio/transcriptions 래핑. 파일은 fileBase64 또는 fileUrl(공개 URL)로 받고 multipart로 전달합니다. text/srt/vtt 형식이면 본문을 text로 정규화합니다.',
    version: 1,
    inputSchema: objSchema({
      fileBase64: strProp('오디오 파일 base64 (data URL 허용, 최대 32MB)'),
      fileUrl: strProp('공개 http(s) 오디오 URL (서버가 다운로드)'),
      filename: strProp('파일명, 기본 audio.wav 또는 URL 경로'),
      mimeType: strProp('파일 MIME 타입'),
      model: strProp('전사 모델 ID'),
      language: strProp('언어 힌트'),
      prompt: strProp('프롬프트 힌트'),
      temperature: numProp('온도'),
      responseFormat: {
        type: 'string',
        enum: ['json', 'text', 'srt', 'vtt', 'verbose_json'],
        description: '응답 형식',
      },
      timestampGranularities: { type: 'array', items: { type: 'string' } },
      diarize: boolProp('화자 분리'),
      keyterms: { type: 'array', items: { type: 'string' } },
    }),
    outputSchema: objSchema({
      text: strProp('전사 텍스트 (자막 형식 포함)'),
      raw: { description: 'JSON 원본 응답' },
    }),
    async run(input, ctx) {
      const file = await resolveFileBytes(input, ctx, fetchImpl);
      const form = new FormData();
      form.append(
        'file',
        new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }),
        file.filename
      );
      const model = optString(input, 'model');
      if (model) form.append('model', model);
      const language = optString(input, 'language');
      if (language) form.append('language', language);
      const prompt = optString(input, 'prompt');
      if (prompt) form.append('prompt', prompt);
      const temperature = optNumber(input, 'temperature');
      if (temperature !== undefined) form.append('temperature', String(temperature));
      const responseFormat = optEnum(
        input,
        'responseFormat',
        ['json', 'text', 'srt', 'vtt', 'verbose_json'] as const,
        'response_format'
      );
      if (responseFormat) form.append('response_format', responseFormat);
      for (const gran of optStringArray(
        input,
        'timestampGranularities',
        'timestamp_granularities'
      ) ?? []) {
        form.append('timestamp_granularities[]', gran);
      }
      if (optBoolean(input, 'diarize')) form.append('diarize', 'true');
      for (const term of optStringArray(input, 'keyterms') ?? []) {
        form.append('keyterms[]', term);
      }
      const result = await client.postForm('/v1/audio/transcriptions', form, {
        signal: ctx.signal,
        headers: pickUserHeaders(ctx.headers),
      });
      if (result.isJson) {
        return {
          text: stringAt(result.value, 'text') ?? '',
          ...(responseFormat ? { format: responseFormat } : {}),
          raw: result.value,
        };
      }
      return {
        text: typeof result.value === 'string' ? result.value : '',
        ...(responseFormat ? { format: responseFormat } : {}),
      };
    },
  };

  return [
    chatCompletions,
    messages,
    imageGenerations,
    imagesLegacy,
    speech,
    speechModels,
    transcriptions,
    models,
  ];
}
