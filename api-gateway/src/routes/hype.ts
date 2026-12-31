import { Elysia } from 'elysia';
import type { ApiGatewayEnv } from '../config/env.ts';
import { JobError } from '../domain/errors.ts';
import { HypeArchiveService } from '../domain/hypeArchive.ts';

/**
 * 하이프 아카이브 공개 조회 API (인증 불필요, service_role 키는 서버에만 둔다).
 * - GET /hype/dates            수집된 날짜 목록 (최신순)
 * - GET /hype/snapshot?date=…  날짜 스냅샷 + 전일 순위 맵
 * 미설정 시 503 CONFIG_MISSING을 반환한다.
 */
export function createHypeRoute(env: ApiGatewayEnv, fetchImpl?: typeof fetch) {
  const service = new HypeArchiveService(env, fetchImpl);

  const toErrorResponse = (set: { status?: number | string }, cause: unknown) => {
    if (cause instanceof JobError) {
      set.status = cause.status;
      return {
        error: {
          code: cause.code,
          message: cause.message,
          ...(cause.details !== undefined ? { details: cause.details } : {}),
        },
      };
    }
    set.status = 500;
    return {
      error: {
        code: 'INTERNAL_ERROR',
        message: cause instanceof Error ? cause.message : String(cause),
      },
    };
  };

  return new Elysia()
    .get('/hype/dates', async ({ set }) => {
      try {
        return { data: await service.listDates() };
      } catch (cause) {
        return toErrorResponse(set, cause);
      }
    })
    .get('/hype/snapshot', async ({ query, set }) => {
      const date = query.date ?? '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        set.status = 400;
        return { error: { code: 'VALIDATION_ERROR', message: 'date query must be YYYY-MM-DD' } };
      }
      try {
        const snapshot = await service.getSnapshot(date);
        if (!snapshot) {
          set.status = 404;
          return { error: { code: 'NOT_FOUND', message: `No hype snapshot for ${date}` } };
        }
        return snapshot;
      } catch (cause) {
        return toErrorResponse(set, cause);
      }
    });
}
