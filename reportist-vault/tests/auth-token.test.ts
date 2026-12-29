// auth-token.test.ts - seedtick-auth v1 토큰 검증 단위 테스트
import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import {
  extractBearerToken,
  signAuthToken,
  verifyAuthToken,
} from '../src/domain/auth/AuthToken.ts';

const SECRET = 'test-auth-token-secret';

// 독립적으로 계산한 고정 토큰: payload {"iss":"seedtick-auth","sub":"owner","iat":1700000000,"exp":1700003600,"ver":1}
const FIXED_TOKEN =
  'v1.eyJpc3MiOiJzZWVkdGljay1hdXRoIiwic3ViIjoib3duZXIiLCJpYXQiOjE3MDAwMDAwMDAsImV4cCI6MTcwMDAwMzYwMCwidmVyIjoxfQ.L8QPBd02GJeszfOXO7XpS1GvBkFaAhqK7iQU0L8fK7o';
const FIXED_NOW = 1700000100;

function base64Url(input: Buffer | string): string {
  const buffer = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buffer.toString('base64').replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

function signRawPayload(payload: unknown, secret: string, prefix = 'v1'): string {
  const payloadPart = base64Url(JSON.stringify(payload));
  const signature = createHmac('sha256', secret).update(`${prefix}.${payloadPart}`).digest();
  return `${prefix}.${payloadPart}.${base64Url(signature)}`;
}

describe('AuthToken', () => {
  test('유효한 토큰을 검증하고 sub·iat·exp를 반환한다', () => {
    expect(verifyAuthToken(FIXED_TOKEN, SECRET, FIXED_NOW)).toEqual({
      valid: true,
      sub: 'owner',
      exp: 1700003600,
      iat: 1700000000,
    });
  });

  test('signAuthToken으로 만든 토큰을 검증할 수 있다', () => {
    const signed = signAuthToken({
      sub: 'owner',
      ttlSeconds: 3600,
      secret: SECRET,
      nowSeconds: 1700000000,
    });
    expect(signed.token).toBe(FIXED_TOKEN);
    expect(verifyAuthToken(signed.token, SECRET, FIXED_NOW).valid).toBe(true);
  });

  test('만료 시각과 같거나 지난 토큰은 만료로 거부한다', () => {
    expect(verifyAuthToken(FIXED_TOKEN, SECRET, 1700003599).valid).toBe(true);
    expect(verifyAuthToken(FIXED_TOKEN, SECRET, 1700003600)).toEqual({
      valid: false,
      reason: 'EXPIRED',
    });
  });

  test('payload를 위조하면 서명 불일치로 거부한다', () => {
    const forgedPayload = base64Url(
      JSON.stringify({
        iss: 'seedtick-auth',
        sub: 'admin',
        iat: 1700000000,
        exp: 1700003600,
        ver: 1,
      })
    );
    const forgedParts = FIXED_TOKEN.split('.');
    const forged = `v1.${forgedPayload}.${forgedParts[2]}`;
    expect(verifyAuthToken(forged, SECRET, FIXED_NOW)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  test('서명 일부를 변조하면 거부한다', () => {
    const signature = FIXED_TOKEN.split('.')[2];
    const flipped = `${signature.slice(0, -1)}${signature.endsWith('A') ? 'B' : 'A'}`;
    expect(verifyAuthToken(`v1.${FIXED_TOKEN.split('.')[1]}.${flipped}`, SECRET, FIXED_NOW)).toEqual(
      { valid: false, reason: 'BAD_SIGNATURE' }
    );
  });

  test('다른 시크릿으로 서명된 토큰은 거부한다', () => {
    expect(verifyAuthToken(FIXED_TOKEN, 'another-secret', FIXED_NOW)).toEqual({
      valid: false,
      reason: 'BAD_SIGNATURE',
    });
  });

  test('시크릿이 미설정이면 검증하지 않는다', () => {
    expect(verifyAuthToken(FIXED_TOKEN, '', FIXED_NOW)).toEqual({
      valid: false,
      reason: 'NOT_CONFIGURED',
    });
  });

  test('형식이 잘못된 토큰은 거부한다', () => {
    for (const bad of [
      '',
      'v1.only-two-parts',
      'v2.payload.signature',
      'v1..signature',
      'v1.payload.',
      'v1.not!base64.sig!',
      'not-a-token',
    ]) {
      expect(verifyAuthToken(bad, SECRET, FIXED_NOW)).toEqual({
        valid: false,
        reason: 'MALFORMED',
      });
    }
  });

  test('payload 계약(iss·ver·sub·exp)을 어기면 거부한다', () => {
    const base = {
      iss: 'seedtick-auth',
      sub: 'owner',
      iat: 1700000000,
      exp: 1700003600,
      ver: 1,
    };
    expect(
      verifyAuthToken(signRawPayload({ ...base, iss: 'other-auth' }, SECRET), SECRET, FIXED_NOW)
    ).toEqual({ valid: false, reason: 'INVALID_PAYLOAD' });
    expect(
      verifyAuthToken(signRawPayload({ ...base, ver: 2 }, SECRET), SECRET, FIXED_NOW)
    ).toEqual({ valid: false, reason: 'INVALID_PAYLOAD' });
    expect(
      verifyAuthToken(signRawPayload({ ...base, sub: '  ' }, SECRET), SECRET, FIXED_NOW)
    ).toEqual({ valid: false, reason: 'INVALID_PAYLOAD' });
    expect(
      verifyAuthToken(signRawPayload({ ...base, exp: 'soon' }, SECRET), SECRET, FIXED_NOW)
    ).toEqual({ valid: false, reason: 'INVALID_PAYLOAD' });
    const nonJsonPayload = base64Url('not-json');
    const nonJsonSig = base64Url(
      createHmac('sha256', SECRET).update(`v1.${nonJsonPayload}`).digest()
    );
    expect(verifyAuthToken(`v1.${nonJsonPayload}.${nonJsonSig}`, SECRET, FIXED_NOW)).toEqual({
      valid: false,
      reason: 'INVALID_PAYLOAD',
    });
  });

  test('Bearer 헤더에서 토큰만 꺼낸다', () => {
    expect(extractBearerToken(`Bearer ${FIXED_TOKEN}`)).toBe(FIXED_TOKEN);
    expect(extractBearerToken('Bearer   ')).toBeUndefined();
    expect(extractBearerToken('Basic abc')).toBeUndefined();
    expect(extractBearerToken(undefined)).toBeUndefined();
  });
});
