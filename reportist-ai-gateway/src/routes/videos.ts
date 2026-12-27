// videos.ts - POST /v1/videos/generations, GET /v1/videos/quota
// Hugging Face ZeroGPU Space(Lightricks LTX-2.3 Distilled 22B · 1× 저차감) 영상+오디오 생성 엔드포인트

import { Elysia, t } from 'elysia';
import { gatewayMediaStore } from '../domain/media/GatewayMediaStore.ts';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import {
  HUGGINGFACE_VIDEO_DEFAULT_SECONDS,
  HUGGINGFACE_VIDEO_MAX_SECONDS,
  HUGGINGFACE_VIDEO_MIN_SECONDS,
} from '../domain/video/HuggingFaceVideo.ts';

function openAiError(message: string, type: string, param: string | null, code: string) {
  return { error: { message, type, param, code } };
}

export const videosRoute = new Elysia()
  .get(
    '/v1/videos/quota',
    async ({ query }) => {
      const forceRefresh = query.refresh === '1' || query.refresh === 'true';
      const summary = await proxyService.getHuggingFaceQuotaSummary({ forceRefresh });
      return {
        object: 'video.quota',
        fetched_at: summary.fetchedAt,
        total_base_seconds: summary.totalBaseSeconds,
        total_remaining_seconds: summary.totalRemainingSeconds,
        total_used_seconds: summary.totalUsedSeconds,
        total_overquota_used_seconds: summary.totalOverquotaUsedSeconds,
        key_count: summary.keyCount,
        queried_ok_count: summary.queriedOkCount,
        available_key_count: summary.availableKeyCount,
        exhausted_key_count: summary.exhaustedKeyCount,
        best_key_hash: summary.bestKeyHash,
        keys: summary.keys.map((item) => ({
          key_hash: item.hash,
          key_alias: item.alias,
          masked: item.masked,
          ok: item.ok,
          base_seconds: item.baseSeconds,
          remaining_seconds: item.remainingSeconds,
          used_seconds: item.usedSeconds,
          overquota_used_seconds: item.overquotaUsedSeconds,
          resets_at: item.resetsAt,
          fetched_at: item.fetchedAt,
          error: item.error,
          locally_blocked: item.locallyBlocked,
          active_requests: item.activeRequests,
          selected_next: item.selectedNext,
        })),
      };
    },
    {
      detail: {
        summary: 'Video ZeroGPU Quota',
        description:
          '등록된 Hugging Face 키별 ZeroGPU 남은 GPU 시간(초)·사용량·초기화 시각과 자동 선택 1순위 키를 조회합니다.',
        tags: ['Videos'],
      },
    }
  )
  .post(
    '/v1/videos/generations',
    async ({ body, set }) => {
      const result = await proxyService.generateVideo({
        model: body.model,
        prompt: body.prompt,
        seconds: body.seconds,
        aspect_ratio: body.aspect_ratio,
        quality: body.quality,
        width: body.width,
        height: body.height,
        enhance_prompt: body.enhance_prompt,
        seed: body.seed,
        image: body.image,
        last_image: body.last_image,
        loop: body.loop,
      });

      if ('error' in result) {
        set.status = result.error.code === 'GATEWAY_MODEL_NOT_SUPPORTED' ? 400 : 503;
        return openAiError(result.error.message, 'server_error', null, result.error.code);
      }

      const responseFormat = body.response_format ?? 'mp4';
      if (responseFormat === 'json') {
        const base64 = Buffer.from(result.body).toString('base64');
        return {
          object: 'video.generation',
          created: Math.floor(Date.now() / 1000),
          model: result.model,
          seconds: result.seconds,
          width: result.width,
          height: result.height,
          aspect_ratio: result.aspectRatio,
          quality: result.quality,
          mode: result.mode,
          loop: result.loop,
          ...(result.seed !== undefined ? { seed: result.seed } : {}),
          ...(result.gpuUsage
            ? {
                gpu_usage: {
                  used_seconds: result.gpuUsage.usedSeconds ?? null,
                  remaining_seconds: result.gpuUsage.remainingSeconds ?? null,
                  base_seconds: result.gpuUsage.baseSeconds ?? null,
                  resets_at: result.gpuUsage.resetsAt ?? null,
                  overquota_used_seconds: result.gpuUsage.overquotaUsedSeconds ?? null,
                  key_hash: result.gpuUsage.keyHash,
                  key_alias: result.gpuUsage.keyAlias ?? null,
                },
              }
            : {}),
          content_type: result.contentType,
          data: [{ url: `data:${result.contentType};base64,${base64}` }],
        };
      }

      const videoFilename = `ltx-video-${result.seed ?? Date.now()}.mp4`;
      const storedVideo = gatewayMediaStore.put({
        bytes: result.body,
        contentType: result.contentType,
        filename: videoFilename,
      });

      const headers: Record<string, string> = {
        'Content-Type': result.contentType,
        'X-Video-Model': result.model,
        'X-Video-Seconds': String(result.seconds),
        'X-Video-Width': String(result.width),
        'X-Video-Height': String(result.height),
        'X-Video-Mode': result.mode,
        'X-Video-Loop': String(result.loop),
        ...(result.seed !== undefined ? { 'X-Video-Seed': String(result.seed) } : {}),
        ...(result.generationId ? { 'X-Generation-Id': result.generationId } : {}),
        ...(storedVideo ? { 'X-Video-Download-Url': storedVideo.downloadUrl } : {}),
        ...(result.gpuUsage?.keyHash ? { 'X-Video-Key-Hash': result.gpuUsage.keyHash } : {}),
        ...(result.gpuUsage?.usedSeconds !== undefined
          ? { 'X-ZeroGPU-Used-Seconds': String(result.gpuUsage.usedSeconds) }
          : {}),
        ...(result.gpuUsage?.remainingSeconds !== undefined
          ? { 'X-ZeroGPU-Remaining-Seconds': String(result.gpuUsage.remainingSeconds) }
          : {}),
        ...(result.gpuUsage?.baseSeconds !== undefined
          ? { 'X-ZeroGPU-Base-Seconds': String(result.gpuUsage.baseSeconds) }
          : {}),
        ...(result.gpuUsage?.resetsAt ? { 'X-ZeroGPU-Resets-At': result.gpuUsage.resetsAt } : {}),
        'Access-Control-Expose-Headers':
          'X-Video-Model, X-Video-Seconds, X-Video-Width, X-Video-Height, X-Video-Mode, X-Video-Loop, X-Video-Seed, X-Generation-Id, X-Video-Download-Url, X-Video-Key-Hash, X-ZeroGPU-Used-Seconds, X-ZeroGPU-Remaining-Seconds, X-ZeroGPU-Base-Seconds, X-ZeroGPU-Resets-At',
      };
      return new Response(result.body, { headers });
    },
    {
      body: t.Object({
        model: t.Optional(t.String()),
        prompt: t.String({ minLength: 1 }),
        seconds: t.Optional(
          t.Number({
            minimum: HUGGINGFACE_VIDEO_MIN_SECONDS,
            maximum: HUGGINGFACE_VIDEO_MAX_SECONDS,
          })
        ),
        aspect_ratio: t.Optional(t.Union([t.Literal('16:9'), t.Literal('9:16'), t.Literal('1:1')])),
        quality: t.Optional(t.Union([t.Literal('standard'), t.Literal('high')])),
        width: t.Optional(t.Number({ minimum: 256, maximum: 1536 })),
        height: t.Optional(t.Number({ minimum: 256, maximum: 1536 })),
        enhance_prompt: t.Optional(t.Boolean()),
        seed: t.Optional(t.Number()),
        image: t.Optional(t.String()),
        last_image: t.Optional(t.String()),
        loop: t.Optional(t.Boolean()),
        response_format: t.Optional(t.Union([t.Literal('mp4'), t.Literal('json')])),
      }),
      detail: {
        summary: 'Video Generation',
        description: `Hugging Face ZeroGPU Space(Lightricks LTX-2.3 Distilled 22B · 1× 저차감)로 동기화 오디오가 포함된 영상을 생성합니다. 기본값은 768×512 저차감 mp4 바이트(${HUGGINGFACE_VIDEO_DEFAULT_SECONDS}초, 1~${HUGGINGFACE_VIDEO_MAX_SECONDS}초)를 반환하며, image를 함께 보내면 이미지→영상(I2V), loop=true(또는 last_image 지정)이면 첫·끝 프레임을 고정해 카메라 흔들림 없는 무한 반복 루프 영상(First-Last-Frame, 동일 1× 저차감)을 생성합니다. response_format=json이면 data URL JSON을 반환합니다.`,
        tags: ['Videos'],
      },
    }
  );
