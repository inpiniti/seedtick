// app.ts - 로컬 러너 제어 및 HTTP MCP 엔드포인트용 Elysia 앱

import { createHmac, timingSafeEqual } from 'node:crypto';
import { Elysia, t } from 'elysia';
import type { DaemonEnv } from './config/env.ts';
import type { RunnerDaemon } from './domain/runner/RunnerDaemon.ts';
import type { IBoardStore } from './domain/types.ts';
import { BoardMcpHandler } from './mcp/server.ts';

function isValidSeedtickAuthToken(token: string, secret: string): boolean {
  if (!secret || !token) return false;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) return false;
  if (!/^[A-Za-z0-9_-]+$/u.test(parts[1]) || !/^[A-Za-z0-9_-]+$/u.test(parts[2])) return false;
  const providedSig = Buffer.from(
    parts[2].replace(/-/gu, '+').replace(/_/gu, '/') + '='.repeat((4 - (parts[2].length % 4)) % 4),
    'base64'
  );
  const expectedSig = createHmac('sha256', secret).update(`v1.${parts[1]}`).digest();
  if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
    return false;
  }
  try {
    const payloadRaw = Buffer.from(
      parts[1].replace(/-/gu, '+').replace(/_/gu, '/') +
        '='.repeat((4 - (parts[1].length % 4)) % 4),
      'base64'
    ).toString('utf8');
    const payload = JSON.parse(payloadRaw) as Record<string, unknown>;
    return (
      payload.iss === 'seedtick-auth' &&
      payload.ver === 1 &&
      typeof payload.sub === 'string' &&
      payload.sub.trim().length > 0 &&
      typeof payload.exp === 'number' &&
      Number.isFinite(payload.exp) &&
      payload.exp > Math.floor(Date.now() / 1000)
    );
  } catch {
    return false;
  }
}

function safeEqualText(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

export function createDaemonApp(params: {
  env: DaemonEnv;
  store: IBoardStore;
  daemon: RunnerDaemon;
}) {
  const { env, store, daemon } = params;

  const verifyAuth = (authHeader: string | null): boolean => {
    if (!env.apiToken && !env.authTokenSecret) return true;
    if (!authHeader?.startsWith('Bearer ')) return false;
    const token = authHeader.slice(7).trim();
    if (!token) return false;
    if (env.apiToken && safeEqualText(token, env.apiToken)) return true;
    if (env.authTokenSecret && isValidSeedtickAuthToken(token, env.authTokenSecret)) return true;
    return false;
  };

  return new Elysia()
    .get('/health', () => ({
      ok: true,
      service: 'agent-board-daemon',
      runnerKey: env.runnerKey,
      activeRuns: daemon.getActiveRunCount(),
      timestamp: new Date().toISOString(),
    }))
    .get('/status', async ({ request, set }) => {
      if (!verifyAuth(request.headers.get('authorization'))) {
        set.status = 401;
        return { error: '인증 토큰이 올바르지 않습니다.' };
      }
      const [settings, latestUpgrade] = await Promise.all([
        store.getSystemSettings(),
        store.getLatestUpgradeCheck(),
      ]);
      return {
        runnerKey: env.runnerKey,
        activeRuns: daemon.getActiveRunCount(),
        settings,
        latestUpgrade,
      };
    })
    .post('/sync', async ({ request, set }) => {
      if (!verifyAuth(request.headers.get('authorization'))) {
        set.status = 401;
        return { error: '인증 토큰이 올바르지 않습니다.' };
      }
      const summary = await daemon.syncCapabilitiesAndModels();
      return { ok: true, ...summary };
    })
    .post('/upgrade-check', async ({ request, set }) => {
      if (!verifyAuth(request.headers.get('authorization'))) {
        set.status = 401;
        return { error: '인증 토큰이 올바르지 않습니다.' };
      }
      const check = await daemon.upgradeService.runCheck('manual');
      return { ok: true, check };
    })
    .post(
      '/mcp',
      async ({ body, request, set }) => {
        if (!verifyAuth(request.headers.get('authorization'))) {
          set.status = 401;
          return { error: '인증 토큰이 올바르지 않습니다.' };
        }
        // 신원·권한은 헤더가 아니라 DB에 등록된 에이전트 레코드에서만 결정한다.
        // - x-agent-role 헤더나 헤더 누락 시 기본 pm-chief로 승격하지 않는다(권한 상승 방지).
        // - API 토큰이 설정돼 있으면 위 verifyAuth에서 강제하고, 미설정이어도 등록되지 않은 slug는 거부한다.
        const slugHeader = (request.headers.get('x-agent-slug') ?? '').trim();
        if (!slugHeader) {
          set.status = 403;
          return { error: 'x-agent-slug 헤더로 등록된 에이전트를 지정해야 합니다.' };
        }
        const agent = await store.getAgentBySlug(slugHeader);
        if (!agent) {
          set.status = 403;
          return { error: `등록되지 않은 에이전트입니다: ${slugHeader}` };
        }
        const role = agent.role_type;

        const handler = new BoardMcpHandler(store, {
          agentId: agent.id,
          agentSlug: agent.slug,
          role,
          runId: request.headers.get('x-run-id'),
          agentBoardRoot: env.agentBoardRoot,
          workspaceRoot: env.workspaceRoot,
        });
        return handler.handleRpc(body);
      },
      {
        body: t.Object({
          jsonrpc: t.Optional(t.String()),
          id: t.Optional(t.Union([t.String(), t.Number(), t.Null()])),
          method: t.String(),
          params: t.Optional(t.Record(t.String(), t.Unknown())),
        }),
      }
    );
}
