// audio.ts - POST /v1/audio/speech, POST /v1/audio/transcriptions (OpenAI 표준 껍데기)
// 음성 합성/전사 모델이 아직 게이트웨이에 연결되지 않아 표준 요청 검증 후 503으로 응답한다.

import { Elysia, t } from 'elysia';

function openAiError(message: string, type: string, param: string | null, code: string) {
  return { error: { message, type, param, code } };
}

export const audioRoute = new Elysia()
  .post(
    '/v1/audio/speech',
    async ({ set }) => {
      set.status = 503;
      return openAiError(
        '사용 가능한 음성 합성(TTS) 모델이 설정되지 않았어요.',
        'server_error',
        null,
        'GATEWAY_MODEL_NOT_SUPPORTED'
      );
    },
    {
      body: t.Object({
        model: t.Optional(t.String()),
        input: t.String({ minLength: 1 }),
        voice: t.Optional(t.String()),
        instructions: t.Optional(t.String()),
        response_format: t.Optional(
          t.Union([
            t.Literal('mp3'),
            t.Literal('opus'),
            t.Literal('aac'),
            t.Literal('flac'),
            t.Literal('wav'),
            t.Literal('pcm'),
          ])
        ),
        speed: t.Optional(t.Number({ minimum: 0.25, maximum: 4 })),
        stream_format: t.Optional(t.Union([t.Literal('sse'), t.Literal('audio')])),
      }),
      detail: {
        summary: 'Speech (TTS shell)',
        description:
          'OpenAI 표준 음성 합성 엔드포인트 껍데기. TTS 모델이 연결되면 이 경로에서 오디오 바이트를 반환합니다.',
        tags: ['Audio'],
      },
    }
  )
  .post('/v1/audio/transcriptions', async ({ request, set }) => {
    const form = await request.formData().catch(() => null);
    if (!form) {
      set.status = 400;
      return openAiError(
        'multipart/form-data 본문(file, model)이 필요해요.',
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

    const model = form.get('model');
    if (!model || typeof model !== 'string') {
      set.status = 400;
      return openAiError(
        '전사 모델(model)이 필요해요.',
        'invalid_request_error',
        'model',
        'VALIDATION_ERROR'
      );
    }

    set.status = 503;
    return openAiError(
      '사용 가능한 음성 전사(STT) 모델이 설정되지 않았어요.',
      'server_error',
      null,
      'GATEWAY_MODEL_NOT_SUPPORTED'
    );
  });
