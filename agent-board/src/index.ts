// index.ts - Agent Board 로컬 러너 데몬 진입점

import { createDaemonApp } from './app.ts';
import { assertSupabaseConfigured, loadDaemonEnv } from './config/env.ts';
import { SupabaseStore } from './domain/db/SupabaseStore.ts';
import { createLogger } from './domain/logger.ts';
import { RunnerDaemon } from './domain/runner/RunnerDaemon.ts';

async function main(): Promise<void> {
  const logger = createLogger('main');
  const env = loadDaemonEnv();
  assertSupabaseConfigured(env);

  const store = new SupabaseStore(env.supabaseUrl, env.supabaseServiceRoleKey);
  const daemon = new RunnerDaemon(env, store);
  const app = createDaemonApp({ env, store, daemon });

  await daemon.start();

  app.listen({ hostname: env.host, port: env.port });
  logger.info('Agent Board 데몬 제어 서버 대기 중', {
    url: `http://${env.host}:${env.port}`,
    runnerKey: env.runnerKey,
  });

  const shutdown = async (): Promise<void> => {
    logger.info('종료 시그널 수신 — 데몬 정리 중');
    await daemon.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

if (import.meta.main) {
  main().catch((err) => {
    process.stderr.write(`데몬 실행 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
