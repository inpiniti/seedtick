// AuthToken.ts - seedtick-auth v1 서명 토큰 검증 (다른 서비스와 공유하는 계약)
// 토큰 형식: v1.<payloadB64Url>.<signatureB64Url> (패딩 없는 base64url)
// payload(JSON): {"iss":"seedtick-auth","sub":"<loginId>","iat":<unixSec>,"exp":<unixSec>,"ver":1}
// signature = base64url(HMAC-SHA256(key=AUTH_TOKEN_SECRET, data="v1.<payloadB64Url>"))

import { createHmac, timingSafeEqual } from 'node:crypto';

export const AUTH_TOKEN_PREFIX = 'v1';
export const AUTH_TOKEN_ISSUER = 'seedtick-auth';
export const AUTH_TOKEN_VERSION = 1;

export interface AuthTokenPayload {
  iss: string;
  sub: string;
  iat: number;
  exp: number;
  ver: number;
}

export type AuthTokenFailureReason =
  | 'secret_missing'
  | 'malformed'
  | 'invalid_signature'
  | 'issuer_mismatch'
  | 'version_mismatch'
  | 'expired'
  | 'missing_subject';

export type AuthTokenResult =
  | { valid: true; payload: AuthTokenPayload }
  | { valid: false; reason: AuthTokenFailureReason };

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function decodeBase64Url(input: string): Buffer | null {
  if (!input || !BASE64URL_RE.test(input)) return null;
  try {
    return Buffer.from(input, 'base64url');
  } catch {
    return null;
  }
}

// 길이가 다르면 timingSafeEqual이 던지므로 먼저 거른다.
function safeEqualBytes(a: Buffer, b: Buffer): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** 시크릿 문자열을 timingSafeEqual로 비교한다 (게이트웨이 시크릿 비교용). */
export function safeEqualSecret(given: string, expected: string): boolean {
  if (!given || !expected) return false;
  return safeEqualBytes(Buffer.from(given, 'utf8'), Buffer.from(expected, 'utf8'));
}

/**
 * auth 토큰을 검증한다. 실패하면 사유 코드를 함께 돌려준다.
 * @param nowSec 현재 시각(초). 기본값은 시스템 시각.
 */
export function verifyAuthToken(
  token: string,
  secret: string,
  nowSec: number = Math.floor(Date.now() / 1000)
): AuthTokenResult {
  if (!secret) return { valid: false, reason: 'secret_missing' };
  if (!token) return { valid: false, reason: 'malformed' };

  const parts = token.split('.');
  if (parts.length !== 3) return { valid: false, reason: 'malformed' };
  const [prefix, payloadB64, signatureB64] = parts;
  if (prefix !== AUTH_TOKEN_PREFIX || !payloadB64 || !signatureB64) {
    return { valid: false, reason: 'malformed' };
  }

  const signature = decodeBase64Url(signatureB64);
  if (!signature) return { valid: false, reason: 'malformed' };

  const expected = createHmac('sha256', secret)
    .update(`${AUTH_TOKEN_PREFIX}.${payloadB64}`)
    .digest();
  if (!safeEqualBytes(signature, expected)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  const payloadBuf = decodeBase64Url(payloadB64);
  if (!payloadBuf) return { valid: false, reason: 'malformed' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    return { valid: false, reason: 'malformed' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, reason: 'malformed' };
  }

  const record = parsed as Record<string, unknown>;
  if (record.iss !== AUTH_TOKEN_ISSUER) return { valid: false, reason: 'issuer_mismatch' };
  if (record.ver !== AUTH_TOKEN_VERSION) return { valid: false, reason: 'version_mismatch' };
  if (typeof record.exp !== 'number' || !Number.isFinite(record.exp) || record.exp <= nowSec) {
    return { valid: false, reason: 'expired' };
  }
  if (typeof record.sub !== 'string' || !record.sub.trim()) {
    return { valid: false, reason: 'missing_subject' };
  }

  return {
    valid: true,
    payload: {
      iss: AUTH_TOKEN_ISSUER,
      sub: record.sub,
      iat: typeof record.iat === 'number' && Number.isFinite(record.iat) ? record.iat : 0,
      exp: record.exp,
      ver: AUTH_TOKEN_VERSION,
    },
  };
}

/** 유효한 auth 토큰인지 불린으로만 돌려준다. */
export function isAuthTokenValid(token: string, secret: string, nowSec?: number): boolean {
  return verifyAuthToken(token, secret, nowSec).valid;
}
