export const DEFAULT_AUTH_SERVICE_URL = 'https://auth-lilac-sigma.vercel.app';

export interface EnvConfig {
  vaultAccessSecret: string;
  vaultEncryptionKey: string;
  supabaseUrl: string;
  supabaseServiceKey: string;
  /** seedtick-auth v1 토큰 서명 검증 시크릿 (선택, 미설정 시 기존 시크릿 인증만 동작) */
  authTokenSecret: string;
  /** Auth 서비스 base URL (Vault UI 팝업 로그인 링크용) */
  authServiceUrl: string;
}

export function loadEnv(): EnvConfig {
  return {
    vaultAccessSecret: process.env.VAULT_ACCESS_SECRET?.trim() ?? '',
    vaultEncryptionKey: process.env.VAULT_ENCRYPTION_KEY?.trim() ?? '',
    supabaseUrl: process.env.SUPABASE_URL?.trim() ?? '',
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
    authTokenSecret: process.env.AUTH_TOKEN_SECRET?.trim() ?? '',
    authServiceUrl:
      process.env.AUTH_SERVICE_URL?.trim().replace(/\/+$/u, '') || DEFAULT_AUTH_SERVICE_URL,
  };
}

export const env = loadEnv();
