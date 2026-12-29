import { describe, expect, test } from 'bun:test';
import { createVercelHandler } from '../src/server/vercel';

describe('Vercel 서버리스 진입점', () => {
  test('공용 API 핸들러로 /api/keywords 요청을 처리한다', async () => {
    const handler = createVercelHandler({});
    const response = await handler.fetch(new Request('https://partners.example.com/api/keywords'));

    expect(response.status).toBe(503);
    const body = (await response.json()) as { error?: string };
    expect(body.error).toContain('NAVER_CLIENT_ID');
  });

  test('알 수 없는 API 경로는 404를 돌려준다', async () => {
    const handler = createVercelHandler({});
    const response = await handler.fetch(new Request('https://partners.example.com/api/unknown'));

    expect(response.status).toBe(404);
  });
});
