// Vercel 서버리스 함수: 유튜브 공개 페이지를 대신 받아오는 릴레이.
// api-gateway(HF Space)에서 YouTube로 직접 접속이 차단(ECONNRESET·타임아웃)될 때 사용한다.
// 오픈 프록시가 되지 않도록 대상 호스트와 경로를 유튜브 수집용 경로로만 제한한다.

const ALLOWED_HOSTS = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i;
const ALLOWED_PATHS = ['/feed/hype', '/playlist', '/watch', '/api/timedtext'];
const ALLOWED_PATH_PREFIXES = ['/youtubei/'];
const FETCH_TIMEOUT_MS = 18_000;
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
// 유튜브로 전달할 요청 헤더만 허용한다. (Authorization 등 릴레이 인증 헤더는 전달하지 않는다.)
const FORWARD_HEADERS = [
  'user-agent',
  'accept',
  'accept-language',
  'cookie',
  'content-type',
  'origin',
  'referer',
  'sec-ch-ua',
  'sec-ch-ua-mobile',
  'sec-ch-ua-platform',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'sec-fetch-user',
  'upgrade-insecure-requests',
  'x-youtube-client-name',
  'x-youtube-client-version',
];

export const config = { maxDuration: 25 };

function sendError(res, status, message) {
  res.status(status).json({ error: { code: 'RELAY_ERROR', message } });
}

function isAllowedTarget(parsed) {
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (!ALLOWED_HOSTS.test(parsed.hostname)) return false;
  const pathname = parsed.pathname;
  if (ALLOWED_PATHS.includes(pathname)) return true;
  return ALLOWED_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

async function readRequestBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') return req.body;
    if (Buffer.isBuffer(req.body)) return req.body;
    if (req.body instanceof Uint8Array) return Buffer.from(req.body);
    return JSON.stringify(req.body);
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

function buildUpstreamHeaders(req) {
  const headers = {};
  for (const name of FORWARD_HEADERS) {
    const value = req.headers[name];
    if (typeof value === 'string' && value) headers[name] = value;
  }
  if (!headers['user-agent']) headers['user-agent'] = DEFAULT_UA;
  return headers;
}

function readTargetUrl(req) {
  const raw = req.query?.url;
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw) && typeof raw[0] === 'string') return raw[0];
  return undefined;
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendError(res, 405, 'GET or POST only');
    return;
  }
  const target = readTargetUrl(req);
  if (!target) {
    sendError(res, 400, 'url query parameter is required');
    return;
  }
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    sendError(res, 400, 'invalid url');
    return;
  }
  if (!isAllowedTarget(parsed)) {
    sendError(res, 403, 'host or path is not allowed');
    return;
  }

  try {
    const method = req.method;
    const body = method === 'POST' ? await readRequestBody(req) : undefined;
    const upstream = await fetch(parsed.toString(), {
      method,
      headers: buildUpstreamHeaders(req),
      body,
      redirect: 'follow',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const buffer = Buffer.from(await upstream.arrayBuffer());
    res.status(upstream.status);
    res.setHeader('content-type', upstream.headers.get('content-type') ?? 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-relay-upstream-status', String(upstream.status));
    res.send(buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    sendError(res, 502, `upstream fetch failed: ${message}`);
  }
}
