import { Elysia } from 'elysia';

// React Flow 잡 에디터(web/dist) 정적 서빙.
// 빌드 산출물이 없으면(로컬 서버만 실행) JSON 요약으로 폴백한다.
const MIME_BY_EXT: Record<string, string> = {
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  ico: 'image/x-icon',
  json: 'application/json',
  map: 'application/json',
  woff2: 'font/woff2',
  woff: 'font/woff',
};

export function createUiRoute(webDistDir: string, jobIds: string[]) {
  const indexFile = Bun.file(`${webDistDir}/index.html`);
  return new Elysia()
    .get('/', async () => {
      if (await indexFile.exists()) {
        return new Response(indexFile, {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return {
        ok: true,
        service: 'api-gateway',
        description: 'Reportist API Gateway job server (LLM jobs + Supabase CRUD)',
        ui: 'React Flow 에디터 빌드가 필요해요: api-gateway/web에서 bun run build',
        endpoints: {
          health: '/health',
          jobs: '/jobs',
          jobDetail: 'GET /jobs/:jobId',
          execute: 'POST /jobs/:jobId/execute',
        },
        jobs: jobIds,
      };
    })
    .get('/assets/:file', async ({ params, set }) => {
      const fileName = params.file;
      if (!/^[A-Za-z0-9._-]+$/.test(fileName) || fileName.includes('..')) {
        set.status = 404;
        return 'NOT_FOUND';
      }
      const file = Bun.file(`${webDistDir}/assets/${fileName}`);
      if (!(await file.exists())) {
        set.status = 404;
        return 'NOT_FOUND';
      }
      const ext = fileName.split('.').pop() ?? '';
      set.headers['content-type'] = MIME_BY_EXT[ext] ?? 'application/octet-stream';
      set.headers['cache-control'] = 'public, max-age=31536000, immutable';
      return file;
    });
}

export const DEFAULT_WEB_DIST_DIR = `${import.meta.dir}/../../web/dist`;
