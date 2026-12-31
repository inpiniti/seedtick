// login.ts - 아이디(이메일 별칭) 로그인을 위한 Vercel 서버리스 함수
// anon key + 사용자가 입력한 비밀번호로만 Supabase Auth에 인증한다. (service_role 키 사용 금지)
// Vercel Function으로 단독 빌드되므로 ../src/ 를 직접 import하지 않고 자체 완결형으로 유지한다.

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
  aliases?: string;
}

export interface LoginHandlerOptions {
  fetchImpl?: LoginFetch;
  getEnv?: () => LoginEnv;
}

const MAX_FIELD_LENGTH = 200;
const MAX_BODY_BYTES = 16 * 1024;
const GENERIC_CREDENTIALS_ERROR = '아이디와 비밀번호를 다시 확인해 주세요.';
const ENV_MISSING_ERROR =
  'Supabase 환경변수가 설정되지 않아 아이디 로그인을 사용할 수 없어요. Vercel 환경변수를 확인해 주세요.';
const ALIASES_MISSING_ERROR =
  '아이디 로그인 별칭(BOARD_LOGIN_ALIASES)이 설정되지 않았어요. 이메일로 로그인하거나 Vercel 환경변수를 확인해 주세요.';
const UPSTREAM_UNAVAILABLE_ERROR = '로그인 서버가 응답하지 않아요. 잠시 후 다시 시도해 주세요.';
const BAD_RESPONSE_ERROR = '로그인 응답을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.';

function isEmailIdentifier(identifier: string): boolean {
  return identifier.trim().includes('@');
}

function isValidAliasEntry(id: string, email: string): boolean {
  if (!id || !email) return false;
  if (id.includes('@')) return false;
  if (/\s/.test(id) || /\s/.test(email)) return false;
  const atIndex = email.indexOf('@');
  return atIndex > 0 && atIndex < email.length - 1;
}

/**
 * `BOARD_LOGIN_ALIASES` 문자열을 아이디→이메일 매핑으로 해석한다.
 *
 * 형식: `아이디:이메일` 항목을 쉼표 또는 줄바꿈으로 구분한다.
 * 공백·형식이 잘못된 항목은 조용히 무시한다.
 */
export function parseLoginAliases(raw: string | undefined | null): Record<string, string> {
  const aliases: Record<string, string> = {};
  if (!raw) return aliases;
  for (const entry of raw.split(/[\r\n,]+/)) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(':');
    if (separator <= 0) continue;
    const id = trimmed.slice(0, separator).trim().toLowerCase();
    const email = trimmed.slice(separator + 1).trim().toLowerCase();
    if (!isValidAliasEntry(id, email)) continue;
    aliases[id] = email;
  }
  return aliases;
}

/** identifier가 이메일(``@`` 포함)이면 그대로, 아이디면 별칭 매핑에서 이메일을 찾는다. */
export function resolveLoginIdentifier(
  identifier: string,
  aliases: Record<string, string>
): string | null {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (isEmailIdentifier(trimmed)) return trimmed;
  return aliases[trimmed.toLowerCase()] ?? null;
}

/** 원본 별칭 문자열에서 identifier에 해당하는 이메일을 해석한다. */
export function resolveLoginEmail(
  identifier: string,
  rawAliases?: string | null
): string | null {
  return resolveLoginIdentifier(identifier, parseLoginAliases(rawAliases));
}

function readProcessEnv(): LoginEnv {
  const env =
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
  return {
    supabaseUrl: env.SUPABASE_URL || env.VITE_SUPABASE_URL,
    supabaseAnonKey: env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY,
    aliases: env.BOARD_LOGIN_ALIASES,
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
      return JSON.parse(new TextDecoder().decode(body));
    } catch {
      return null;
    }
  }
  return body;
}

async function readRequestBody(req: LoginRequestLike): Promise<{ body: unknown; tooLarge: boolean }> {
  if (req.body !== undefined) {
    return { body: parseBodyValue(req.body), tooLarge: false };
  }
  const iteratorFactory = req[Symbol.asyncIterator];
  if (typeof iteratorFactory !== 'function') {
    return { body: undefined, tooLarge: false };
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  for await (const chunk of req as AsyncIterable<unknown>) {
    let bytes: Uint8Array;
    if (chunk instanceof Uint8Array) {
      bytes = chunk;
    } else if (typeof chunk === 'string') {
      bytes = encoder.encode(chunk);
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

export function createLoginHandler(
  options: LoginHandlerOptions = {}
): (req: LoginRequestLike, res: LoginResponseLike) => Promise<void> {
  const fetchImpl: LoginFetch = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const getEnv = options.getEnv ?? readProcessEnv;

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

    const rawIdentifier = parsed.identifier;
    const rawPassword = parsed.password;
    if (typeof rawIdentifier !== 'string' || typeof rawPassword !== 'string') {
      sendJson(res, 400, { error: '아이디와 비밀번호를 입력해 주세요.' });
      return;
    }

    const identifier = rawIdentifier.trim();
    if (!identifier || !rawPassword) {
      sendJson(res, 400, { error: '아이디와 비밀번호를 입력해 주세요.' });
      return;
    }
    if (identifier.length > MAX_FIELD_LENGTH || rawPassword.length > MAX_FIELD_LENGTH) {
      sendJson(res, 400, { error: '아이디 또는 비밀번호가 너무 길어요.' });
      return;
    }

    const env = getEnv();
    const supabaseUrl = normalizeEnvValue(env.supabaseUrl);
    const supabaseAnonKey = normalizeEnvValue(env.supabaseAnonKey);
    if (!supabaseUrl || !supabaseAnonKey || !isValidHttpUrl(supabaseUrl)) {
      sendJson(res, 503, { error: ENV_MISSING_ERROR });
      return;
    }

    const aliases = parseLoginAliases(normalizeEnvValue(env.aliases));
    const email = resolveLoginIdentifier(identifier, aliases);
    if (!email) {
      if (!isEmailIdentifier(identifier) && Object.keys(aliases).length === 0) {
        sendJson(res, 503, { error: ALIASES_MISSING_ERROR });
        return;
      }
      sendJson(res, 401, { error: GENERIC_CREDENTIALS_ERROR });
      return;
    }

    const endpoint = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/token?grant_type=password`;
    let authRes: LoginFetchResponseLike;
    try {
      authRes = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          apikey: supabaseAnonKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password: rawPassword }),
      });
    } catch {
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }

    if (!authRes.ok) {
      if (authRes.status === 400 || authRes.status === 401) {
        sendJson(res, 401, { error: GENERIC_CREDENTIALS_ERROR });
        return;
      }
      sendJson(res, 502, { error: UPSTREAM_UNAVAILABLE_ERROR });
      return;
    }

    let data: unknown;
    try {
      data = await authRes.json();
    } catch {
      data = null;
    }
    if (
      !isRecord(data) ||
      typeof data.access_token !== 'string' ||
      typeof data.refresh_token !== 'string'
    ) {
      sendJson(res, 502, { error: BAD_RESPONSE_ERROR });
      return;
    }

    sendJson(res, 200, data);
  };
}

export default createLoginHandler();
