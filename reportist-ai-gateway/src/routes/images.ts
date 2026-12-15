// images.ts - POST /v1/images/generations (OpenAI 표준) + POST /v1/images (레거시 껍데기)

import { Elysia, t } from 'elysia';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import type { ImageGenerationRequest, ImageGenerationResponse } from '../domain/types.ts';

const ASPECT_RATIO_SCHEMA = t.Union([
  t.Literal('1:1'),
  t.Literal('2:1'),
  t.Literal('1:2'),
  t.Literal('3:2'),
  t.Literal('2:3'),
  t.Literal('4:3'),
  t.Literal('3:4'),
  t.Literal('5:4'),
  t.Literal('4:5'),
  t.Literal('16:9'),
  t.Literal('9:16'),
  t.Literal('auto'),
]);

const IMAGE_BODY_SCHEMA = t.Object({
  model: t.Optional(t.String()),
  prompt: t.String({ minLength: 1 }),
  n: t.Optional(t.Integer({ minimum: 1, maximum: 6 })),
  aspect_ratio: t.Optional(ASPECT_RATIO_SCHEMA),
  // OpenAI 표준 필드. size는 aspect_ratio로 변환하고 나머지는 업스트림이 무시 가능한 값만 받는다.
  size: t.Optional(
    t.Union([
      t.Literal('256x256'),
      t.Literal('512x512'),
      t.Literal('1024x1024'),
      t.Literal('1792x1024'),
      t.Literal('1024x1792'),
      t.Literal('auto'),
    ])
  ),
  response_format: t.Optional(t.Union([t.Literal('url'), t.Literal('b64_json')])),
  quality: t.Optional(t.String()),
  style: t.Optional(t.Union([t.Literal('vivid'), t.Literal('natural')])),
  user: t.Optional(t.String()),
});

/** OpenAI size 문자열을 OpenRouter aspect_ratio로 변환한다. */
export function sizeToAspectRatio(size?: string): string | undefined {
  switch (size) {
    case '256x256':
    case '512x512':
    case '1024x1024':
      return '1:1';
    case '1792x1024':
      return '16:9';
    case '1024x1792':
      return '9:16';
    case 'auto':
      return 'auto';
    default:
      return undefined;
  }
}

function toImageRequest(body: Record<string, unknown>): ImageGenerationRequest {
  const request = body as unknown as ImageGenerationRequest;
  return {
    ...request,
    aspect_ratio: request.aspect_ratio ?? sizeToAspectRatio(request.size),
  };
}

/** 내부 응답(data URL + mediaType)을 OpenAI 표준 응답(b64_json/url)으로 변환한다. */
export function toOpenAiImageResponse(
  result: ImageGenerationResponse,
  responseFormat?: string
): { created: number; data: Array<{ b64_json?: string; url?: string }> } {
  return {
    created: result.created,
    data: result.data.map((item) => {
      if (responseFormat === 'url') return { url: item.url };
      const match = item.url.match(/^data:[^;,]+;base64,(.*)$/);
      // data URL이 아닌 http URL만 온 경우에는 변환할 수 없어 url을 그대로 돌려준다.
      return match ? { b64_json: match[1] } : { url: item.url };
    }),
  };
}

async function handleImageGeneration(
  body: Record<string, unknown>,
  set: { status?: number | string },
  openAiShape: boolean
) {
  const request = toImageRequest(body);
  const result = await proxyService.generateImage(request);

  if ('error' in result) {
    set.status = 503;
    if (!openAiShape) return result;
    return {
      error: {
        message: result.error.message,
        type: 'server_error',
        param: null,
        code: result.error.code,
      },
    };
  }

  if (!openAiShape) return result;
  return toOpenAiImageResponse(result, request.response_format);
}

export const imagesRoute = new Elysia()
  .post(
    '/v1/images/generations',
    async ({ body, set }) => handleImageGeneration(body as Record<string, unknown>, set, true),
    {
      body: IMAGE_BODY_SCHEMA,
      detail: {
        summary: 'Generate Image (OpenAI)',
        description:
          'OpenAI 표준 이미지 생성 엔드포인트. size/response_format을 지원하며 응답은 data[].b64_json|url 형태입니다. 현재 기본 모델은 없어 model 명시가 필요할 수 있습니다.',
        tags: ['Images'],
      },
    }
  )
  .post(
    '/v1/images',
    async ({ body, set }) => handleImageGeneration(body as Record<string, unknown>, set, false),
    {
      body: IMAGE_BODY_SCHEMA,
      detail: {
        summary: 'Generate Image (legacy)',
        description:
          '레거시 이미지 생성 엔드포인트(OpenRouter 스타일). 결과는 data URL로 반환됩니다.',
        tags: ['Images'],
      },
    }
  );
