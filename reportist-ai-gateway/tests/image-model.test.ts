// tests/image-model.test.ts - 이미지 생성 껍데기 테스트 (기본 모델 없음)

import { describe, expect, it } from 'bun:test';
import { app } from '../src/app.ts';
import { modelService } from '../src/domain/models/ModelService.ts';
import { authHeader } from './test-auth.ts';

const REMOVED_IMAGE_MODEL_ID = 'recraft/recraft-v4.1-flash-v2:free';

describe('Image generation shell (no default model)', () => {
  it('ModelService no longer exposes the removed free Recraft model', async () => {
    const models = await modelService.getFreeModels();
    expect(models.some((m) => m.id === REMOVED_IMAGE_MODEL_ID)).toBe(false);
  });

  it('GET /v1/models does not include the removed image model', async () => {
    const response = await app.handle(new Request('http://localhost/v1/models', { method: 'GET' }));

    expect(response.status).toBe(200);
    const json = (await response.json()) as { data: Array<{ id: string }> };
    expect(json.data.some((m) => m.id === REMOVED_IMAGE_MODEL_ID)).toBe(false);
  });

  it('POST /v1/images without a model returns GATEWAY_MODEL_NOT_SUPPORTED', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/images', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ prompt: '파란 배경의 고양이 일러스트', aspect_ratio: '1:1', n: 1 }),
      })
    );

    expect(response.status).toBe(503);
    const json = (await response.json()) as { error: { code: string } };
    expect(json.error.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
  });

  it('POST /v1/images/generations without a model returns an OpenAI error envelope', async () => {
    const response = await app.handle(
      new Request('http://localhost/v1/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ prompt: '파란 배경의 고양이 일러스트', size: '1024x1024', n: 1 }),
      })
    );

    expect(response.status).toBe(503);
    const json = (await response.json()) as {
      error: { code: string; type: string; param: null };
    };
    expect(json.error.code).toBe('GATEWAY_MODEL_NOT_SUPPORTED');
    expect(json.error.type).toBe('server_error');
    expect(json.error.param).toBeNull();
  });
});
