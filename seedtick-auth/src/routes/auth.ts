// auth.ts - Seedtick 중앙 Auth 홈/로그인/세션/토큰 검증 라우트
import { createHash, timingSafeEqual } from 'node:crypto';
import { Elysia } from 'elysia';
import { env } from '../config/env.ts';
import {
  AUTH_COOKIE_NAME,
  buildAuthCookieHeader,
  buildClearedAuthCookieHeader,
  parseAuthCookieToken,
} from '../domain/auth/AuthCookie.ts';
import {
  extractBearerToken,
  signAuthCode,
  signAuthToken,
  verifyAuthCode,
  verifyAuthToken,
} from '../domain/auth/AuthToken.ts';

export function isAuthConfigured(): boolean {
  return Boolean(env.authLoginId && env.authLoginPassword && env.authTokenSecret);
}

export function authTokenTtlSeconds(): number {
  return Math.max(1, Math.floor(env.authTokenTtlDays * 86400));
}

function jsonResponse(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function htmlResponse(html: string, status = 200): Response {
  return new Response(html, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

function redirectResponse(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      'Cache-Control': 'no-store',
    },
  });
}

function constantTimeTextEquals(provided: string, expected: string): boolean {
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

function readBodyField(
  body: unknown,
  key: 'loginId' | 'password' | 'redirectUri' | 'state' | 'code'
): string {
  if (typeof body !== 'object' || body === null) return '';
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&#39;');
}

function resolvePopupOrigin(rawOrigin: string | undefined): string | null {
  if (!rawOrigin) return null;
  const normalized = rawOrigin.trim().replace(/\/+$/u, '');
  if (!normalized) return null;
  try {
    if (new URL(normalized).origin !== normalized) return null;
  } catch {
    return null;
  }
  return env.authAllowedOrigins.includes(normalized) ? normalized : null;
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/** OAuth 2.0 리다이렉트 콜백 URL을 검증한다(허용된 origin + http/https만 통과). */
function resolveRedirectUri(rawRedirectUri: string | undefined): string | null {
  if (!rawRedirectUri) return null;
  const trimmed = rawRedirectUri.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  if (hasControlChars(trimmed)) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (parsed.username || parsed.password) return null;
  if (!env.authAllowedOrigins.includes(parsed.origin)) return null;
  parsed.hash = '';
  return parsed.toString();
}

function sanitizeState(rawState: string | undefined): string | null {
  if (!rawState) return null;
  const trimmed = rawState.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (hasControlChars(trimmed)) return null;
  return trimmed;
}

function buildOAuthCallbackUrl(redirectUri: string, code: string, state: string | null): string {
  const target = new URL(redirectUri);
  target.searchParams.set('code', code);
  if (state) target.searchParams.set('state', state);
  return target.toString();
}

/** 요청 Origin이 허용목록에 있을 때만 정확한 Origin CORS 헤더를 생성한다(와일드카드 금지). */
export function buildAllowedCorsHeaders(request: Request): Record<string, string> {
  const allowedOrigin = resolvePopupOrigin(request.headers.get('origin') ?? undefined);
  if (!allowedOrigin) return {};
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function sanitizeNextPath(rawNext: string | undefined): string {
  const fallback = '/';
  if (!rawNext) return fallback;
  const value = rawNext.trim();
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  if (value.includes('\\')) return fallback;
  if (hasControlChars(value)) return fallback;
  try {
    const parsed = new URL(value, 'https://auth.local');
    if (parsed.origin !== 'https://auth.local') return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</gu, '\\u003c')
    .replace(/>/gu, '\\u003e')
    .replace(/&/gu, '\\u0026')
    .replace(/\u2028/gu, '\\u2028')
    .replace(/\u2029/gu, '\\u2029');
}

type VerifiedAuthToken = { valid: true; sub: string; exp: number; iat: number };

function verifyCookieSession(request: Request): VerifiedAuthToken | null {
  if (!env.authTokenSecret) return null;
  const cookieToken = parseAuthCookieToken(request.headers.get('cookie'));
  if (!cookieToken) return null;
  const result = verifyAuthToken(cookieToken, env.authTokenSecret);
  return result.valid ? result : null;
}

function verifySessionFromRequest(request: Request): VerifiedAuthToken | null {
  if (!env.authTokenSecret) return null;
  const bearer = extractBearerToken(request.headers.get('authorization'));
  if (bearer) {
    const result = verifyAuthToken(bearer, env.authTokenSecret);
    if (result.valid) return result;
  }
  return verifyCookieSession(request);
}

const PAGE_STYLE = `
:root{
  --bg:#f2f4f6;
  --card:#ffffff;
  --text:#191f28;
  --sub:#6b7684;
  --border:#e5e8eb;
  --blue:#3182f6;
  --blue-hover:#1b64da;
  --red:#f04452;
}
*{box-sizing:border-box}
html,body{min-height:100%}
body{margin:0;display:flex;align-items:center;justify-content:center;padding:24px;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Noto Sans KR",sans-serif;font-size:15px;line-height:1.5}
.card{width:100%;max-width:380px;background:var(--card);border:1px solid var(--border);border-radius:20px;padding:28px 24px;box-shadow:0 10px 30px rgba(25,31,40,.06)}
.brand{font-size:13px;font-weight:700;color:var(--blue);letter-spacing:.02em;margin-bottom:10px}
h1{font-size:22px;font-weight:700;margin:0 0 8px;letter-spacing:-0.02em}
h2{font-size:15px;font-weight:700;margin:0 0 6px}
.desc{font-size:14px;color:var(--sub);margin:0 0 22px}
.field{margin-bottom:14px}
label{display:block;font-size:13px;font-weight:600;color:var(--sub);margin-bottom:6px}
input{width:100%;height:48px;border-radius:12px;border:1px solid var(--border);background:#f9fafb;color:var(--text);padding:0 14px;font-size:15px}
input:focus{outline:2px solid var(--blue);outline-offset:1px;background:#fff}
input::placeholder{color:#b0b8c1}
.error{margin:0 0 14px;padding:10px 12px;border-radius:10px;background:#fff1f2;color:var(--red);font-size:13.5px;font-weight:600}
.error[hidden]{display:none}
button{width:100%;height:48px;border:none;border-radius:12px;background:var(--blue);color:#fff;font-size:15.5px;font-weight:700;cursor:pointer;transition:background .12s}
button:hover{background:var(--blue-hover)}
button:disabled{opacity:.55;cursor:not-allowed}
.notice{padding:12px 14px;border-radius:12px;background:#f2f4f6;color:var(--sub);font-size:13.5px}
.status{margin:0 0 14px;padding:12px 14px;border-radius:12px;background:#f2f4f6;font-size:14px;font-weight:600}
.status p{margin:0}
.guide{margin-top:18px;padding-top:16px;border-top:1px solid var(--border);font-size:13.5px;color:var(--sub)}
.guide p{margin:0}
code{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;color:var(--text)}
`;

function renderNotConfiguredNotice(): string {
  return `<div class="notice" role="status">
        지금은 Auth 설정이 없어서 로그인할 수 없어요.<br />
        서버에 <code>AUTH_LOGIN_ID</code>, <code>AUTH_LOGIN_PASSWORD</code>, <code>AUTH_TOKEN_SECRET</code> 환경변수를 설정해 주세요.
      </div>`;
}

function renderLoginFormMarkup(): string {
  return `<form id="loginForm" novalidate>
        <div class="field">
          <label for="loginId">아이디</label>
          <input id="loginId" name="loginId" type="text" autocomplete="username" required placeholder="아이디를 입력해 주세요" />
        </div>
        <div class="field">
          <label for="password">비밀번호</label>
          <input id="password" name="password" type="password" autocomplete="current-password" required placeholder="비밀번호를 입력해 주세요" />
        </div>
        <div id="loginError" class="error" role="alert" aria-live="assertive" hidden></div>
        <button id="loginSubmit" type="submit">로그인하기</button>
      </form>`;
}

function buildLoginScript(options: {
  popup: boolean;
  popupOrigin: string | null;
  redirectUri: string | null;
  state: string | null;
  nextPath: string;
}): string {
  const config = serializeForInlineScript({
    popup: options.popup && Boolean(options.popupOrigin),
    popupOrigin: options.popupOrigin,
    redirectUri: options.redirectUri,
    state: options.state,
    nextPath: options.nextPath,
  });
  return `<script>
(function () {
  var config = ${config};
  var form = document.getElementById('loginForm');
  var loginIdInput = document.getElementById('loginId');
  var passwordInput = document.getElementById('password');
  var errorEl = document.getElementById('loginError');
  var submitBtn = document.getElementById('loginSubmit');
  var submitting = false;

  function showError(message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
  }
  function resetButton() {
    submitting = false;
    submitBtn.disabled = false;
    submitBtn.removeAttribute('aria-busy');
    submitBtn.textContent = '로그인하기';
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (submitting) return;
    var loginId = loginIdInput.value.trim();
    var password = passwordInput.value;
    errorEl.hidden = true;
    if (!loginId || !password) {
      showError('아이디와 비밀번호를 모두 입력해 주세요.');
      return;
    }
    submitting = true;
    submitBtn.disabled = true;
    submitBtn.setAttribute('aria-busy', 'true');
    submitBtn.textContent = '로그인 중…';
    var payload = { loginId: loginId, password: password };
    if (config.redirectUri) payload.redirectUri = config.redirectUri;
    if (config.state) payload.state = config.state;
    fetch('/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, data: data };
      });
    }).then(function (result) {
      if (!result.ok) {
        var message = result.data && result.data.error && result.data.error.message
          ? result.data.error.message
          : '로그인에 실패했어요. 잠시 후 다시 시도해 주세요.';
        showError(message);
        resetButton();
        return;
      }
      var data = result.data || {};
      if (config.popup && config.popupOrigin) {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(
            { type: 'seedtick-auth', token: data.token, expiresAt: data.expiresAt },
            config.popupOrigin
          );
        }
        window.close();
        return;
      }
      if (data.redirectUrl) {
        window.location.replace(data.redirectUrl);
        return;
      }
      window.location.replace(config.nextPath || '/');
    }).catch(function () {
      showError('네트워크에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
      resetButton();
    });
  });
})();
</script>`;
}

function renderHomePage(options: {
  configured: boolean;
  session: VerifiedAuthToken | null;
}): string {
  let mainContent: string;
  let script = '';

  if (options.session) {
    mainContent = `<div class="status" role="status">
        <p>로그인됨 · ${escapeHtml(options.session.sub)}</p>
      </div>
      <div id="logoutError" class="error" role="alert" aria-live="assertive" hidden></div>
      <button id="logoutButton" type="button">로그아웃</button>`;
    script = `<script>
(function () {
  var button = document.getElementById('logoutButton');
  var errorEl = document.getElementById('logoutError');
  if (!button) return;
  button.addEventListener('click', function () {
    button.disabled = true;
    button.textContent = '로그아웃 중…';
    fetch('/auth/logout', { method: 'POST', credentials: 'same-origin' })
      .then(function (res) {
        if (!res.ok) throw new Error('logout failed');
        window.location.replace('/');
      })
      .catch(function () {
        if (errorEl) {
          errorEl.textContent = '로그아웃하지 못했어요. 잠시 후 다시 시도해 주세요.';
          errorEl.hidden = false;
        }
        button.disabled = false;
        button.textContent = '로그아웃';
      });
  });
})();
</script>`;
  } else if (options.configured) {
    mainContent = renderLoginFormMarkup();
    script = buildLoginScript({
      popup: false,
      popupOrigin: null,
      redirectUri: null,
      state: null,
      nextPath: '/',
    });
  } else {
    mainContent = renderNotConfiguredNotice();
  }

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Seedtick Auth</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
  <main class="card">
    <div class="brand">SEEDTICK AUTH</div>
    <h1>Seedtick Auth</h1>
    <p class="desc">Seedtick Auth — 한 번 로그인하면 시크릿 인증이 필요한 서비스에서 토큰을 발급해요</p>
    ${mainContent}
    <section class="guide">
      <h2>토큰 발급</h2>
      <p>서비스에서 로그인 팝업을 열면 로그인된 세션으로 토큰을 발급해 해당 서비스에 전달해요. 토큰 원문은 이 화면에 표시하지 않아요.</p>
    </section>
  </main>
  ${script}
</body>
</html>`;
}

function renderLoginPage(options: {
  configured: boolean;
  popup: boolean;
  popupOrigin: string | null;
  redirectUri: string | null;
  state: string | null;
  nextPath: string;
}): string {
  const bodyContent = options.configured ? renderLoginFormMarkup() : renderNotConfiguredNotice();
  const script = options.configured
    ? buildLoginScript({
        popup: options.popup,
        popupOrigin: options.popupOrigin,
        redirectUri: options.redirectUri,
        state: options.state,
        nextPath: options.nextPath,
      })
    : '';

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Seedtick 로그인</title>
<style>${PAGE_STYLE}</style>
</head>
<body>
  <main class="card">
    <div class="brand">SEEDTICK AUTH</div>
    <h1>${options.configured ? 'Seedtick 로그인' : 'Auth 설정이 필요해요'}</h1>
    <p class="desc">${options.configured ? '한 번 로그인하면 시크릿이 필요한 서비스에 바로 사용할 수 있어요.' : '로그인 기능을 켜려면 서버 환경변수를 먼저 설정해 주세요.'}</p>
    ${bodyContent}
  </main>
  ${script}
</body>
</html>`;
}

function renderAuthenticatedPopupPage(options: {
  token: string;
  expiresAt: string;
  origin: string;
}): string {
  const config = serializeForInlineScript({
    type: 'seedtick-auth',
    token: options.token,
    expiresAt: options.expiresAt,
    origin: options.origin,
  });
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Seedtick 로그인 완료</title>
<style>${PAGE_STYLE}
.card{text-align:center}
</style>
</head>
<body>
  <main class="card">
    <div class="brand">SEEDTICK AUTH</div>
    <h1>이미 로그인되어 있어요</h1>
    <p class="desc">로그인 정보를 전달하고 창을 닫을게요.</p>
  </main>
  <script>
(function () {
  var payload = ${config};
  try {
    if (window.opener && !window.opener.closed) {
      window.opener.postMessage(
        { type: payload.type, token: payload.token, expiresAt: payload.expiresAt },
        payload.origin
      );
    }
  } finally {
    window.close();
  }
})();
</script>
</body>
</html>`;
}

export const authRoute = new Elysia()
  .get('/', ({ request }) => {
    const configured = isAuthConfigured();
    const session = configured ? verifyCookieSession(request) : null;
    return htmlResponse(renderHomePage({ configured, session }));
  })
  .get('/login', ({ request }) => {
    const url = new URL(request.url);
    const wantsPopup = url.searchParams.get('popup') === '1';
    const popupOrigin = wantsPopup
      ? resolvePopupOrigin(url.searchParams.get('origin') ?? undefined)
      : null;
    const redirectUri = resolveRedirectUri(url.searchParams.get('redirect_uri') ?? undefined);
    const state = sanitizeState(url.searchParams.get('state') ?? undefined);
    const nextPath = sanitizeNextPath(url.searchParams.get('next') ?? undefined);
    const configured = isAuthConfigured();

    if (configured) {
      const session = verifyCookieSession(request);
      if (session) {
        const cookieToken = parseAuthCookieToken(request.headers.get('cookie'));
        if (cookieToken && popupOrigin) {
          return htmlResponse(
            renderAuthenticatedPopupPage({
              token: cookieToken,
              expiresAt: new Date(session.exp * 1000).toISOString(),
              origin: popupOrigin,
            })
          );
        }
        if (redirectUri) {
          const issued = signAuthCode({
            sub: session.sub,
            redirectUri,
            secret: env.authTokenSecret,
          });
          return redirectResponse(buildOAuthCallbackUrl(redirectUri, issued.code, state));
        }
        return redirectResponse(nextPath);
      }
    }

    return htmlResponse(
      renderLoginPage({
        configured,
        popup: wantsPopup && Boolean(popupOrigin),
        popupOrigin,
        redirectUri,
        state,
        nextPath,
      })
    );
  })
  .post('/auth/login', ({ body }) => {
    if (!isAuthConfigured()) {
      return jsonResponse(
        {
          error: {
            code: 'AUTH_NOT_CONFIGURED',
            message: 'Auth 설정이 필요해요. 서버 환경변수를 확인해 주세요.',
          },
        },
        503
      );
    }

    const loginId = readBodyField(body, 'loginId').trim();
    const password = readBodyField(body, 'password');
    const loginIdMatches = constantTimeTextEquals(loginId, env.authLoginId);
    const passwordMatches = constantTimeTextEquals(password, env.authLoginPassword);
    if (!loginIdMatches || !passwordMatches) {
      return jsonResponse(
        {
          error: {
            code: 'INVALID_CREDENTIALS',
            message: '아이디 또는 비밀번호가 맞지 않아요.',
          },
        },
        401
      );
    }

    const ttlSeconds = authTokenTtlSeconds();
    const signed = signAuthToken({
      sub: env.authLoginId,
      ttlSeconds,
      secret: env.authTokenSecret,
    });
    const expiresAt = new Date(signed.payload.exp * 1000).toISOString();

    const redirectUri = resolveRedirectUri(readBodyField(body, 'redirectUri'));
    const state = sanitizeState(readBodyField(body, 'state'));
    let redirectUrl: string | undefined;
    if (redirectUri) {
      const issued = signAuthCode({
        sub: env.authLoginId,
        redirectUri,
        secret: env.authTokenSecret,
      });
      redirectUrl = buildOAuthCallbackUrl(redirectUri, issued.code, state);
    }

    return jsonResponse(
      {
        token: signed.token,
        sub: signed.payload.sub,
        expiresAt,
        ...(redirectUrl ? { redirectUrl } : {}),
      },
      200,
      {
        'Set-Cookie': buildAuthCookieHeader(signed.token, ttlSeconds),
      }
    );
  })
  .post('/auth/token', ({ body, request }) => {
    const corsHeaders = buildAllowedCorsHeaders(request);
    if (!env.authTokenSecret) {
      return jsonResponse(
        {
          error: {
            code: 'AUTH_NOT_CONFIGURED',
            message: 'Auth 설정이 필요해요. 서버 환경변수를 확인해 주세요.',
          },
        },
        503,
        corsHeaders
      );
    }

    const code = readBodyField(body, 'code').trim();
    const redirectUri = resolveRedirectUri(readBodyField(body, 'redirectUri'));
    if (!code || !redirectUri) {
      return jsonResponse(
        {
          error: {
            code: 'INVALID_REQUEST',
            message: '유효한 인가 코드와 콜백 주소가 필요해요.',
          },
        },
        400,
        corsHeaders
      );
    }

    const verified = verifyAuthCode(code, env.authTokenSecret, redirectUri);
    if (!verified.valid) {
      return jsonResponse(
        {
          error: {
            code: 'INVALID_CODE',
            message: '로그인 코드가 만료되었거나 올바르지 않아요. 다시 로그인해 주세요.',
          },
        },
        401,
        corsHeaders
      );
    }

    const ttlSeconds = authTokenTtlSeconds();
    const signed = signAuthToken({
      sub: verified.sub,
      ttlSeconds,
      secret: env.authTokenSecret,
    });
    const expiresAt = new Date(signed.payload.exp * 1000).toISOString();
    return jsonResponse(
      { token: signed.token, sub: signed.payload.sub, expiresAt },
      200,
      corsHeaders
    );
  })
  .get('/auth/session', ({ request }) => {
    const corsHeaders = buildAllowedCorsHeaders(request);
    const verification = verifySessionFromRequest(request);
    if (!verification) return jsonResponse({ authenticated: false }, 200, corsHeaders);
    return jsonResponse(
      {
        authenticated: true,
        sub: verification.sub,
        expiresAt: new Date(verification.exp * 1000).toISOString(),
      },
      200,
      corsHeaders
    );
  })
  .post('/auth/logout', ({ request }) => {
    const corsHeaders = buildAllowedCorsHeaders(request);
    return jsonResponse({ ok: true }, 200, {
      ...corsHeaders,
      'Set-Cookie': buildClearedAuthCookieHeader(),
    });
  })
  .get('/auth/verify', ({ request }) => {
    const corsHeaders = buildAllowedCorsHeaders(request);
    const bearer = extractBearerToken(request.headers.get('authorization'));
    if (!bearer || !env.authTokenSecret) return jsonResponse({ valid: false }, 200, corsHeaders);
    const result = verifyAuthToken(bearer, env.authTokenSecret);
    if (!result.valid) return jsonResponse({ valid: false }, 200, corsHeaders);
    return jsonResponse({ valid: true, sub: result.sub, exp: result.exp }, 200, corsHeaders);
  });

export { AUTH_COOKIE_NAME };
