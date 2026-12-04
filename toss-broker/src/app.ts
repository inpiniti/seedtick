// app.ts - 로컬 전용 toss-broker Elysia HTTP API (Bearer 인증 필수)

import { Elysia, t } from 'elysia';
import type { BrokerEnvConfig } from './config/env.ts';
import type { DailyOrchestrator } from './engine/dailyOrchestrator.ts';
import type { SwingExecutor } from './engine/executor.ts';
import type { TossAuthManager } from './toss/authManager.ts';
import { getUsDateFromDt, isInFractionalOrderWindow } from './toss/marketCalendar.ts';
import type { TossClient } from './toss/tossClient.ts';
import type { SwingPlan } from './types.ts';

export interface BrokerAppDeps {
  config: BrokerEnvConfig;
  authManager: TossAuthManager;
  tossClient: TossClient;
  executor: SwingExecutor;
  orchestrator?: DailyOrchestrator;
}

export function createBrokerApp(deps: BrokerAppDeps) {
  const { config, authManager, tossClient, executor, orchestrator } = deps;

  return new Elysia()
    .get('/health', () => ({
      ok: true,
      service: 'toss-broker',
      mode: executor.getMode(),
      killSwitch: executor.isKillSwitchEnabled(),
      tokenRemainingSec: authManager.getTokenExpiryRemainingSec(),
    }))
    .group('/v1/broker', (app) =>
      app
        .onBeforeHandle(({ headers, set }) => {
          if (!config.brokerApiToken) {
            set.status = 503;
            return {
              error: {
                code: 'BROKER_TOKEN_NOT_CONFIGURED',
                message: 'BROKER_API_TOKEN 환경변수가 설정되지 않았습니다.',
              },
            };
          }
          const authHeader = headers.authorization;
          if (!authHeader?.startsWith('Bearer ') || authHeader.slice(7) !== config.brokerApiToken) {
            set.status = 401;
            return {
              error: {
                code: 'UNAUTHORIZED',
                message: '유효한 BROKER_API_TOKEN Bearer 토큰이 필요합니다.',
              },
            };
          }
        })
        .get('/status', async () => {
          const usDate = getUsDateFromDt();
          const session = await tossClient.getUsCalendar(usDate);
          return {
            mode: executor.getMode(),
            killSwitch: executor.isKillSwitchEnabled(),
            tokenRemainingSec: authManager.getTokenExpiryRemainingSec(),
            usDate,
            inFractionalWindow: isInFractionalOrderWindow(session),
            session,
            activeStops: executor.getActiveStops(),
            portfolio: executor.getLastPortfolio(),
          };
        })
        .post('/sync', async () => {
          const snapshot = await executor.syncPortfolioSnapshot();
          return { ok: true, snapshot };
        })
        .get('/orchestrator', () => ({
          enabled: orchestrator?.isEnabled() ?? false,
          completedKeys: orchestrator?.getCompletedKeys() ?? [],
        }))
        .post(
          '/run-cycle',
          async ({ body, set }) => {
            if (!orchestrator) {
              set.status = 503;
              return { ok: false, error: 'ORCHESTRATOR_NOT_CONFIGURED' };
            }
            const result = await orchestrator.runCycle(new Date(), body?.force ?? false);
            return {
              ok: result.steps.every((s) => s.ok),
              ...result,
            };
          },
          {
            body: t.Optional(t.Object({ force: t.Optional(t.Boolean()) })),
          }
        )
        .post(
          '/execute',
          async ({ body, set }) => {
            try {
              const result = await executor.executePlan(
                body.plan ? (body.plan as unknown as SwingPlan) : undefined,
                {
                  dryRun: body.dryRun ?? true,
                  planId: body.plan_id,
                }
              );
              return { ok: true, result };
            } catch (error) {
              set.status = 400;
              return {
                ok: false,
                error: error instanceof Error ? error.message : '계획 실행 실패',
              };
            }
          },
          {
            body: t.Object({
              plan_id: t.Optional(t.String()),
              dryRun: t.Optional(t.Boolean()),
              plan: t.Optional(t.Record(t.String(), t.Unknown())),
            }),
          }
        )
        .post(
          '/kill-switch',
          ({ body }) => {
            executor.setKillSwitch(body.enabled);
            return {
              ok: true,
              killSwitch: executor.isKillSwitchEnabled(),
            };
          },
          {
            body: t.Object({
              enabled: t.Boolean(),
            }),
          }
        )
    );
}
