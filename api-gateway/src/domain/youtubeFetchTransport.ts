// 유튜브 페이지 fetch 전송 계층.
// HF Space 같은 클라우드 IP에서는 YouTube가 소켓을 ECONNRESET/타임아웃으로 끊는 경우가 있어,
// 직접 fetch 실패 시 curl 서브프로세스 → 릴레이(hype-archive Vercel 함수, 기본) 순으로 자동 폴백한다.
// 한 번 성공한 전송 방식을 기억해 이후 요청은 그 방식부터 시도한다.

export type YoutubeTransport = 'direct' | 'curl' | 'relay';
export type YoutubeFetchMode = 'auto' | YoutubeTransport;

export interface YoutubeTransportFetch {
  fetchImpl: typeof fetch;
  getLastTransport(): YoutubeTransport | undefined;
}

export interface CurlResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export type CurlSpawn = (args: string[], signal: AbortSignal) => Promise<CurlResult>;

export interface CreateYoutubeTransportFetchOptions {
  mode?: YoutubeFetchMode;
  /**
   * 릴레이 URL.
   * - `{url}` 템플릿을 포함하면 쿼리형 커스텀 릴레이: GET/POST·자막 URL 모두 전달하고 본문/헤더를 그대로 넘긴다.
   * - 템플릿이 없으면 Jina Reader 스타일: base URL 뒤에 원본 URL을 붙이고 GET만 지원한다(자막 제외).
   */
  relayUrl?: string;
  /** 릴레이 인증 토큰 (선택. Authorization: Bearer로 전달) */
  relayApiKey?: string;
  directTimeoutMs?: number;
  curlTimeoutMs?: number;
  relayTimeoutMs?: number;
  /** 릴레이 요청 최소 간격(ms). 0이면 간격 제한 없음. 미지정 시 템플릿 릴레이는 0, Jina는 자동. */
  relayMinIntervalMs?: number;
  spawnCurl?: CurlSpawn;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal | null) => Promise<void>;
}

const DEFAULT_DIRECT_TIMEOUT_MS = 6_000;
const DEFAULT_CURL_TIMEOUT_MS = 6_000;
const DEFAULT_RELAY_TIMEOUT_MS = 24_000;
// r.jina.ai 무인증 한도(약 20회/분) 이하로 간격을 둔다.
const DEFAULT_RELAY_INTERVAL_MS = 3_300;
const RELAY_KEY_INTERVAL_MS = 200;
const TRANSPORTS: YoutubeTransport[] = ['direct', 'curl', 'relay'];
const YOUTUBE_HOST_RE = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i;
// 릴레이 인증 헤더가 유튜브로 새지 않도록 전달하면 안 되는 헤더.
const SKIPPED_FORWARD_HEADERS = new Set([
  'authorization',
  'host',
  'content-length',
  'accept-encoding',
  'connection',
]);

export function isYoutubeUrl(url: string): boolean {
  try {
    return YOUTUBE_HOST_RE.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

function withTimeout(signal: AbortSignal | null | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  const controller = new AbortController();
  const forward = (source: AbortSignal) => {
    if (source.aborted) controller.abort(source.reason);
    else source.addEventListener('abort', () => controller.abort(source.reason), { once: true });
  };
  forward(signal);
  forward(timeout);
  return controller.signal;
}

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? new Error('aborted'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function headerEntries(headers: RequestInit['headers']): Array<[string, string]> {
  if (!headers) return [];
  if (headers instanceof Headers) return [...headers.entries()];
  if (Array.isArray(headers)) return headers.map(([key, value]) => [key, String(value)]);
  return Object.entries(headers).map(([key, value]) => [key, String(value)]);
}

function forwardHeaders(
  headers: RequestInit['headers'],
  relayApiKey?: string
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of headerEntries(headers)) {
    if (SKIPPED_FORWARD_HEADERS.has(key.toLowerCase())) continue;
    out[key] = value;
  }
  if (relayApiKey) out.authorization = `Bearer ${relayApiKey}`;
  return out;
}

function bodyToString(body: RequestInit['body']): string | undefined {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body));
  throw new Error('curl transport does not support this request body type');
}

async function spawnCurl(args: string[], signal: AbortSignal): Promise<CurlResult> {
  const proc = Bun.spawn(['curl', ...args], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const onAbort = () => {
    try {
      proc.kill();
    } catch {
      // 이미 종료된 경우 무시한다.
    }
  };
  if (signal.aborted) onAbort();
  else signal.addEventListener('abort', onAbort, { once: true });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { exitCode, stdout, stderr };
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export function createYoutubeTransportFetch(
  baseFetch: typeof fetch,
  options: CreateYoutubeTransportFetchOptions = {}
): YoutubeTransportFetch {
  const mode = options.mode ?? 'auto';
  const relayIsTemplate = Boolean(options.relayUrl?.includes('{url}'));
  const relayBase = options.relayUrl
    ? relayIsTemplate
      ? options.relayUrl
      : options.relayUrl.endsWith('/')
        ? options.relayUrl
        : `${options.relayUrl}/`
    : undefined;
  const relayApiKey = options.relayApiKey;
  const directTimeoutMs = options.directTimeoutMs ?? DEFAULT_DIRECT_TIMEOUT_MS;
  const curlTimeoutMs = options.curlTimeoutMs ?? DEFAULT_CURL_TIMEOUT_MS;
  const relayTimeoutMs = options.relayTimeoutMs ?? DEFAULT_RELAY_TIMEOUT_MS;
  const relayIntervalMs =
    options.relayMinIntervalMs ??
    (relayIsTemplate ? 0 : relayApiKey ? RELAY_KEY_INTERVAL_MS : DEFAULT_RELAY_INTERVAL_MS);
  const runCurl = options.spawnCurl ?? spawnCurl;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? wait;

  let preferred: YoutubeTransport = mode === 'auto' ? 'direct' : mode;
  let lastTransport: YoutubeTransport | undefined;
  let nextRelayAt = 0;

  async function viaDirect(url: string, init: RequestInit | undefined): Promise<Response> {
    const signal = withTimeout(init?.signal, directTimeoutMs);
    return baseFetch(url, { ...init, signal });
  }

  async function viaCurl(url: string, init: RequestInit | undefined): Promise<Response> {
    const method = (init?.method ?? 'GET').toUpperCase();
    const signal = withTimeout(init?.signal, curlTimeoutMs);
    const args = [
      '-sS',
      '--compressed',
      '--max-time',
      String(Math.max(1, Math.ceil(curlTimeoutMs / 1000))),
      '-X',
      method,
      '-w',
      '\n%{http_code}',
    ];
    for (const [key, value] of headerEntries(init?.headers)) {
      args.push('-H', `${key}: ${value}`);
    }
    const body = bodyToString(init?.body);
    if (body !== undefined) args.push('--data-binary', body);
    args.push(url);
    const result = await runCurl(args, signal);
    if (result.exitCode !== 0) {
      const detail = result.stderr.trim() || `exit ${result.exitCode}`;
      throw new Error(`curl fetch failed: ${detail}`);
    }
    const splitAt = result.stdout.lastIndexOf('\n');
    if (splitAt < 0) throw new Error('curl response missing HTTP status line');
    const bodyText = result.stdout.slice(0, splitAt);
    const status = Number.parseInt(result.stdout.slice(splitAt + 1).trim(), 10);
    if (!Number.isFinite(status) || status <= 0) {
      throw new Error(`curl invalid HTTP status: ${result.stdout.slice(splitAt + 1)}`);
    }
    return new Response(bodyText, {
      status,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }

  async function viaRelay(
    url: string,
    init: RequestInit | undefined,
    relayBaseUrl: string
  ): Promise<Response> {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (relayIntervalMs > 0) {
      const waitMs = nextRelayAt - now();
      if (waitMs > 0) await sleep(waitMs, init?.signal);
      nextRelayAt = Math.max(now(), nextRelayAt) + relayIntervalMs;
    }
    let requestUrl: string;
    let requestMethod: string;
    let requestHeaders: Record<string, string>;
    let requestBody: RequestInit['body'];
    if (relayIsTemplate) {
      requestUrl = relayBaseUrl.replace('{url}', encodeURIComponent(url));
      requestMethod = method;
      requestHeaders = forwardHeaders(init?.headers, relayApiKey);
      requestBody = method === 'GET' || method === 'HEAD' ? undefined : init?.body;
    } else {
      // Jina Reader: 경로 뒤에 원본 URL을 그대로 붙인다. 커스텀 UA를 보내면 403이 나므로 최소 헤더만 보낸다.
      requestUrl = `${relayBaseUrl}${url}`;
      requestMethod = 'GET';
      requestHeaders = {
        'X-Return-Format': 'html',
        accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      };
      if (relayApiKey) requestHeaders.authorization = `Bearer ${relayApiKey}`;
      requestBody = undefined;
    }
    const signal = withTimeout(init?.signal, relayTimeoutMs);
    const response = await baseFetch(requestUrl, {
      method: requestMethod,
      headers: requestHeaders,
      ...(requestBody !== undefined ? { body: requestBody } : {}),
      signal,
    });
    const text = await response.text();
    return new Response(text, {
      status: response.status,
      statusText: response.statusText,
      headers: {
        'content-type': response.headers.get('content-type') ?? 'text/html; charset=utf-8',
      },
    });
  }

  function buildOrder(relayAllowed: boolean): YoutubeTransport[] {
    const start = preferred === 'relay' && !relayAllowed ? 0 : TRANSPORTS.indexOf(preferred);
    const rotated = [
      ...TRANSPORTS.slice(Math.max(0, start)),
      ...TRANSPORTS.slice(0, Math.max(0, start)),
    ];
    return rotated.filter((transport) => transport !== 'relay' || relayAllowed);
  }

  const fetchImpl = (async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit
  ): Promise<Response> => {
    if (input instanceof Request) return baseFetch(input, init);
    const url = typeof input === 'string' ? input : input.toString();
    if (!isYoutubeUrl(url)) return baseFetch(input, init);

    const method = (init?.method ?? 'GET').toUpperCase();
    const isCaptionUrl = url.includes('/api/timedtext');
    // 커스텀 템플릿 릴레이는 GET/POST와 자막 URL을 모두 전달할 수 있고,
    // Jina 스타일 릴레이는 GET만 지원하며 timedtext는 422로 실패한다.
    const relayAllowed =
      Boolean(relayBase) &&
      (relayIsTemplate || method === 'GET') &&
      (!isCaptionUrl || relayIsTemplate);
    // Jina 릴레이로 이미 전환된 환경에서는 자막 URL을 바로 포기해 설명란 폴백으로 넘어간다.
    if (isCaptionUrl && !relayAllowed && (preferred === 'relay' || mode === 'relay')) {
      throw new Error(`YouTube caption URL skipped: relay does not support timedtext (${url})`);
    }

    const order =
      mode === 'auto'
        ? buildOrder(relayAllowed)
        : mode === 'relay' && !relayAllowed
          ? buildOrder(false)
          : [mode];
    if (order.length === 0) throw new Error(`No YouTube transport available for ${url}`);

    const errors: string[] = [];
    for (const transport of order) {
      if (init?.signal?.aborted) {
        throw init.signal.reason ?? new Error('aborted');
      }
      try {
        let response: Response;
        if (transport === 'direct') response = await viaDirect(url, init);
        else if (transport === 'curl') response = await viaCurl(url, init);
        else response = await viaRelay(url, init, relayBase as string);
        preferred = transport;
        lastTransport = transport;
        return response;
      } catch (error) {
        if (init?.signal?.aborted) {
          throw init.signal.reason ?? error;
        }
        const message = error instanceof Error ? error.message : String(error);
        errors.push(`${transport}: ${message}`);
      }
    }
    throw new Error(`YouTube fetch failed via ${order.join(', ')}: ${errors.join(' | ')}`);
  }) as typeof fetch;

  return {
    fetchImpl,
    getLastTransport: () => lastTransport,
  };
}
