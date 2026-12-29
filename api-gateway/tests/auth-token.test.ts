// tests/auth-token.test.ts - seedtick-auth v1 서명 토큰 검증 단위 테스트
import { describe, expect, it } from 'bun:test';
import { createHmac } from 'node:crypto';
import { loadEnv } from '../src/config/env.ts';
import { isAuthTokenValid, safeEqualSecret, verifyAuthToken } from '../src/lib/auth-token.ts';

const SECRET = 'api-gateway-unit-test-auth-secret';

function b64url(input: string): string {
  return Buffer.from(input).toString('base64url');
}

// 테스트 픽스처를 독립적으로 서명한다 (구현 코드와 다른 경로로 기대값 생성).
function signToken(payload: Record<string, unknown>, secret: string = SECRET): string {
  const payloadB64 = b64url(JSON.stringify(payload));
  const data = `v1.${payloadB64}`;
  const signature = createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${signature}`;
}

function basePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: 'seedtick-auth',
    sub: 'tester',
    iat: now - 10,
    exp: now + 3600,
    ver: 1,
    ...overrides,
  };
}

describe('verifyAuthToken', () => {
  it('유효한 토큰이면 payload를 돌려준다', () => {
    const result = verifyAuthToken(signToken(basePayload()), SECRET);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.payload.sub).toBe('tester');
      expect(result.payload.iss).toBe('seedtick-auth');
      expect(result.payload.ver).toBe(1);
    }
  });

  it('만료된 토큰은 expired로 거절한다', () => {
    const now = 1_800_000_000;
    const token = signToken(basePayload({ exp: now - 1 }));
    expect(verifyAuthToken(token, SECRET, now)).toEqual({ valid: false, reason: 'expired' });
  });

  it('payload를 위변조하면 invalid_signature로 거절한다', () => {
    const token = signToken(basePayload());
    const [prefix, , signature] = token.split('.');
    const forgedPayload = b64url(JSON.stringify(basePayload({ sub: 'admin' })));
    expect(verifyAuthToken(`${prefix}.${forgedPayload}.${signature}`, SECRET)).toEqual({
      valid: false,
      reason: 'invalid_signature',
    });
  });

  it('다른 시크릿으로 서명된 토큰은 거절한다', () => {
    const token = signToken(basePayload(), 'another-secret');
    expect(verifyAuthToken(token, SECRET)).toEqual({
      valid: false,
      reason: 'invalid_signature',
    });
  });

  it('시크릿이 비어 있으면 secret_missing으로 거절한다', () => {
    expect(verifyAuthToken(signToken(basePayload()), '')).toEqual({
      valid: false,
      reason: 'secret_missing',
    });
  });

  it.each([
    ['빈 문자열', ''],
    ['파트가 2개', 'v1.abc'],
    ['파트가 4개', 'v1.a.b.c'],
    ['v1 접두 아님', 'v2.abc.def'],
    ['서명이 base64url이 아님', 'v1.abc.!!!'],
  ])('형식 오류(%s)는 malformed로 거절한다', (_label, token) => {
    expect(verifyAuthToken(token, SECRET)).toEqual({ valid: false, reason: 'malformed' });
  });

  it('iss·ver·sub가 계약과 다르면 거절한다', () => {
    expect(verifyAuthToken(signToken(basePayload({ iss: 'other' })), SECRET)).toEqual({
      valid: false,
      reason: 'issuer_mismatch',
    });
    expect(verifyAuthToken(signToken(basePayload({ ver: 2 })), SECRET)).toEqual({
      valid: false,
      reason: 'version_mismatch',
    });
    expect(verifyAuthToken(signToken(basePayload({ sub: ' ' })), SECRET)).toEqual({
      valid: false,
      reason: 'missing_subject',
    });
  });

  it('isAuthTokenValid는 불린만 돌려준다', () => {
    const token = signToken(basePayload());
    expect(isAuthTokenValid(token, SECRET)).toBe(true);
    expect(isAuthTokenValid(token, '')).toBe(false);
  });
});

describe('safeEqualSecret', () => {
  it('같은 문자열이면 true, 다르거나 비어 있으면 false', () => {
    expect(safeEqualSecret('secret-a', 'secret-a')).toBe(true);
    expect(safeEqualSecret('secret-a', 'secret-b')).toBe(false);
    expect(safeEqualSecret('short', 'longer-secret')).toBe(false);
    expect(safeEqualSecret('', '')).toBe(false);
  });
});

describe('AUTH_TOKEN_SECRET env', () => {
  it('선택 env로만 읽고 미설정 시 undefined', () => {
    expect(loadEnv({}).authTokenSecret).toBeUndefined();
    expect(loadEnv({ AUTH_TOKEN_SECRET: '  ' }).authTokenSecret).toBeUndefined();
    expect(loadEnv({ AUTH_TOKEN_SECRET: ' abc ' }).authTokenSecret).toBe('abc');
  });

  it('프로덕션 차단·필수 검증 로직은 API_GATEWAY_SECRET만 본다', () => {
    const env = loadEnv({
      NODE_ENV: 'production',
      AUTH_TOKEN_SECRET: 'abc',
      API_GATEWAY_SECRET: '',
    });
    expect(env.isProduction).toBe(true);
    expect(env.apiGatewaySecret).toBe('');
  });
});
