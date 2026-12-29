import { createApiHandler } from './app';

// Vercel Bun 런타임 서버리스 함수 진입점이에요.
// 로컬의 Bun.serve(src/server/index.ts)와 같은 API 핸들러를 그대로 사용해요.
export function createVercelHandler(env: Record<string, string | undefined> = process.env) {
  return { fetch: createApiHandler({ env }) };
}

export default createVercelHandler();
