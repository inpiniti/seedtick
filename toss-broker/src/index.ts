// index.ts - toss-broker 로컬 PC 데몬 엔트리포인트 (127.0.0.1:3100 전용)

import { createBrokerApp } from './app.ts';
import { loadBrokerEnv } from './config/env.ts';
import { SwingExecutor } from './engine/executor.ts';
import { ShadowLedger } from './engine/shadowLedger.ts';
import { StopMonitor } from './engine/stopMonitor.ts';
import { SupabaseSync } from './storage/supabaseSync.ts';
import { TossAuthManager } from './toss/authManager.ts';
import { getUsDateFromDt, isInFractionalOrderWindow } from './toss/marketCalendar.ts';
import { TossClient } from './toss/tossClient.ts';

declare const Bun: {
  serve: (options: {
    fetch: (req: Request) => Response | Promise<Response>;
    port: number;
    hostname: string;
  }) => { port: number; hostname: string };
};

const config = loadBrokerEnv();

const authManager = new TossAuthManager({
  clientId: config.tossClientId,
  clientSecret: config.tossClientSecret,
  initialToken: config.tossAccessToken,
  accountSeq: config.tossAccountSeq,
  restUrl: config.tossRestUrl,
});

const tossClient = new TossClient({
  authManager,
  restUrl: config.tossRestUrl,
  proxyUrl: config.tossProxyUrl,
});

const supabaseSync = new SupabaseSync({
  supabaseUrl: config.supabaseUrl,
  serviceRoleKey: config.supabaseServiceRoleKey,
});

const shadowLedger = new ShadowLedger({
  accountId: config.accountId,
  initialEquityUsd: config.shadowInitialEquityUsd,
});

const executor = new SwingExecutor({
  mode: config.swingMode,
  accountId: config.accountId,
  liveCapitalCapPct: config.liveCapitalCapPct,
  killSwitch: config.killSwitch,
  tossClient,
  supabaseSync,
  shadowLedger,
  discordWebhookUrl: config.discordWebhookUrl,
});

const stopMonitor = new StopMonitor({
  mode: config.swingMode,
  tossClient,
  supabaseSync,
  shadowLedger,
  executor,
});

const app = createBrokerApp({ config, authManager, tossClient, executor });

async function runScheduledTick(): Promise<void> {
  try {
    const usDate = getUsDateFromDt();
    const session = await tossClient.getUsCalendar(usDate);
    if (!isInFractionalOrderWindow(session)) return;
    if (!supabaseSync.isConfigured()) return;

    const pending = await supabaseSync.fetchLatestPendingPlan(config.swingMode);
    if (pending) {
      await executor.executePlan(pending, { dryRun: false });
    }
  } catch (error) {
    console.error('[toss-broker] 스케줄러 계획 소비 실패:', error);
  }
}

if (import.meta.main) {
  const server = Bun.serve({
    fetch: app.fetch,
    port: config.port,
    hostname: config.host,
  });
  stopMonitor.start(30_000);
  setInterval(() => {
    void runScheduledTick();
  }, 60_000);
  console.info(
    `[toss-broker] Running locally at http://${server.hostname}:${server.port} (mode=${config.swingMode})`
  );
}

export { app };
