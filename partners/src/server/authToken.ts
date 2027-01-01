import { createHmac, timingSafeEqual } from 'node:crypto';

const AUTH_TOKEN_PREFIX = 'v1';
const AUTH_TOKEN_ISSUER = 'seedtick-auth';
const AUTH_TOKEN_VERSION = 1;

export type SeedtickAuthVerifyResult =
  | { valid: true; sub: string; exp: number }
  | { valid: false };

function decodeBase64Url(value: string): Buffer | null {
  if (!value || !/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  const base64 = value.replace(/-/gu, '+').replace(/_/gu, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/iu.exec(header.trim());
  const token = match?.[1]?.trim();
  return token ? token : null;
}

/** `seedtick-auth` 중앙 서비스가 서명한 v1 토큰을 검증한다. */
export function verifySeedtickAuthToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): SeedtickAuthVerifyResult {
  const cleanSecret = secret.trim();
  if (!cleanSecret || !token) return { valid: false };

  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== AUTH_TOKEN_PREFIX || !parts[1] || !parts[2]) {
    return { valid: false };
  }

  const providedSig = decodeBase64Url(parts[2]);
  if (!providedSig) return { valid: false };

  const expectedSig = createHmac('sha256', cleanSecret)
    .update(`${AUTH_TOKEN_PREFIX}.${parts[1]}`)
    .digest();
  if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
    return { valid: false };
  }

  const payloadBytes = decodeBase64Url(parts[1]);
  if (!payloadBytes) return { valid: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    return { valid: false };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { valid: false };

  const record = parsed as Record<string, unknown>;
  if (
    record.iss !== AUTH_TOKEN_ISSUER ||
    record.ver !== AUTH_TOKEN_VERSION ||
    typeof record.sub !== 'string' ||
    !record.sub.trim() ||
    typeof record.iat !== 'number' ||
    !Number.isFinite(record.iat) ||
    typeof record.exp !== 'number' ||
    !Number.isFinite(record.exp)
  ) {
    return { valid: false };
  }
  if (record.exp <= nowSeconds) return { valid: false };

  return { valid: true, sub: record.sub.trim(), exp: record.exp };
}
