import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import {
  AUTH_CODE_PREFIX,
  AUTH_TOKEN_ISSUER,
  AUTH_TOKEN_VERSION,
  signAuthCode,
  signAuthToken,
  verifyAuthCode,
  verifyAuthToken,
} from '../src/domain/auth/AuthToken.ts';

const SECRET = 'test-auth-token-secret';

function toBase64Url(value: string): string {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/gu, '-')
    .replace(/\//gu, '_')
    .replace(/=+$/u, '');
}

describe('AuthToken', () => {
  test('유효한 v1 토큰은 계약 형식과 payload를 만족하고 검증을 통과한다', () => {
    const signed = signAuthToken({
      sub: 'owner',
      ttlSeconds: 3600,
      secret: SECRET,
      nowSeconds: 1000,
    });
    const parts = signed.token.split('.');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('v1');
    expect(signed.token.startsWith('v1.')).toBe(true);
    expect(signed.token).not.toContain('=');

    const payload = JSON.parse(
      Buffer.from((parts[1] as string).replace(/-/gu, '+').replace(/_/gu, '/'), 'base64').toString(
        'utf8'
      )
    ) as Record<string, unknown>;
    expect(payload).toEqual({
      iss: AUTH_TOKEN_ISSUER,
      sub: 'owner',
      iat: 1000,
      exp: 4600,
      ver: AUTH_TOKEN_VERSION,
    });

    const verified = verifyAuthToken(signed.token, SECRET, 1000);
    expect(verified).toEqual({ valid: true, sub: 'owner', exp: 4600, iat: 1000 });
  });

  test('만료된 토큰은 EXPIRED로 거부된다', () => {
    const signed = signAuthToken({
      sub: 'owner',
      ttlSeconds: 60,
      secret: SECRET,
      nowSeconds: 1000,
    });
    expect(verifyAuthToken(signed.token, SECRET, 1059).valid).toBe(true);
    expect(verifyAuthToken(signed.token, SECRET, 1060)).toEqual({
      valid: false,
      reason: 'EXPIRED',
    });
  });

  test('payload를 위조하면 서명 검증에서 거부된다', () => {
    const signed = signAuthToken({
      sub: 'owner',
      ttlSeconds: 60,
      secret: SECRET,
      nowSeconds: 1000,
    });
    const [, , signature] = signed.token.split('.');
    const forgedPayload = toBase64Url(
      JSON.stringify({ iss: 'seedtick-auth', sub: 'intruder', iat: 1000, exp: 9999, ver: 1 })
    );
    const tampered = `v1.${forgedPayload}.${signature}`;
    expect(verifyAuthToken(tampered, SECRET, 1000)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  test('서명을 위조하면 거부된다', () => {
    const signed = signAuthToken({
      sub: 'owner',
      ttlSeconds: 60,
      secret: SECRET,
      nowSeconds: 1000,
    });
    const parts = signed.token.split('.');
    const signature = parts[2] as string;
    const flipped = `${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
    const tampered = `${parts[0]}.${parts[1]}.${flipped}`;
    expect(verifyAuthToken(tampered, SECRET, 1000)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  test('다른 시크릿으로 검증하면 거부된다', () => {
    const signed = signAuthToken({
      sub: 'owner',
      ttlSeconds: 60,
      secret: SECRET,
      nowSeconds: 1000,
    });
    expect(verifyAuthToken(signed.token, 'other-secret', 1000)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  test('형식 오류 토큰은 MALFORMED로 거부된다', () => {
    expect(verifyAuthToken('not-a-token', SECRET, 1000)).toEqual({
      valid: false,
      reason: 'MALFORMED',
    });
    expect(verifyAuthToken('v2.abc.def', SECRET, 1000)).toEqual({
      valid: false,
      reason: 'MALFORMED',
    });
    expect(verifyAuthToken('v1.abc.', SECRET, 1000)).toEqual({
      valid: false,
      reason: 'MALFORMED',
    });
    expect(verifyAuthToken('v1.abc.def', SECRET, 1000)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  test('서명은 유효하지만 payload 계약과 맞지 않으면 INVALID_PAYLOAD로 거부된다', () => {
    const payloadPart = toBase64Url(
      JSON.stringify({ iss: 'seedtick-auth', sub: 'owner', iat: 1000, exp: 9999, ver: 2 })
    );
    const signature = createHmac('sha256', SECRET).update(`v1.${payloadPart}`).digest('base64url');
    expect(verifyAuthToken(`v1.${payloadPart}.${signature}`, SECRET, 1000)).toEqual({
      valid: false,
      reason: 'INVALID_PAYLOAD',
    });

    const emptySubPart = toBase64Url(
      JSON.stringify({ iss: 'seedtick-auth', sub: '   ', iat: 1000, exp: 9999, ver: 1 })
    );
    const emptySubSignature = createHmac('sha256', SECRET)
      .update(`v1.${emptySubPart}`)
      .digest('base64url');
    expect(verifyAuthToken(`v1.${emptySubPart}.${emptySubSignature}`, SECRET, 1000)).toEqual({
      valid: false,
      reason: 'INVALID_PAYLOAD',
    });
  });

  test('시크릿이 비어 있으면 검증하지 않는 것과 같다', () => {
    const signed = signAuthToken({
      sub: 'owner',
      ttlSeconds: 60,
      secret: SECRET,
      nowSeconds: 1000,
    });
    expect(verifyAuthToken(signed.token, '', 1000)).toEqual({
      valid: false,
      reason: 'NOT_CONFIGURED',
    });
  });

  test('시크릿이나 subject가 비어 있으면 서명할 수 없다', () => {
    expect(() => signAuthToken({ sub: 'owner', ttlSeconds: 60, secret: '' })).toThrow();
    expect(() => signAuthToken({ sub: '   ', ttlSeconds: 60, secret: SECRET })).toThrow();
  });

  test('OAuth 인가 코드(c1)는 redirectUri 일치와 만료·서명을 검증한다', () => {
    const redirectUri = 'https://agent-board.vercel.app/';
    const issued = signAuthCode({
      sub: 'owner',
      redirectUri,
      secret: SECRET,
      ttlSeconds: 60,
      nowSeconds: 1000,
    });
    expect(issued.code.startsWith(`${AUTH_CODE_PREFIX}.`)).toBe(true);

    expect(verifyAuthCode(issued.code, SECRET, redirectUri, 1059)).toEqual({
      valid: true,
      sub: 'owner',
      redirectUri,
      iat: 1000,
      exp: 1060,
    });
    expect(verifyAuthCode(issued.code, SECRET, redirectUri, 1060)).toEqual({
      valid: false,
      reason: 'EXPIRED',
    });
    expect(verifyAuthCode(issued.code, SECRET, 'https://other.example/', 1010)).toEqual({
      valid: false,
      reason: 'REDIRECT_MISMATCH',
    });
    expect(verifyAuthCode(issued.code, 'wrong-secret', redirectUri, 1010)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
    });
  });
});
