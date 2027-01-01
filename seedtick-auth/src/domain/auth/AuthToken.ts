// AuthToken.ts - 중앙 Auth v1 토큰 서명/검증 순수 함수
// 형식: v1.<payloadB64Url>.<signatureB64Url>
// 서명: base64url(HMAC-SHA256(AUTH_TOKEN_SECRET, "v1.<payloadB64Url>"))
import { createHmac, timingSafeEqual } from 'node:crypto';

export const AUTH_TOKEN_ISSUER = 'seedtick-auth';
export const AUTH_TOKEN_VERSION = 1;
export const AUTH_TOKEN_PREFIX = 'v1';
export const AUTH_CODE_PREFIX = 'c1';
export const DEFAULT_AUTH_CODE_TTL_SECONDS = 60;

export interface AuthTokenPayload {
  iss: typeof AUTH_TOKEN_ISSUER;
  sub: string;
  iat: number;
  exp: number;
  ver: typeof AUTH_TOKEN_VERSION;
}

export interface AuthCodePayload {
  iss: typeof AUTH_TOKEN_ISSUER;
  typ: 'code';
  sub: string;
  redirectUri: string;
  iat: number;
  exp: number;
  ver: typeof AUTH_TOKEN_VERSION;
}

export interface SignAuthTokenInput {
  sub: string;
  ttlSeconds: number;
  secret: string;
  /** 테스트/재현용 현재 시각(초). 생략하면 실제 현재 시각을 사용한다. */
  nowSeconds?: number;
}

export interface SignedAuthToken {
  token: string;
  payload: AuthTokenPayload;
}

export interface SignAuthCodeInput {
  sub: string;
  redirectUri: string;
  secret: string;
  ttlSeconds?: number;
  nowSeconds?: number;
}

export interface SignedAuthCode {
  code: string;
  payload: AuthCodePayload;
}

export type AuthTokenFailureReason =
  | 'NOT_CONFIGURED'
  | 'MALFORMED'
  | 'BAD_SIGNATURE'
  | 'INVALID_PAYLOAD'
  | 'EXPIRED'
  | 'REDIRECT_MISMATCH';

export type AuthTokenVerification =
  | { valid: true; sub: string; exp: number; iat: number }
  | { valid: false; reason: AuthTokenFailureReason };

export type AuthCodeVerification =
  | { valid: true; sub: string; redirectUri: string; exp: number; iat: number }
  | { valid: false; reason: AuthTokenFailureReason };

function toBase64Url(input: Buffer | string): string {
  const buffer = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buffer.toString('base64').replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

function fromBase64Url(value: string): Buffer | null {
  if (!value || !/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  const base64 = value.replace(/-/gu, '+').replace(/_/gu, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

function signPrefixedPayload(secret: string, prefix: string, payloadPart: string): Buffer {
  return createHmac('sha256', secret).update(`${prefix}.${payloadPart}`).digest();
}

function isAuthTokenPayload(value: unknown): value is AuthTokenPayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.iss === AUTH_TOKEN_ISSUER &&
    record.ver === AUTH_TOKEN_VERSION &&
    typeof record.sub === 'string' &&
    record.sub.trim().length > 0 &&
    typeof record.iat === 'number' &&
    Number.isFinite(record.iat) &&
    typeof record.exp === 'number' &&
    Number.isFinite(record.exp)
  );
}

function isAuthCodePayload(value: unknown): value is AuthCodePayload {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.iss === AUTH_TOKEN_ISSUER &&
    record.typ === 'code' &&
    record.ver === AUTH_TOKEN_VERSION &&
    typeof record.sub === 'string' &&
    record.sub.trim().length > 0 &&
    typeof record.redirectUri === 'string' &&
    record.redirectUri.trim().length > 0 &&
    typeof record.iat === 'number' &&
    Number.isFinite(record.iat) &&
    typeof record.exp === 'number' &&
    Number.isFinite(record.exp)
  );
}

export function signAuthToken(input: SignAuthTokenInput): SignedAuthToken {
  if (!input.secret) {
    throw new Error('AUTH_TOKEN_SECRET이 없어 Auth 토큰을 서명할 수 없어요.');
  }
  if (!input.sub.trim()) {
    throw new Error('Auth 토큰 subject가 비어 있어요.');
  }
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const payload: AuthTokenPayload = {
    iss: AUTH_TOKEN_ISSUER,
    sub: input.sub,
    iat: now,
    exp: now + Math.floor(input.ttlSeconds),
    ver: AUTH_TOKEN_VERSION,
  };
  const payloadPart = toBase64Url(JSON.stringify(payload));
  const signaturePart = toBase64Url(
    signPrefixedPayload(input.secret, AUTH_TOKEN_PREFIX, payloadPart)
  );
  return { token: `${AUTH_TOKEN_PREFIX}.${payloadPart}.${signaturePart}`, payload };
}

export function verifyAuthToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): AuthTokenVerification {
  if (!secret) return { valid: false, reason: 'NOT_CONFIGURED' };

  const parts = token.split('.');
  if (parts.length !== 3) return { valid: false, reason: 'MALFORMED' };
  const prefix = parts[0];
  const payloadPart = parts[1];
  const signaturePart = parts[2];
  if (prefix !== AUTH_TOKEN_PREFIX || !payloadPart || !signaturePart) {
    return { valid: false, reason: 'MALFORMED' };
  }

  const providedSignature = fromBase64Url(signaturePart);
  if (!providedSignature) return { valid: false, reason: 'MALFORMED' };

  const expectedSignature = signPrefixedPayload(secret, AUTH_TOKEN_PREFIX, payloadPart);
  if (
    providedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(providedSignature, expectedSignature)
  ) {
    return { valid: false, reason: 'BAD_SIGNATURE' };
  }

  const payloadBytes = fromBase64Url(payloadPart);
  if (!payloadBytes) return { valid: false, reason: 'INVALID_PAYLOAD' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }
  if (!isAuthTokenPayload(parsed)) return { valid: false, reason: 'INVALID_PAYLOAD' };
  if (parsed.exp <= nowSeconds) return { valid: false, reason: 'EXPIRED' };

  return { valid: true, sub: parsed.sub, exp: parsed.exp, iat: parsed.iat };
}

/** OAuth 2.0 리다이렉트 콜백용 단기(기본 60초) 서명 인가 코드를 발급한다. */
export function signAuthCode(input: SignAuthCodeInput): SignedAuthCode {
  if (!input.secret) {
    throw new Error('AUTH_TOKEN_SECRET이 없어 Auth 인가 코드를 서명할 수 없어요.');
  }
  if (!input.sub.trim()) {
    throw new Error('Auth 인가 코드 subject가 비어 있어요.');
  }
  if (!input.redirectUri.trim()) {
    throw new Error('Auth 인가 코드 redirectUri가 비어 있어요.');
  }
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = Math.max(1, Math.floor(input.ttlSeconds ?? DEFAULT_AUTH_CODE_TTL_SECONDS));
  const payload: AuthCodePayload = {
    iss: AUTH_TOKEN_ISSUER,
    typ: 'code',
    sub: input.sub,
    redirectUri: input.redirectUri,
    iat: now,
    exp: now + ttl,
    ver: AUTH_TOKEN_VERSION,
  };
  const payloadPart = toBase64Url(JSON.stringify(payload));
  const signaturePart = toBase64Url(
    signPrefixedPayload(input.secret, AUTH_CODE_PREFIX, payloadPart)
  );
  return { code: `${AUTH_CODE_PREFIX}.${payloadPart}.${signaturePart}`, payload };
}

/** OAuth 2.0 인가 코드(c1)를 검증하고 redirectUri 일치 여부를 확인한다. */
export function verifyAuthCode(
  code: string,
  secret: string,
  expectedRedirectUri: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): AuthCodeVerification {
  if (!secret) return { valid: false, reason: 'NOT_CONFIGURED' };

  const parts = code.split('.');
  if (parts.length !== 3) return { valid: false, reason: 'MALFORMED' };
  const prefix = parts[0];
  const payloadPart = parts[1];
  const signaturePart = parts[2];
  if (prefix !== AUTH_CODE_PREFIX || !payloadPart || !signaturePart) {
    return { valid: false, reason: 'MALFORMED' };
  }

  const providedSignature = fromBase64Url(signaturePart);
  if (!providedSignature) return { valid: false, reason: 'MALFORMED' };

  const expectedSignature = signPrefixedPayload(secret, AUTH_CODE_PREFIX, payloadPart);
  if (
    providedSignature.length !== expectedSignature.length ||
    !timingSafeEqual(providedSignature, expectedSignature)
  ) {
    return { valid: false, reason: 'BAD_SIGNATURE' };
  }

  const payloadBytes = fromBase64Url(payloadPart);
  if (!payloadBytes) return { valid: false, reason: 'INVALID_PAYLOAD' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }
  if (!isAuthCodePayload(parsed)) return { valid: false, reason: 'INVALID_PAYLOAD' };
  if (parsed.exp <= nowSeconds) return { valid: false, reason: 'EXPIRED' };
  if (parsed.redirectUri !== expectedRedirectUri) {
    return { valid: false, reason: 'REDIRECT_MISMATCH' };
  }

  return {
    valid: true,
    sub: parsed.sub,
    redirectUri: parsed.redirectUri,
    exp: parsed.exp,
    iat: parsed.iat,
  };
}

export function extractBearerToken(authorization: string | null | undefined): string | undefined {
  if (!authorization?.startsWith('Bearer ')) return undefined;
  const token = authorization.slice(7).trim();
  return token || undefined;
}
