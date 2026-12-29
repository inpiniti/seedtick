// tests/auth-token.test.ts - seedtick-auth v1 서명 토큰 검증 단위 테스트
import { afterEach, describe, expect, it } from 'bun:test';
import { createHmac } from 'node:crypto';
import { env, loadEnv, validateEnv } from '../src/config/env.ts';
import {
  isAuthTokenValid,
  safeEqualSecret,
  verifyAuthToken,
} from '../src/domain/auth/AuthToken.ts';
import { isGatewayAuthenticated } from '../src/middleware/auth.ts';

const SECRET = 'unit-test-auth-token-secret';

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

// 테스트 픽스처를 독립적으로 서명한다 (구현 코드와 다른 경로로 기대값 생성).
function signToken(
  payload: Record<string, unknown>,
  secret: string = SECRET,
  prefix = 'v1'
): string {
  const payloadB64 = b64url(JSON.stringify(payload));
  const data = `${prefix}.${payloadB64}`;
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
    const token = signToken(basePayload());
    const result = verifyAuthToken(token, SECRET);
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.payload.sub).toBe('tester');
      expect(result.payload.iss).toBe('seedtick-auth');
      expect(result.payload.ver).toBe(1);
    }
  });

  it('만료된 토큰은 expired로 거절한다', () => {
    const now = Math.floor(Date.now() / 1000);
    const token = signToken(basePayload({ exp: now - 1 }));
    const result = verifyAuthToken(token, SECRET, now);
    expect(result).toEqual({ valid: false, reason: 'expired' });
  });

  it('exp가 지금과 같으면 만료로 본다', () => {
    const now = 1_800_000_000;
    const token = signToken(basePayload({ exp: now }));
    expect(verifyAuthToken(token, SECRET, now)).toEqual({ valid: false, reason: 'expired' });
  });

  it('payload를 위변조하면 invalid_signature로 거절한다', () => {
    const token = signToken(basePayload());
    const [prefix, , signature] = token.split('.');
    const forgedPayload = b64url(JSON.stringify(basePayload({ sub: 'admin' })));
    const forged = `${prefix}.${forgedPayload}.${signature}`;
    expect(verifyAuthToken(forged, SECRET)).toEqual({
      valid: false,
      reason: 'invalid_signature',
    });
  });

  it('서명을 위변조하면 invalid_signature로 거절한다', () => {
    const token = signToken(basePayload());
    const [prefix, payloadB64] = token.split('.');
    const wrongSig = createHmac('sha256', 'other-secret')
      .update(`${prefix}.${payloadB64}`)
      .digest('base64url');
    expect(verifyAuthToken(`${prefix}.${payloadB64}.${wrongSig}`, SECRET)).toEqual({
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
    const token = signToken(basePayload());
    expect(verifyAuthToken(token, '')).toEqual({ valid: false, reason: 'secret_missing' });
  });

  it.each([
    ['빈 문자열', ''],
    ['파트가 2개', 'v1.abc'],
    ['파트가 4개', 'v1.a.b.c'],
    ['v1 접두 아님', 'v2.abc.def'],
    ['서명이 base64url이 아님', 'v1.abc.!!!'],
  ])('형식 오류(%s)는 malformed로 거절한다', (_label, token) => {
    const result = verifyAuthToken(token, SECRET);
    expect(result.valid).toBe(false);
    if (!result.valid) expect(result.reason).toBe('malformed');
  });

  it('payload가 base64url이 아니면 서명이 맞지 않아 거절한다', () => {
    // 서명 파트가 유효한 base64url이면 서명 검증이 먼저 실패한다 (payload 해석 전).
    const result = verifyAuthToken('v1.!!!.abc', SECRET);
    expect(result).toEqual({ valid: false, reason: 'invalid_signature' });
  });

  it('iss가 다르면 issuer_mismatch로 거절한다', () => {
    const token = signToken(basePayload({ iss: 'other-service' }));
    expect(verifyAuthToken(token, SECRET)).toEqual({
      valid: false,
      reason: 'issuer_mismatch',
    });
  });

  it('ver가 1이 아니면 version_mismatch로 거절한다', () => {
    const token = signToken(basePayload({ ver: 2 }));
    expect(verifyAuthToken(token, SECRET)).toEqual({
      valid: false,
      reason: 'version_mismatch',
    });
  });

  it('sub가 비어 있으면 missing_subject로 거절한다', () => {
    const token = signToken(basePayload({ sub: '  ' }));
    expect(verifyAuthToken(token, SECRET)).toEqual({
      valid: false,
      reason: 'missing_subject',
    });
  });

  it('payload가 JSON 객체가 아니면 malformed로 거절한다', () => {
    const payloadB64 = b64url('not-json');
    const signature = createHmac('sha256', SECRET).update(`v1.${payloadB64}`).digest('base64url');
    expect(verifyAuthToken(`v1.${payloadB64}.${signature}`, SECRET)).toEqual({
      valid: false,
      reason: 'malformed',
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
  const originals = {
    AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
    AUTH_SERVICE_URL: process.env.AUTH_SERVICE_URL,
  };

  afterEach(() => {
    for (const key of ['AUTH_TOKEN_SECRET', 'AUTH_SERVICE_URL'] as const) {
      const original = originals[key];
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
  });

  it('미설정 시 빈 시크릿과 기본 Auth 서비스 URL을 쓴다', () => {
    process.env.AUTH_TOKEN_SECRET = '';
    process.env.AUTH_SERVICE_URL = '';
    const config = loadEnv();
    expect(config.authTokenSecret).toBe('');
    expect(config.authServiceUrl).toBe('https://reportist-vault-sigma.vercel.app');
  });

  it('AUTH_TOKEN_SECRET은 필수 검증 대상이 아니다', () => {
    process.env.AUTH_TOKEN_SECRET = '';
    process.env.GATEWAY_SECRET = 'gw-secret';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';
    const errors = validateEnv();
    expect(errors.some((message) => message.includes('AUTH_TOKEN_SECRET'))).toBe(false);
  });

  it('AUTH_SERVICE_URL을 설정하면 그 값을 쓴다', () => {
    process.env.AUTH_SERVICE_URL = 'https://auth.example.com/';
    const config = loadEnv();
    expect(config.authServiceUrl).toBe('https://auth.example.com');
  });
});

describe('isGatewayAuthenticated - auth 토큰 허용', () => {
  const original = {
    gatewaySecret: env.gatewaySecret,
    authTokenSecret: env.authTokenSecret,
  };

  afterEach(() => {
    env.gatewaySecret = original.gatewaySecret;
    env.authTokenSecret = original.authTokenSecret;
  });

  it('AUTH_TOKEN_SECRET이 설정되면 유효한 auth 토큰을 Bearer와 x-api-key 모두 인정한다', () => {
    env.gatewaySecret = 'gw-secret';
    env.authTokenSecret = SECRET;
    const token = signToken(basePayload());
    expect(isGatewayAuthenticated({ authorization: `Bearer ${token}` })).toBe(true);
    expect(isGatewayAuthenticated({ 'x-api-key': token })).toBe(true);
  });

  it('AUTH_TOKEN_SECRET이 비어 있으면 auth 토큰을 거절한다', () => {
    env.gatewaySecret = 'gw-secret';
    env.authTokenSecret = '';
    const token = signToken(basePayload());
    expect(isGatewayAuthenticated({ authorization: `Bearer ${token}` })).toBe(false);
    expect(isGatewayAuthenticated({ 'x-api-key': token })).toBe(false);
  });

  it('기존 GATEWAY_SECRET 인증은 그대로 인정한다', () => {
    env.gatewaySecret = 'gw-secret';
    env.authTokenSecret = SECRET;
    expect(isGatewayAuthenticated({ authorization: 'Bearer gw-secret' })).toBe(true);
    expect(isGatewayAuthenticated({ 'x-api-key': 'gw-secret' })).toBe(true);
    expect(isGatewayAuthenticated({ authorization: 'Bearer wrong' })).toBe(false);
  });

  it('만료된 auth 토큰은 인정하지 않는다', () => {
    env.gatewaySecret = 'gw-secret';
    env.authTokenSecret = SECRET;
    const now = Math.floor(Date.now() / 1000);
    const expired = signToken(basePayload({ exp: now - 5 }));
    expect(isGatewayAuthenticated({ authorization: `Bearer ${expired}` })).toBe(false);
  });
});
