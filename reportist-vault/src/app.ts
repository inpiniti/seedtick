import { timingSafeEqual } from 'node:crypto';
import { Elysia } from 'elysia';
import { env } from './config/env.ts';
import { extractBearerToken, verifyAuthToken } from './domain/auth/AuthToken.ts';
import { vaultUiRoute } from './routes/vault-ui.ts';

function isVaultSecretAuthorized(authorization: string | null | undefined): boolean {
  const expected = env.vaultAccessSecret;
  if (!expected || !authorization?.startsWith('Bearer ')) return false;

  const provided = authorization.slice(7);
  const providedBytes = Buffer.from(provided);
  const expectedBytes = Buffer.from(expected);
  return (
    providedBytes.length === expectedBytes.length && timingSafeEqual(providedBytes, expectedBytes)
  );
}

// Vault 접속 시크릿(Bearer)을 유지하면서, AUTH_TOKEN_SECRET이 설정된 경우
// seedtick-auth v1 토큰도 추가로 인정한다. 무효/만료/위조 토큰은 인증 실패로 본다.
function isAuthorized(authorization: string | null | undefined): boolean {
  if (isVaultSecretAuthorized(authorization)) return true;
  if (!env.authTokenSecret) return false;

  const bearer = extractBearerToken(authorization);
  return Boolean(bearer && verifyAuthToken(bearer, env.authTokenSecret).valid);
}

export const app = new Elysia()
  .onBeforeHandle({ as: 'global' }, ({ request, headers, set }) => {
    if (request.method === 'OPTIONS') return;

    const { pathname } = new URL(request.url);
    if (pathname === '/vault' || pathname === '/health') return;
    if (isAuthorized(headers.authorization)) return;

    set.status = 401;
    return {
      error: {
        code: 'UNAUTHORIZED',
        message: 'Auth로 로그인하거나 Vault 접속 시크릿을 확인해 주세요.',
      },
    };
  })
  .options('/*', ({ set }) => {
    set.status = 204;
    return '';
  })
  .get('/health', () => ({ status: 'ok' }))
  .use(vaultUiRoute);
