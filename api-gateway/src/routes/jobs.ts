import { Elysia, t } from 'elysia';
import type { ApiGatewayEnv } from '../config/env.ts';
import { JobError } from '../domain/errors.ts';
import type { JobRegistry } from '../domain/jobs/registry.ts';
import { isAuthTokenValid, safeEqualSecret } from '../lib/auth-token.ts';

function extractInput(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw JobError.invalid('request body must be a JSON object like { "input": { ... } }');
  }
  const record = body as Record<string, unknown>;
  if (record.input === undefined) return record;
  if (!record.input || typeof record.input !== 'object' || Array.isArray(record.input)) {
    throw JobError.invalid('input must be a JSON object');
  }
  return record.input as Record<string, unknown>;
}

function isAuthorized(headers: Record<string, string | undefined>, env: ApiGatewayEnv): boolean {
  const authorization = headers.authorization ?? '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  // 기존 API_GATEWAY_SECRET Bearer 인증 (timingSafeEqual 비교)
  if (safeEqualSecret(token, env.apiGatewaySecret)) return true;
  // AUTH_TOKEN_SECRET이 설정된 경우에만 유효한 seedtick-auth 토큰 Bearer도 허용한다.
  if (env.authTokenSecret && isAuthTokenValid(token, env.authTokenSecret)) return true;
  // 기존 동작 유지: 시크릿 미설정 시 프로덕션 외 환경만 허용한다.
  if (!env.apiGatewaySecret) return !env.isProduction;
  return false;
}

function errorBody(code: string, message: string, details?: unknown): Record<string, unknown> {
  return {
    ok: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
  };
}

export function createJobsRoute(env: ApiGatewayEnv, registry: JobRegistry) {
  const execute = async (
    jobId: string,
    body: unknown,
    headers: Record<string, string | undefined>,
    signal?: AbortSignal
  ) => {
    if (!env.apiGatewaySecret && env.isProduction) {
      throw JobError.configMissing('API_GATEWAY_SECRET is required in production');
    }
    if (!isAuthorized(headers, env)) {
      throw new JobError(401, 'UNAUTHORIZED', 'Invalid or missing API_GATEWAY_SECRET');
    }
    const job = registry.get(jobId);
    if (!job) throw new JobError(404, 'JOB_NOT_FOUND', `Unknown job: ${jobId}`);
    const input = extractInput(body);
    const started = Date.now();
    const output = await job.run(input, { signal, headers });
    return {
      ok: true as const,
      jobId: job.id,
      version: job.version,
      durationMs: Date.now() - started,
      output,
    };
  };

  return new Elysia()
    .get('/jobs', () => ({ object: 'list', data: registry.catalog() }))
    .get(
      '/jobs/:jobId',
      ({ params, set }) => {
        const job = registry.get(params.jobId);
        if (!job) {
          set.status = 404;
          return errorBody('JOB_NOT_FOUND', `Unknown job: ${params.jobId}`);
        }
        return {
          id: job.id,
          name: job.name,
          description: job.description,
          version: job.version,
          inputSchema: job.inputSchema,
          outputSchema: job.outputSchema,
        };
      },
      { params: t.Object({ jobId: t.String() }) }
    )
    .post(
      '/jobs/execute',
      async ({ body, headers, set, request }) => {
        try {
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            throw JobError.invalid(
              'request body must be a JSON object like { "jobId": "...", "input": { ... } }'
            );
          }
          const record = body as Record<string, unknown>;
          if (typeof record.jobId !== 'string' || !record.jobId) {
            throw JobError.invalid('jobId is required');
          }
          return await execute(record.jobId, record, headers, request.signal);
        } catch (err) {
          return handleError(err, set);
        }
      },
      { body: t.Any() }
    )
    .post(
      '/jobs/:jobId/execute',
      async ({ params, body, headers, set, request }) => {
        try {
          return await execute(params.jobId, body, headers, request.signal);
        } catch (err) {
          return handleError(err, set);
        }
      },
      { params: t.Object({ jobId: t.String() }), body: t.Any() }
    );
}

function handleError(err: unknown, set: { status?: number | string }): Record<string, unknown> {
  if (err instanceof JobError) {
    set.status = err.status;
    return errorBody(err.code, err.message, err.details);
  }
  console.error('[api-gateway] job execution failed:', err);
  set.status = 500;
  return errorBody('INTERNAL_ERROR', err instanceof Error ? err.message : 'Internal error');
}
