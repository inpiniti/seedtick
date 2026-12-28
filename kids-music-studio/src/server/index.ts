// kids-music-studio 로컬 API 서버 엔트리포인트 (Bun)

import { createApiHandler, createServices } from './app.ts';
import { reconcileInterruptedProjects } from './domain/project/ProjectStore.ts';
import { loadServerEnv } from './config/env.ts';

const env = loadServerEnv(process.env);
reconcileInterruptedProjects(createServices({ env }).store);
const handler = createApiHandler({ env });

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: env.port,
  fetch: handler,
  idleTimeout: 255,
});

console.log(`[kids-music-studio] API 서버가 http://127.0.0.1:${server.port} 에서 실행 중이에요.`);
console.log(`[kids-music-studio] 데이터 폴더: ${env.dataDir}`);
if (!env.gatewaySecret) {
  console.warn(
    '[kids-music-studio] REPORTIST_AI_GATEWAY_SECRET이 비어 있어요. 화면 오른쪽 위 ⚙ 설정에서 시크릿을 입력하거나 .env를 확인해 주세요.'
  );
}
