import { app } from './app.ts';
import { env } from './config/env.ts';
import { createHypeScheduler } from './domain/hypeScheduler.ts';
import { createJobRegistry } from './domain/jobs/registry.ts';

if (!env.apiGatewaySecret && env.isProduction) {
  console.warn('[api-gateway] API_GATEWAY_SECRET is not set; execute endpoints will return 503');
}
if (!env.upstreamGatewaySecret) {
  console.warn(
    '[api-gateway] REPORTIST_AI_GATEWAY_SECRET is not set; LLM jobs will fail upstream auth'
  );
}

if (import.meta.main) {
  const server = Bun.serve({ fetch: app.fetch, port: env.port });
  console.info(`[api-gateway] Server running on http://localhost:${server.port}`);

  // 하이프 일일 수집 스케줄러 (HYPE_DAILY_COLLECT=1 일 때만 켠다).
  const schedulerRegistry = createJobRegistry({ env });
  const collectJob = schedulerRegistry.get('youtube.hypeCollectDaily');
  createHypeScheduler({
    enabled: Boolean(env.hypeDailyCollect && collectJob),
    collect: async () => {
      if (!collectJob) throw new Error('youtube.hypeCollectDaily job not found');
      return collectJob.run({}, {});
    },
  }).start();
}

export default app;
