import { timingSafeEqual } from 'node:crypto';
import { Elysia } from 'elysia';
import { env } from './config/env.ts';
import { vaultUiRoute } from './routes/vault-ui.ts';

function isAuthorized(authorization: string | undefined): boolean {
  const expected = env.vaultAccessSecret;
  if (!expected || !authorization?.startsWith('Bearer ')) return false;

  const provided = authorization.slice(7);
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);
  return (
    providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes)
  );
}

export const app = new Elysia()
  .onBeforeHandle({ as: 'global' }, ({ request, headers, set }) => {
    if (request.method === 'OPTIONS') return;

    const { pathname } = new URL(request.url);
    if (pathname === '/' || pathname === '/vault' || pathname === '/health') return;
    if (isAuthorized(headers.authorization)) return;

    set.status = 401;
    return {
      error: {
        code: 'UNAUTHORIZED',
        message: 'Vault 접속 시크릿을 확인해 주세요.',
      },
    };
  })
  .options('/*', ({ set }) => {
    set.status = 204;
    return '';
  })
  .get('/health', () => ({ status: 'ok' }))
  .use(vaultUiRoute);
