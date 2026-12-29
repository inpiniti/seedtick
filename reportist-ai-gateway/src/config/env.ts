export const DEFAULT_AUTH_SERVICE_URL = 'https://reportist-vault-sigma.vercel.app';

export interface EnvConfig {
  gatewaySecret: string;
  supabaseUrl: string;
  supabaseServiceKey: string;
  /** seedtick-auth v1 토큰 서명 검증 시크릿 (선택, 미설정 시 기존 시크릿 인증만 동작) */
  authTokenSecret: string;
  /** Auth 서비스 base URL (관리 UI 팝업 로그인 링크용) */
  authServiceUrl: string;
}

export function loadEnv(): EnvConfig {
  return {
    gatewaySecret: process.env.GATEWAY_SECRET ?? '',
    supabaseUrl: process.env.SUPABASE_URL?.trim() ?? '',
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
    authTokenSecret: process.env.AUTH_TOKEN_SECRET?.trim() ?? '',
    authServiceUrl:
      process.env.AUTH_SERVICE_URL?.trim().replace(/\/+$/, '') || DEFAULT_AUTH_SERVICE_URL,
  };
}

export const env = loadEnv();

export function validateEnv(): string[] {
  const errors: string[] = [];
  if (!env.gatewaySecret) errors.push('GATEWAY_SECRET is required');
  if (!env.supabaseUrl || !env.supabaseServiceKey) {
    errors.push(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for DB-stored gateway keys (see supabase/migration_gateway_keys_logs.sql)'
    );
  }
  return errors;
}
