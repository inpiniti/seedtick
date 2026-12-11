// tests/test-auth.ts - 인증이 필요한 라우트 테스트용 공통 헤더
import { env } from '../src/config/env.ts';

const TEST_GATEWAY_SECRET = 'test-gateway-secret';

/** 다른 테스트 파일이 env를 바꿔도 요청 직전에 항상 같은 값으로 맞춘다. */
export function authHeader(): Record<string, string> {
  env.gatewaySecret = TEST_GATEWAY_SECRET;
  return { authorization: `Bearer ${TEST_GATEWAY_SECRET}` };
}
