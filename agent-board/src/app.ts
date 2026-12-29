// app.ts - 로컬 러너 제어 및 HTTP MCP 엔드포인트용 Elysia 앱

import { Elysia, t } from 'elysia';
import type { DaemonEnv } from './config/env.ts';
import type { RunnerDaemon } from './domain/runner/RunnerDaemon.ts';
import type { IBoardStore } from './domain/types.ts';
import { BoardMcpHandler } from './mcp/server.ts';

export function createDaemonApp(params: {
  env: DaemonEnv;
  store: IBoardStore;
  daemon: RunnerDaemon;
}) {
  const { env, store, daemon } = params;

  const verifyAuth = (authHeader: string | null): boolean => {
    if (!env.apiToken) return true;
    return authHeader === `Bearer ${env.apiToken}`;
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
        const roleHeader = request.headers.get('x-agent-role');
        const slugHeader = request.headers.get('x-agent-slug') ?? 'pm-chief';
        const role = roleHeader === 'subagent' ? 'subagent' : 'pm';
        const agent = await store.getAgentBySlug(slugHeader);

        const handler = new BoardMcpHandler(store, {
          agentId: agent?.id ?? null,
          agentSlug: slugHeader,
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
