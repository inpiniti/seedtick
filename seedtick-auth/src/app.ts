// app.ts - seedtick-auth Elysia 앱 (공통 OPTIONS/health + Auth 라우트)
import { Elysia } from 'elysia';
import { authRoute } from './routes/auth.ts';

export const app = new Elysia()
  .options('/*', ({ set }) => {
    set.status = 204;
    return '';
  })
  .get('/health', () => ({ status: 'ok' }))
  .use(authRoute);
