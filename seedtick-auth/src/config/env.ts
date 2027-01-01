// env.ts - seedtick-auth 환경변수 로더
// 시크릿 값은 응답/로그에 절대 출력하지 않고 이름만 사용한다.
export const DEFAULT_AUTH_ALLOWED_ORIGINS = [
  'https://auth-lilac-sigma.vercel.app',
  'https://seedtick-auth.vercel.app',
  'https://reportist-vault-sigma.vercel.app',
  'https://younginpiniti-ai-gateway.hf.space',
  'https://seedtick-ai-gateway.vercel.app',
  'https://younginpiniti-api-gateway.hf.space',
  'https://web-alpha-silk-vpgst9ht7z.vercel.app',
  'https://agent-board.vercel.app',
  'https://seedtick.vercel.app',
  'https://www.reportist.kr',
  'https://reportist.kr',
  'https://reportist-admin.vercel.app',
  'https://chat.reportist.kr',
  'https://reportist-chat.vercel.app',
  'https://game.reportist.kr',
  'https://reportist-game.vercel.app',
  'https://service-hub-delta-six.vercel.app',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:5178',
  'http://localhost:5190',
  'http://localhost:8000',
  'http://localhost:8787',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5178',
];

export const DEFAULT_AUTH_TOKEN_TTL_DAYS = 30;

export interface EnvConfig {
  authLoginId: string;
  authLoginPassword: string;
  authTokenSecret: string;
  authTokenTtlDays: number;
  authAllowedOrigins: string[];
}

function parseAuthTokenTtlDays(raw: string | undefined): number {
  const parsed = Number(raw?.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_AUTH_TOKEN_TTL_DAYS;
  return parsed;
}

function parseAuthAllowedOrigins(raw: string | undefined): string[] {
  const origins = (raw ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/u, ''))
    .filter(Boolean);
  return origins.length > 0 ? origins : [...DEFAULT_AUTH_ALLOWED_ORIGINS];
}

export function loadEnv(): EnvConfig {
  return {
    authLoginId: process.env.AUTH_LOGIN_ID?.trim() ?? '',
    authLoginPassword: process.env.AUTH_LOGIN_PASSWORD?.trim() ?? '',
    authTokenSecret: process.env.AUTH_TOKEN_SECRET?.trim() ?? '',
    authTokenTtlDays: parseAuthTokenTtlDays(process.env.AUTH_TOKEN_TTL_DAYS),
    authAllowedOrigins: parseAuthAllowedOrigins(process.env.AUTH_ALLOWED_ORIGINS),
  };
}

export const env = loadEnv();
