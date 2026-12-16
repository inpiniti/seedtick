import { app } from './app.ts';
import { env } from './config/env.ts';

if (!env.apiGatewaySecret && env.nodeEnv === 'production') {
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
}

export default app;
