// app.ts - seedtick-auth Elysia 앱 (공통 OPTIONS/health + Auth 라우트)
import { Elysia } from 'elysia';
import { authRoute, buildAllowedCorsHeaders } from './routes/auth.ts';

export const app = new Elysia()
  .options('/*', ({ request }) => {
    return new Response(null, {
      status: 204,
      headers: buildAllowedCorsHeaders(request),
    });
  })
  .get('/health', () => ({ status: 'ok' }))
  .use(authRoute);
