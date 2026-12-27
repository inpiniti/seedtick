// audio.ts - POST /v1/audio/speech, POST /v1/audio/transcriptions (OpenAI 표준)
// + POST /v1/audio/music (Hugging Face ZeroGPU 음악 생성, 음성 합성과 같은 응답 형태)

import { Elysia, t } from 'elysia';
import { modelService } from '../domain/models/ModelService.ts';
import {
  HUGGINGFACE_MUSIC_DEFAULT_SECONDS,
  HUGGINGFACE_MUSIC_MAX_SECONDS,
  HUGGINGFACE_MUSIC_MIN_SECONDS,
} from '../domain/music/HuggingFaceMusic.ts';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import type { TranscriptionResponse } from '../domain/types.ts';

function openAiError(message: string, type: string, param: string | null, code: string) {
  return { error: { message, type, param, code } };
}

function formatTimestamp(seconds: number, separator: ',' | '.'): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  const pad = (v: number, w = 2) => String(v).padStart(w, '0');
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}${separator}${pad(ms, 3)}`;
}

/** verbose_json segments를 SRT/VTT 자막 본문으로 변환한다. */
export function segmentsToSubtitles(
  segments: Array<{ start: number; end: number; text: string }>,
  format: 'srt' | 'vtt'
): string {
  const separator = format === 'srt' ? ',' : '.';
  const cues = segments.map((seg, i) => {
    const timing = `${formatTimestamp(seg.start, separator)} --> ${formatTimestamp(seg.end, separator)}`;
    return format === 'srt' ? `${i + 1}\n${timing}\n${seg.text}` : `${timing}\n${seg.text}`;
  });
  return `${format === 'vtt' ? 'WEBVTT\n\n' : ''}${cues.join('\n\n')}\n`;
}

export const audioRoute = new Elysia()
  .get('/v1/audio/speech/models', async ({ query, set }) => {
    const model = typeof query.model === 'string' ? query.model.trim() : '';
    if (!model) {
      set.status = 400;
      return openAiError(
        '어떤 모델의 음성 목록인지 model 쿼리가 필요해요.',
        'invalid_request_error',
        'model',
        'VALIDATION_ERROR'
      );
    }
    const catalog = await modelService.getSpeechVoices(model);
    if (!catalog) {
      set.status = 502;
      return openAiError(
        `모델 '${model}'의 음성 목록을 가져올 수 없어요. 모델 ID를 확인해 주세요.`,
        'server_error',
        'model',
        'SPEECH_CATALOG_UNAVAILABLE'
      );
    }
    return {
      object: 'list',
      model: catalog.model,
      voice_type: catalog.voiceType,
      voices: catalog.voices,
      response_formats: catalog.responseFormats,
      timestamp_granularities: catalog.timestampGranularities,
      languages: catalog.languages,
      language_option: catalog.languageOption
        ? { provider: catalog.languageOption.provider, field: catalog.languageOption.field }
        : null,
    };
  })
  .post(
    '/v1/audio/speech',
    async ({ body, set }) => {
      const result = await proxyService.generateSpeech({
        model: body.model,
        input: body.input,
        voice: body.voice,
        language: body.language,
        instructions: body.instructions,
        response_format: body.response_format,
        speed: body.speed,
        stream_format: body.stream_format,
        output_delivery: body.output_delivery,
        timestamp_granularities: body.timestamp_granularities,
      });

      if ('error' in result) {
        set.status = 503;
        return openAiError(result.error.message, 'server_error', null, result.error.code);
      }

      if (result.contentType.includes('json')) {
        return new Response(new TextDecoder().decode(result.body), {
          headers: { 'Content-Type': result.contentType },
        });
      }

      return new Response(result.body, {
        headers: {
          'Content-Type': result.contentType,
          ...(result.generationId ? { 'X-Generation-Id': result.generationId } : {}),
        },
      });
    },
    {
      body: t.Object({
        model: t.Optional(t.String()),
        input: t.String({ minLength: 1 }),
        voice: t.Optional(t.String()),
        language: t.Optional(t.String()),
        instructions: t.Optional(t.String()),
        response_format: t.Optional(
          t.Union([t.Literal('mp3'), t.Literal('pcm'), t.Literal('wav')])
        ),
        speed: t.Optional(t.Number({ minimum: 0.25, maximum: 4 })),
        stream_format: t.Optional(t.Union([t.Literal('sse'), t.Literal('audio')])),
        output_delivery: t.Optional(t.Union([t.Literal('stream'), t.Literal('url')])),
        timestamp_granularities: t.Optional(
          t.Array(t.Union([t.Literal('word'), t.Literal('character')]))
        ),
      }),
      detail: {
        summary: 'Speech (TTS)',
        description:
          'OpenAI 표준 음성 합성 엔드포인트. 기본값은 mp3 오디오 바이트를 반환하며 model이 없으면 무료 TTS 모델을 자동 선택합니다.',
        tags: ['Audio'],
      },
    }
  )
  .get(
    '/v1/audio/music/quota',
    async ({ query }) => {
      const forceRefresh = query.refresh === '1' || query.refresh === 'true';
      const summary = await proxyService.getHuggingFaceQuotaSummary({ forceRefresh });
      return {
        object: 'audio.music.quota',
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
        summary: 'Music ZeroGPU Quota',
        description:
          '등록된 Hugging Face 키별 ZeroGPU 남은 GPU 시간(초)·사용량·초기화 시각과 자동 선택 1순위 키를 조회합니다.',
        tags: ['Audio'],
      },
    }
  )
  .post(
    '/v1/audio/music',
    async ({ body, set }) => {
      const result = await proxyService.generateMusic({
        model: body.model,
        prompt: body.prompt,
        lyrics: body.lyrics,
        seconds: body.seconds,
        seed: body.seed,
      });

      if ('error' in result) {
        set.status = result.error.code === 'GATEWAY_MODEL_NOT_SUPPORTED' ? 400 : 503;
        return openAiError(result.error.message, 'server_error', null, result.error.code);
      }

      const responseFormat = body.response_format ?? 'mp3';
      if (responseFormat === 'json') {
        const base64 = Buffer.from(result.body).toString('base64');
        return {
          object: 'audio.music',
          created: Math.floor(Date.now() / 1000),
          model: result.model,
          seconds: result.seconds,
          requested_seconds: result.requestedSeconds ?? result.seconds,
          ...(result.actualSeconds !== undefined ? { actual_seconds: result.actualSeconds } : {}),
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

      const headers: Record<string, string> = {
        'Content-Type': result.contentType,
        'X-Music-Model': result.model,
        'X-Music-Seconds': String(result.seconds),
        'X-Music-Requested-Seconds': String(result.requestedSeconds ?? result.seconds),
        ...(result.actualSeconds !== undefined
          ? { 'X-Music-Actual-Seconds': String(result.actualSeconds) }
          : {}),
        ...(result.seed !== undefined ? { 'X-Music-Seed': String(result.seed) } : {}),
        ...(result.generationId ? { 'X-Generation-Id': result.generationId } : {}),
        ...(result.gpuUsage?.keyHash ? { 'X-Music-Key-Hash': result.gpuUsage.keyHash } : {}),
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
          'X-Music-Model, X-Music-Seconds, X-Music-Requested-Seconds, X-Music-Actual-Seconds, X-Music-Seed, X-Generation-Id, X-Music-Key-Hash, X-ZeroGPU-Used-Seconds, X-ZeroGPU-Remaining-Seconds, X-ZeroGPU-Base-Seconds, X-ZeroGPU-Resets-At',
      };
      return new Response(result.body, { headers });
    },
    {
      body: t.Object({
        model: t.Optional(t.String()),
        prompt: t.String({ minLength: 1 }),
        lyrics: t.Optional(t.String()),
        seconds: t.Optional(
          t.Number({
            minimum: HUGGINGFACE_MUSIC_MIN_SECONDS,
            maximum: HUGGINGFACE_MUSIC_MAX_SECONDS,
          })
        ),
        seed: t.Optional(t.Number()),
        response_format: t.Optional(t.Union([t.Literal('mp3'), t.Literal('json')])),
      }),
      detail: {
        summary: 'Music Generation',
        description: `Hugging Face ZeroGPU Space(ACE-Music V1 Flash)로 음악을 생성합니다. 등록된 Hugging Face 키 중 ZeroGPU 잔여 시간이 가장 긴 키를 자동 선택하며, 기본값은 mp3 오디오 바이트(${HUGGINGFACE_MUSIC_DEFAULT_SECONDS}초, 최대 ${HUGGINGFACE_MUSIC_MAX_SECONDS}초)를 반환하고 response_format=json이면 data URL JSON을 반환합니다.`,
        tags: ['Audio'],
      },
    }
  )
  .post('/v1/audio/transcriptions', async ({ request, set }) => {
    const form = await request.formData().catch(() => null);
    if (!form) {
      set.status = 400;
      return openAiError(
        'multipart/form-data 본문(file)이 필요해요.',
        'invalid_request_error',
        'file',
        'VALIDATION_ERROR'
      );
    }

    const file = form.get('file');
    if (!file || typeof file === 'string') {
      set.status = 400;
      return openAiError(
        '전사할 오디오 파일(file)이 필요해요.',
        'invalid_request_error',
        'file',
        'VALIDATION_ERROR'
      );
    }

    const textField = (name: string): string | undefined => {
      const value = form.get(name);
      return typeof value === 'string' && value ? value : undefined;
    };
    const responseFormat = textField('response_format');
    const wantsSubtitles = responseFormat === 'srt' || responseFormat === 'vtt';

    const result = await proxyService.transcribe({
      model: textField('model'),
      file,
      filename: file instanceof File ? file.name : undefined,
      language: textField('language'),
      prompt: textField('prompt'),
      temperature: (() => {
        const raw = textField('temperature');
        const parsed = raw ? Number.parseFloat(raw) : Number.NaN;
        return Number.isFinite(parsed) ? parsed : undefined;
      })(),
      // OpenRouter는 json/verbose_json만 받으므로 자막 형식은 verbose로 받아 변환한다.
      response_format: wantsSubtitles ? 'verbose_json' : responseFormat,
      timestamp_granularities: form
        .getAll('timestamp_granularities[]')
        .filter((v): v is string => typeof v === 'string'),
      diarize: textField('diarize') === 'true',
      keyterms: form.getAll('keyterms[]').filter((v): v is string => typeof v === 'string'),
    });

    if ('error' in result) {
      set.status = 503;
      return openAiError(result.error.message, 'server_error', null, result.error.code);
    }

    const transcription = result as TranscriptionResponse;
    if (responseFormat === 'text') {
      return new Response(transcription.text ?? '', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    if (wantsSubtitles) {
      const segments = Array.isArray(transcription.segments) ? transcription.segments : [];
      const body =
        segments.length > 0
          ? segmentsToSubtitles(segments, responseFormat)
          : `${transcription.text ?? ''}\n`;
      return new Response(body, {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    return transcription;
  });
