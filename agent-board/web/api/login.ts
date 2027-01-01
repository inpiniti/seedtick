// login.ts - Seedtick Auth OAuth 토큰/인가 코드를 Agent Board Supabase 세션으로 교환하는 Vercel 서버리스 함수
// - 브라우저에는 Supabase 관리자 계정 등록이나 service_role 노출이 전혀 필요 없다.
// - AUTH_TOKEN_SECRET으로 Seedtick Auth(v1 토큰 / c1 인가 코드)를 검증한 뒤,
//   Supabase Admin API(auto-provision + generate_link + verify)로 authenticated 세션을 발급한다.
// - Vercel Function 단독 빌드를 위해 ../src/ 를 직접 import하지 않고 Web Crypto만으로 자체 완결한다.

export interface LoginRequestLike {
  method?: string;
  body?: unknown;
  [Symbol.asyncIterator]?: () => AsyncIterator<unknown>;
}

export interface LoginResponseLike {
  statusCode: number;
  setHeader(name: string, value: string): void;
  end(chunk?: string): void;
}

export interface LoginFetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type LoginFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string }
) => Promise<LoginFetchResponseLike>;

export interface LoginEnv {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  supabaseServiceRoleKey?: string;
  authTokenSecret?: string;
}

export interface LoginHandlerOptions {
  fetchImpl?: LoginFetch;
  getEnv?: () => LoginEnv;
  nowSeconds?: () => number;
}

export const AUTH_TOKEN_ISSUER = 'seedtick-auth';
export const AUTH_TOKEN_VERSION = 1;

const MAX_FIELD_LENGTH = 2048;
const MAX_BODY_BYTES = 16 * 1024;
const INVALID_AUTH_ERROR =
  'Seedtick Auth 로그인이 만료되었거나 유효하지 않아요. 다시 로그인해 주세요.';
const AUTH_SECRET_MISSING_ERROR =
  'AUTH_TOKEN_SECRET 환경변수가 설정되지 않았어요. Vercel 환경변수를 확인해 주세요.';
const SUPABASE_ENV_MISSING_ERROR =
  'Supabase 서버 환경변수(SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았어요. Vercel 환경변수를 확인해 주세요.';
const UPSTREAM_UNAVAILABLE_ERROR = '로그인 서버가 응답하지 않아요. 잠시 후 다시 시도해 주세요.';
const BAD_RESPONSE_ERROR = '로그인 세션을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function fromBase64Url(value: string): Uint8Array | null {
  if (!value || !/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  const base64 = value.replace(/-/gu, '+').replace(/_/gu, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function timingSafeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(message));
  return new Uint8Array(sig);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textEncoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Seedtick Auth subject(sub)로부터 Supabase 내부 계정 이메일을 결정적으로 생성한다. */
export async function deriveInternalAuthEmail(sub: string): Promise<string> {
  const normalized = sub.trim().toLowerCase();
  const hash = await sha256Hex(`seedtick-auth:${normalized}`);
  return `seedtick-${hash.slice(0, 16)}@auth.seedtick.app`;
}

export type TokenVerifyResult =
  | { valid: true; sub: string; exp: number; iat: number }
  | { valid: false; reason: string };

/** `seedtick-auth` v1 서명 토큰을 검증한다. */
export async function verifySeedtickAuthToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<TokenVerifyResult> {
  if (!secret) return { valid: false, reason: 'NOT_CONFIGURED' };
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) {
    return { valid: false, reason: 'MALFORMED' };
  }
  const providedSig = fromBase64Url(parts[2]);
  if (!providedSig) return { valid: false, reason: 'MALFORMED' };
  const expectedSig = await hmacSha256(secret, `v1.${parts[1]}`);
  if (!timingSafeBytesEqual(providedSig, expectedSig)) {
    return { valid: false, reason: 'BAD_SIGNATURE' };
  }
  const payloadBytes = fromBase64Url(parts[1]);
  if (!payloadBytes) return { valid: false, reason: 'INVALID_PAYLOAD' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }
  if (!isRecord(parsed)) return { valid: false, reason: 'INVALID_PAYLOAD' };
  if (
    parsed.iss !== AUTH_TOKEN_ISSUER ||
    parsed.ver !== AUTH_TOKEN_VERSION ||
    typeof parsed.sub !== 'string' ||
    !parsed.sub.trim() ||
    typeof parsed.iat !== 'number' ||
    !Number.isFinite(parsed.iat) ||
    typeof parsed.exp !== 'number' ||
    !Number.isFinite(parsed.exp)
  ) {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }
  if (parsed.exp <= nowSeconds) return { valid: false, reason: 'EXPIRED' };
  return { valid: true, sub: parsed.sub.trim(), exp: parsed.exp, iat: parsed.iat };
}

/** `seedtick-auth` c1 OAuth 리다이렉트 인가 코드를 검증한다. */
export async function verifySeedtickAuthCode(
  code: string,
  secret: string,
  expectedRedirectUri: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): Promise<TokenVerifyResult> {
  if (!secret) return { valid: false, reason: 'NOT_CONFIGURED' };
  const parts = code.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'c1' || !parts[1] || !parts[2]) {
    return { valid: false, reason: 'MALFORMED' };
  }
  const providedSig = fromBase64Url(parts[2]);
  if (!providedSig) return { valid: false, reason: 'MALFORMED' };
  const expectedSig = await hmacSha256(secret, `c1.${parts[1]}`);
  if (!timingSafeBytesEqual(providedSig, expectedSig)) {
    return { valid: false, reason: 'BAD_SIGNATURE' };
  }
  const payloadBytes = fromBase64Url(parts[1]);
  if (!payloadBytes) return { valid: false, reason: 'INVALID_PAYLOAD' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(payloadBytes));
  } catch {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }
  if (!isRecord(parsed)) return { valid: false, reason: 'INVALID_PAYLOAD' };
  if (
    parsed.iss !== AUTH_TOKEN_ISSUER ||
    parsed.typ !== 'code' ||
    parsed.ver !== AUTH_TOKEN_VERSION ||
    typeof parsed.sub !== 'string' ||
    !parsed.sub.trim() ||
    typeof parsed.redirectUri !== 'string' ||
    !parsed.redirectUri.trim() ||
    typeof parsed.iat !== 'number' ||
    !Number.isFinite(parsed.iat) ||
    typeof parsed.exp !== 'number' ||
    !Number.isFinite(parsed.exp)
  ) {
    return { valid: false, reason: 'INVALID_PAYLOAD' };
  }
  if (parsed.exp <= nowSeconds) return { valid: false, reason: 'EXPIRED' };
  if (parsed.redirectUri !== expectedRedirectUri) {
    return { valid: false, reason: 'REDIRECT_MISMATCH' };
  }
  return { valid: true, sub: parsed.sub.trim(), exp: parsed.exp, iat: parsed.iat };
}

function readProcessEnv(): LoginEnv {
  const env =
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  return {
    supabaseUrl: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
    authTokenSecret: env.AUTH_TOKEN_SECRET,
  };
}

function normalizeEnvValue(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed || trimmed.startsWith('[SENSITIVE]')) return '';
  return trimmed;
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function parseBodyValue(body: unknown): unknown {
  if (typeof body === 'string') {
    try {
      return JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (body instanceof Uint8Array) {
    try {
      return JSON.parse(textDecoder.decode(body));
    } catch {
      return null;
    }
  }
  return body;
}

async function readRequestBody(
  req: LoginRequestLike
): Promise<{ body: unknown; tooLarge: boolean }> {
  if (req.body !== undefined) {
    return { body: parseBodyValue(req.body), tooLarge: false };
  }
  const iteratorFactory = req[Symbol.asyncIterator];
  if (typeof iteratorFactory !== 'function') {
    return { body: undefined, tooLarge: false };
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  for await (const chunk of req as AsyncIterable<unknown>) {
    let bytes: Uint8Array;
    if (chunk instanceof Uint8Array) {
      bytes = chunk;
    } else if (typeof chunk === 'string') {
      bytes = textEncoder.encode(chunk);
    } else {
      return { body: null, tooLarge: false };
    }
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      return { body: null, tooLarge: true };
    }
    chunks.push(bytes);
  }
  if (chunks.length === 0) {
    return { body: undefined, tooLarge: false };
  }
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { body: parseBodyValue(merged), tooLarge: false };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sendJson(
  res: LoginResponseLike,
  statusCode: number,
  payload: unknown,
  extraHeaders: Record<string, string> = {}
): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(extraHeaders)) {
    res.setHeader(name, value);
  }
  res.end(JSON.stringify(payload));
}

function extractHashedToken(payload: unknown): string | null {
  if (!isRecord(payload)) return null;
  if (isRecord(payload.properties) && typeof payload.properties.hashed_token === 'string') {
    const token = payload.properties.hashed_token.trim();
    if (token) return token;
  }
  if (typeof payload.hashed_token === 'string' && payload.hashed_token.trim()) {
    return payload.hashed_token.trim();
  }
  return null;
}

export function createLoginHandler(
  options: LoginHandlerOptions = {}
): (req: LoginRequestLike, res: LoginResponseLike) => Promise<void> {
  const fetchImpl: LoginFetch = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const getEnv = options.getEnv ?? readProcessEnv;
  const nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));

  return async function loginHandler(req, res): Promise<void> {
    if ((req.method ?? '').toUpperCase() !== 'POST') {
      sendJson(res, 405, { error: 'POST 요청만 지원해요.' }, { Allow: 'POST' });
      return;
    }

    const bodyResult = await readRequestBody(req);
    if (bodyResult.tooLarge) {
      sendJson(res, 400, { error: '요청 본문이 너무 커요.' });
      return;
    }
    const parsed = bodyResult.body;
    if (!isRecord(parsed)) {
      sendJson(res, 400, { error: '요청 형식을 확인해 주세요.' });
      return;
    }

    const rawToken = typeof parsed.token === 'string' ? parsed.token.trim() : '';
    const rawCode = typeof parsed.code === 'string' ? parsed.code.trim() : '';
    const rawRedirectUri = typeof parsed.redirectUri === 'string' ? parsed.redirectUri.trim() : '';

    if (!rawToken && (!rawCode || !rawRedirectUri)) {
      sendJson(res, 400, { error: 'Seedtick Auth 로그인 토큰 또는 인가 코드가 필요해요.' });
      return;
    }
    if (
      rawToken.length > MAX_FIELD_LENGTH ||
      rawCode.length > MAX_FIELD_LENGTH ||
      rawRedirectUri.length > MAX_FIELD_LENGTH
    ) {
      sendJson(res, 400, { error: '인증 요청 값이 너무 길어요.' });
      return;
    }

    const env = getEnv();
    const authTokenSecret = normalizeEnvValue(env.authTokenSecret);
    if (!authTokenSecret) {
      sendJson(res, 503, { error: AUTH_SECRET_MISSING_ERROR });
      return;
    }

    const supabaseUrl = normalizeEnvValue(env.supabaseUrl);
    const supabaseAnonKey = normalizeEnvValue(env.supabaseAnonKey);
    const supabaseServiceRoleKey = normalizeEnvValue(env.supabaseServiceRoleKey);
    if (
      !supabaseUrl ||
      !supabaseAnonKey ||
      !supabaseServiceRoleKey ||
      !isValidHttpUrl(supabaseUrl)
    ) {
      sendJson(res, 503, { error: SUPABASE_ENV_MISSING_ERROR });
      return;
    }

    const now = nowSeconds();
    const verification = rawToken
      ? await verifySeedtickAuthToken(rawToken, authTokenSecret, now)
      : await verifySeedtickAuthCode(rawCode, authTokenSecret, rawRedirectUri, now);

    if (!verification.valid) {
      sendJson(res, 401, { error: INVALID_AUTH_ERROR });
      return;
    }

    const baseUrl = supabaseUrl.replace(/\/+$/, '');
    const internalEmail = await deriveInternalAuthEmail(verification.sub);
    const adminHeaders = {
      apikey: supabaseServiceRoleKey,
      Authorization: `Bearer ${supabaseServiceRoleKey}`,
      'Content-Type': 'application/json',
    };

    // 1. 내부 Supabase 계정이 없으면 자동 생성(Allow new users to sign up OFF 환경에서도 Admin API는 동작)
    let createUserRes: LoginFetchResponseLike;
    try {
      createUserRes = await fetchImpl(`${baseUrl}/auth/v1/admin/users`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          email: internalEmail,
          email_confirm: true,
          user_metadata: {
            provider: AUTH_TOKEN_ISSUER,
            sub: verification.sub,
          },
        }),
      });
    } catch {
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }
    if (!createUserRes.ok && createUserRes.status !== 422) {
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }

    // 2. magiclink hashed_token 발급 (메일 발송 없음)
    let linkRes: LoginFetchResponseLike;
    try {
      linkRes = await fetchImpl(`${baseUrl}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ type: 'magiclink', email: internalEmail }),
      });
    } catch {
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }
    if (!linkRes.ok) {
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }
    let linkData: unknown = null;
    try {
      linkData = await linkRes.json();
    } catch {
      linkData = null;
    }
    const hashedToken = extractHashedToken(linkData);
    if (!hashedToken) {
      sendJson(res, 502, { error: BAD_RESPONSE_ERROR });
      return;
    }

    // 3. hashed_token을 즉시 검증해 표준 Supabase access_token + refresh_token 세션 발급
    let verifyRes: LoginFetchResponseLike;
    try {
      verifyRes = await fetchImpl(`${baseUrl}/auth/v1/verify`, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ type: 'magiclink', token_hash: hashedToken }),
      });
    } catch {
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }
    if (!verifyRes.ok) {
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }
    let sessionData: unknown = null;
    try {
      sessionData = await verifyRes.json();
    } catch {
      sessionData = null;
    }
    if (
      !isRecord(sessionData) ||
      typeof sessionData.access_token !== 'string' ||
      typeof sessionData.refresh_token !== 'string'
    ) {
      sendJson(res, 502, { error: BAD_RESPONSE_ERROR });
      return;
    }

    sendJson(res, 200, {
      access_token: sessionData.access_token,
      refresh_token: sessionData.refresh_token,
      token_type: typeof sessionData.token_type === 'string' ? sessionData.token_type : 'bearer',
      expires_in: typeof sessionData.expires_in === 'number' ? sessionData.expires_in : undefined,
      sub: verification.sub,
    });
  };
}

export default createLoginHandler();
