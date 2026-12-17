import { Elysia } from 'elysia';
import { JobError } from '../domain/errors.ts';
import type { JobRegistry } from '../domain/jobs/registry.ts';

/**
 * 모델 목록 프록시. 잡 에디터의 모델 선택기(Combobox)가
 * 업스트림 게이트웨이 `GET /v1/models`를 직접 부르지 않고 같은 출처에서 가져간다.
 * 잡 카탈로그(GET /jobs)와 같이 공개로 둔다 (업스트림 시크릿은 서버 쪽에서만 쓴다).
 */
export function createModelsRoute(registry: JobRegistry) {
  return new Elysia().get('/models', async ({ request, set }) => {
    try {
      const data = await registry.listModels(request.signal);
      return { object: 'list', data, total: data.length };
    } catch (err) {
      if (err instanceof JobError) {
        set.status = err.status;
        return {
          ok: false,
          error: { code: err.code, message: err.message, details: err.details },
        };
      }
      console.error('[api-gateway] model list failed:', err);
      set.status = 502;
      return {
        ok: false,
        error: {
          code: 'UPSTREAM_ERROR',
          message: err instanceof Error ? err.message : 'model list failed',
        },
      };
    }
  });
}
