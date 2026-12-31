import type { ApiGatewayEnv } from '../../config/env.ts';
import { hypeSupabaseConfig } from '../../config/env.ts';
import type { GatewayClient } from '../clients/GatewayClient.ts';
import type { SupabaseClient, SupabaseOperation } from '../clients/SupabaseClient.ts';
import { JobError } from '../errors.ts';
import type { JobDefinition } from '../types.ts';
import {
  optBoolean,
  optEnum,
  optInteger,
  optString,
  optStringArray,
  reqString,
} from '../validation.ts';

// 유튜브 하이프 리더보드 수집 잡.
// Playwright 없이 일반 fetch로 받아 페이지의 ytInitialData / ytInitialPlayerResponse JSON을 파싱한다.
// (2026-12-17 실측: /feed/hype 선반(Top 100 + 주제별) + ../playlist?list=OLH... 전체 100개를
//  일반 GET으로 얻을 수 있었다. 렌더링 방식이 바뀌면 여기서만 파서를 고치면 된다.)

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

// 요청당 기본 타임아웃과 재시도 지연(초기 1회 + 최대 2회 재시도).
// 직접 fetch→curl→릴레이 폴백 체인 전체를 한 번의 시도 안에 담을 수 있게 40초로 둔다.
const PAGE_TIMEOUT_MS = 40_000;
const DEFAULT_RETRY_DELAYS_MS = [1000, 3000];
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503, 504]);
const RETRYABLE_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EPIPE',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);
const NON_RETRYABLE_ERROR_CODES = new Set(['ENOTFOUND', 'EAI_NONAME', 'ERR_INVALID_URL']);
const RETRYABLE_ERROR_PATTERN =
  /ECONNRESET|socket connection was closed|socket hang up|fetch failed|other side closed|connection (?:closed|reset|timed out)|timed? ?out/i;

// 브라우저에 가까운 요청 헤더. 동의 쿠키(SOCS=CAI)로 동의 페이지 리다이렉트를 피한다.
const PAGE_HEADERS: Record<string, string> = {
  'user-agent': USER_AGENT,
  accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8',
  'sec-ch-ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
  'upgrade-insecure-requests': '1',
  cookie: 'SOCS=CAI',
};

// 하이프 피드 HTML 1차 수집이 실패했을 때 쓰는 InnerTube browse API 대체 경로.
// 응답 JSON은 ytInitialData와 같은 구조(contents.twoColumnBrowseResultsRenderer 등)라 기존 파서를 그대로 쓴다.
const HYPE_BROWSE_ID = 'FEhype_leaderboard';
const INNERTUBE_BROWSE_URL = 'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false';
const INNERTUBE_CLIENT_VERSION = '2.20241202.01.00';

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** `{ runs:[{text}] }` / `{ simpleText }` / `{ content }` 형태에서 텍스트를 뽑는다. */
function runsText(node: unknown): string | undefined {
  const rec = asRecord(node);
  if (!rec) return undefined;
  if (typeof rec.simpleText === 'string') return rec.simpleText;
  if (typeof rec.content === 'string') return rec.content;
  if (typeof rec.text === 'string') return rec.text;
  const runTexts = asArray(rec.runs)
    .map((run) => asRecord(run)?.text)
    .filter((text): text is string => typeof text === 'string');
  if (runTexts.length > 0) return runTexts.join('');
  return undefined;
}

/** `var <name> = {...};` JSON을 문자열/이스케이프를 고려한 균형 스캔으로 추출한다. */
export function extractJsonVar(html: string, varName: string): JsonRecord {
  const marker = `var ${varName} = `;
  const markerAt = html.indexOf(marker);
  if (markerAt < 0) throw JobError.upstream(`${varName} not found in page`);
  const start = html.indexOf('{', markerAt + marker.length);
  if (start < 0) throw JobError.upstream(`${varName} JSON object not found`);

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i] as string;
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1)) as JsonRecord;
        } catch {
          throw JobError.upstream(`${varName} JSON parse failed`);
        }
      }
    }
  }
  throw JobError.upstream(`${varName} JSON is not terminated`);
}

function findBrowsePlaylistId(node: unknown): string | undefined {
  const rec = asRecord(node);
  if (!rec) {
    for (const item of asArray(node)) {
      const found = findBrowsePlaylistId(item);
      if (found) return found;
    }
    return undefined;
  }
  const browse = asRecord(rec.browseEndpoint);
  const browseId = browse?.browseId;
  if (typeof browseId === 'string' && browseId.startsWith('VL')) return browseId.slice(2);
  for (const value of Object.values(rec)) {
    const found = findBrowsePlaylistId(value);
    if (found) return found;
  }
  return undefined;
}

function collectByKey(node: unknown, key: string, out: JsonRecord[]): void {
  const rec = asRecord(node);
  if (!rec) {
    for (const item of asArray(node)) collectByKey(item, key, out);
    return;
  }
  const hit = asRecord(rec[key]);
  if (hit) out.push(hit);
  for (const value of Object.values(rec)) collectByKey(value, key, out);
}

export interface HypeEntry {
  rank: number;
  videoId: string;
  title: string;
  channelName: string | null;
  channelId: string | null;
  viewCountText: string | null;
  publishedTimeText: string | null;
  durationText: string | null;
  badgeLabel: string | null;
  thumbnailUrl: string;
  watchUrl: string;
}

export interface HypeBoard {
  board: 'overall' | 'topic';
  topic: string | null;
  title: string;
  playlistId: string | null;
  source: 'playlist' | 'shelf';
  entries: HypeEntry[];
}

function makeEntry(partial: Omit<HypeEntry, 'thumbnailUrl' | 'watchUrl'>): HypeEntry {
  return {
    ...partial,
    thumbnailUrl: `https://i.ytimg.com/vi/${partial.videoId}/hqdefault.jpg`,
    watchUrl: `https://www.youtube.com/watch?v=${partial.videoId}`,
  };
}

function badgeLabels(node: unknown): string[] {
  const labels: string[] = [];
  const collect = (value: unknown): void => {
    const rec = asRecord(value);
    if (!rec) {
      for (const item of asArray(value)) collect(item);
      return;
    }
    const badge = asRecord(rec.metadataBadgeRenderer) ?? asRecord(rec.badgeViewModel);
    const label = badge?.label ?? badge?.badgeText;
    if (typeof label === 'string') labels.push(label);
    for (const child of Object.values(rec)) collect(child);
  };
  collect(node);
  return labels;
}

function parseShelfEntry(renderer: JsonRecord, rank: number): HypeEntry | null {
  const videoId = renderer.videoId;
  if (typeof videoId !== 'string' || !videoId) return null;
  const channelRun = asArray(asRecord(renderer.shortBylineText)?.runs)[0];
  const channelEndpoint = asRecord(asRecord(channelRun)?.navigationEndpoint);
  const browse = asRecord(channelEndpoint?.browseEndpoint);
  const labels = badgeLabels(renderer.badges);
  return makeEntry({
    rank,
    videoId,
    title: runsText(renderer.title) ?? '',
    channelName: runsText(channelRun) ?? null,
    channelId: typeof browse?.browseId === 'string' ? browse.browseId : null,
    viewCountText: null,
    publishedTimeText: null,
    durationText: null,
    badgeLabel: labels[0] ?? null,
  });
}

/**
 * /feed/hype `ytInitialData`에서 "하이프" 탭 선반들을 뽑는다.
 * 선반 제목 "Top 100"은 전체 보드, 그 외(게임·음악 등)는 주제 보드다.
 * 각 선반에는 초기 표시분(16개)과 "모두 보기" 플레이리스트 ID가 들어 있다.
 */
export function parseHypeFeedShelves(data: JsonRecord): HypeBoard[] {
  const tabs = asArray(asRecord(asRecord(data.contents)?.twoColumnBrowseResultsRenderer)?.tabs);
  let hypeTab: JsonRecord | undefined;
  for (const tab of tabs) {
    const tabRenderer = asRecord(asRecord(tab)?.tabRenderer);
    const title = typeof tabRenderer?.title === 'string' ? tabRenderer.title : '';
    if (
      tabRenderer?.selected === true ||
      title.includes('하이프') ||
      title.toLowerCase() === 'hype'
    ) {
      hypeTab = tabRenderer;
      break;
    }
  }
  if (!hypeTab) throw JobError.upstream('Hype tab not found in ytInitialData');

  const sections = asArray(asRecord(asRecord(hypeTab.content)?.sectionListRenderer)?.contents);
  const boards: HypeBoard[] = [];
  for (const section of sections) {
    for (const item of asArray(asRecord(asRecord(section)?.itemSectionRenderer)?.contents)) {
      const shelf = asRecord(asRecord(item)?.shelfRenderer);
      if (!shelf) continue;
      const title = runsText(shelf.title) ?? '';
      const items = asArray(asRecord(asRecord(shelf.content)?.horizontalListRenderer)?.items);
      if (!title || items.length === 0) continue;
      const entries = items
        .map((entry, index) => {
          const renderer = asRecord(asRecord(entry)?.gridVideoRenderer);
          return renderer ? parseShelfEntry(renderer, index + 1) : null;
        })
        .filter((entry): entry is HypeEntry => entry !== null);
      if (entries.length === 0) continue;
      boards.push({
        board: title === 'Top 100' ? 'overall' : 'topic',
        topic: title === 'Top 100' ? null : title,
        title,
        playlistId: findBrowsePlaylistId(shelf.menu) ?? null,
        source: 'shelf',
        entries,
      });
    }
  }
  if (boards.length === 0) throw JobError.upstream('No hype shelves found in ytInitialData');
  return boards;
}

/** 플레이리스트 페이지 `ytInitialData`의 lockupViewModel(전체 순위 순서)들을 엔트리로 바꾼다. */
export function parsePlaylistEntries(data: JsonRecord): HypeEntry[] {
  const lockups: JsonRecord[] = [];
  collectByKey(data, 'lockupViewModel', lockups);

  return lockups
    .map((lockup, index) => {
      const contentId = lockup.contentId;
      if (typeof contentId !== 'string' || !contentId) return null;
      const meta = asRecord(asRecord(asRecord(lockup.metadata)?.lockupMetadataViewModel)?.metadata);
      const metadata = asRecord(meta?.contentMetadataViewModel);
      const rows = asArray(metadata?.metadataRows).map((row) => asRecord(row));
      const channelPart = asRecord(asArray(rows[0]?.metadataParts)[0]);
      const channelText = asRecord(channelPart?.text);
      const commandRun = asRecord(asArray(channelText?.commandRuns)[0]);
      const onTap = asRecord(commandRun?.onTap);
      const channelBrowse = asRecord(asRecord(onTap?.innertubeCommand)?.browseEndpoint);

      const viewRowParts = asArray(rows[1]?.metadataParts)
        .map((part) => asRecord(part))
        .filter(Boolean) as JsonRecord[];
      const viewCountText = runsText(viewRowParts[0]?.text) ?? null;
      const publishedTimeText = runsText(viewRowParts[1]?.text) ?? null;

      let durationText: string | null = null;
      const overlays = asArray(
        asRecord(asRecord(lockup.contentImage)?.thumbnailViewModel)?.overlays
      );
      for (const overlay of overlays) {
        const badges = asArray(
          asRecord(asRecord(overlay)?.thumbnailBottomOverlayViewModel)?.badges
        );
        for (const badge of badges) {
          const badgeViewModel = asRecord(asRecord(badge)?.thumbnailBadgeViewModel);
          const badgeText = badgeViewModel?.text;
          if (typeof badgeText === 'string' && /^\d+:\d{2}/.test(badgeText))
            durationText = badgeText;
        }
      }

      const metaModel = asRecord(asRecord(lockup.metadata)?.lockupMetadataViewModel);
      return makeEntry({
        rank: index + 1,
        videoId: contentId,
        title: runsText(metaModel?.title) ?? '',
        channelName: runsText(channelText) ?? null,
        channelId: typeof channelBrowse?.browseId === 'string' ? channelBrowse.browseId : null,
        viewCountText,
        publishedTimeText,
        durationText,
        badgeLabel: badgeLabels(rows).find((label) => label.includes('하이프')) ?? null,
      });
    })
    .filter((entry): entry is HypeEntry => entry !== null);
}

function parseCaptionJson3(body: string): string {
  try {
    const parsed = JSON.parse(body) as JsonRecord;
    const texts: string[] = [];
    for (const event of asArray(parsed.events)) {
      for (const seg of asArray(asRecord(event)?.segs)) {
        const utf8 = asRecord(seg)?.utf8;
        if (typeof utf8 === 'string') texts.push(utf8);
      }
    }
    return texts.join(' ').replace(/\s+/g, ' ').trim();
  } catch {
    return '';
  }
}

export interface FetchTextOptions {
  /** 재시도 전 대기 시간 목록. 길이 = 최대 재시도 횟수 (기본 [1000, 3000] → 총 3회 시도). */
  retryDelaysMs?: number[];
  /** 요청 1회당 타임아웃 (기본 25초). */
  timeoutMs?: number;
  /** 기본 페이지 헤더를 덮어쓸 헤더. */
  headers?: Record<string, string>;
  /** 기본 GET 외의 메서드(POST 등). */
  method?: string;
  /** 요청 본문. */
  body?: string;
}

/** 호출자 signal 과 요청 타임아웃을 합친 취소 신호를 만든다. */
function withRequestTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  if (!signal) return timeout;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([signal, timeout]);
  // AbortSignal.any 미지원 런타임 폴백
  const controller = new AbortController();
  const forward = (source: AbortSignal) => {
    if (source.aborted) controller.abort(source.reason);
    else source.addEventListener('abort', () => controller.abort(source.reason), { once: true });
  };
  forward(signal);
  forward(timeout);
  return controller.signal;
}

/** 일시적 네트워크 오류(ECONNRESET, fetch failed, 소켓 종료, 타임아웃 등)인지 판별한다. */
function isRetryableFetchError(error: unknown, depth = 0): boolean {
  if (depth > 4 || !error) return false;
  if (typeof error === 'string') return RETRYABLE_ERROR_PATTERN.test(error);
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && code) {
    if (RETRYABLE_ERROR_CODES.has(code)) return true;
    if (NON_RETRYABLE_ERROR_CODES.has(code)) return false;
  }
  if (error.name === 'TimeoutError') return true;
  if (RETRYABLE_ERROR_PATTERN.test(error.message)) return true;
  if (error.cause && isRetryableFetchError(error.cause, depth + 1)) return true;
  return false;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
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

function abortedFetchError(url: string, attempts: number): JobError {
  return JobError.upstream(`YouTube fetch aborted: ${url}`, undefined, {
    attempts,
    cancelled: true,
  });
}

/**
 * 페이지/JSON 텍스트를 가져온다. 일시적 오류·재시도 가능한 상태 코드는 지수 백오프로 재시도하고,
 * 호출자 취소(AbortSignal)는 재시도 없이 즉시 중단한다.
 */
export async function fetchPageText(
  fetchImpl: typeof fetch,
  url: string,
  signal?: AbortSignal,
  options: FetchTextOptions = {}
): Promise<string> {
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const timeoutMs = options.timeoutMs ?? PAGE_TIMEOUT_MS;
  const headers = options.headers ?? PAGE_HEADERS;
  const maxAttempts = retryDelays.length + 1;
  let attempts = 0;
  let lastStatus: number | undefined;
  let lastReason = 'unknown error';

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (signal?.aborted) throw abortedFetchError(url, attempts);
    attempts = attempt;
    let retryable = false;
    try {
      const response = await fetchImpl(url, {
        method: options.method ?? 'GET',
        headers,
        body: options.body,
        signal: withRequestTimeout(signal, timeoutMs),
      });
      if (response.ok) return await response.text();
      lastStatus = response.status;
      let bodySnippet = '';
      try {
        bodySnippet = (await response.text()).replace(/\s+/g, ' ').trim().slice(0, 300);
      } catch {
        bodySnippet = '';
      }
      lastReason = bodySnippet
        ? `HTTP ${response.status}: ${bodySnippet}`
        : `HTTP ${response.status}`;
      retryable = RETRYABLE_STATUS_CODES.has(response.status);
    } catch (cause) {
      if (signal?.aborted) throw abortedFetchError(url, attempts);
      lastStatus = undefined;
      lastReason = String(cause);
      retryable = isRetryableFetchError(cause);
    }

    if (!retryable || attempt >= maxAttempts) break;
    try {
      await sleep(retryDelays[attempt - 1] ?? 0, signal);
    } catch {
      throw abortedFetchError(url, attempts);
    }
  }

  throw JobError.upstream(
    `YouTube fetch failed after ${attempts} attempt(s): ${url} (last: ${lastReason})`,
    lastStatus,
    { attempts, reason: lastReason }
  );
}

export interface HypeLeaderboardResult {
  sourceUrl: string;
  country: string;
  locale: string;
  capturedAt: string;
  entryCount: number;
  boards: HypeBoard[];
}

export interface VideoTranscriptResult {
  videoId: string;
  title: string;
  channelName: string | null;
  channelId: string | null;
  description: string;
  durationSeconds: number | null;
  captionLanguage: string | null;
  captionText: string;
  source: 'captions' | 'description';
}

/** KST(Asia/Seoul) 기준 YYYY-MM-DD. */
export function kstDateString(from: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(from);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

const INNERTUBE_HEADERS: Record<string, string> = {
  'user-agent': USER_AGENT,
  accept: 'application/json',
  'content-type': 'application/json',
  'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8',
  origin: 'https://www.youtube.com',
  referer: 'https://www.youtube.com/feed/hype',
  cookie: 'SOCS=CAI',
};

/**
 * 하이프 피드 `ytInitialData`를 가져온다. 1차 HTML 페이지 fetch가 재시도 후에도 실패하면
 * InnerTube browse API(FEhype_leaderboard) JSON으로 폴백한다. 응답 JSON 구조가 동일해
 * parseHypeFeedShelves를 그대로 쓴다.
 */
async function fetchHypeFeedData(
  fetchImpl: typeof fetch,
  options: { country: string; locale: string; sourceUrl: string },
  signal?: AbortSignal,
  fetchOptions: FetchTextOptions = {}
): Promise<JsonRecord> {
  const { country, locale, sourceUrl } = options;
  try {
    const feedHtml = await fetchPageText(fetchImpl, sourceUrl, signal, fetchOptions);
    return extractJsonVar(feedHtml, 'ytInitialData');
  } catch (htmlError) {
    if (signal?.aborted) throw htmlError;
    try {
      const body = JSON.stringify({
        context: {
          client: {
            clientName: 'WEB',
            clientVersion: INNERTUBE_CLIENT_VERSION,
            hl: locale,
            gl: country,
          },
        },
        browseId: HYPE_BROWSE_ID,
      });
      const raw = await fetchPageText(fetchImpl, INNERTUBE_BROWSE_URL, signal, {
        ...fetchOptions,
        method: 'POST',
        body,
        headers: INNERTUBE_HEADERS,
      });
      return JSON.parse(raw) as JsonRecord;
    } catch (browseError) {
      if (signal?.aborted) throw browseError;
      throw JobError.upstream(
        `YouTube hype feed fetch failed (html + innertube fallback): ${sourceUrl}`,
        undefined,
        { html: String(htmlError), innertube: String(browseError) }
      );
    }
  }
}

export async function collectHypeLeaderboard(
  fetchImpl: typeof fetch,
  options: {
    country: string;
    locale: string;
    scope: 'overall' | 'topics' | 'all';
    includePlaylists: boolean;
  },
  signal?: AbortSignal,
  fetchOptions: FetchTextOptions = {}
): Promise<HypeLeaderboardResult> {
  const { country, locale, scope, includePlaylists } = options;
  const sourceUrl = `https://www.youtube.com/feed/hype?gl=${country}&hl=${locale}`;
  const feedData = await fetchHypeFeedData(
    fetchImpl,
    { country, locale, sourceUrl },
    signal,
    fetchOptions
  );
  const shelves = parseHypeFeedShelves(feedData);

  // 플레이리스트 HTML은 서로 독립이라 병렬로 받는다. (릴레이 사용 시 전송 계층이 간격을 조율한다.)
  const maybeBoards = await Promise.all(
    shelves.map(async (shelf): Promise<HypeBoard | null> => {
      if (scope === 'overall' && shelf.board !== 'overall') return null;
      if (scope === 'topics' && shelf.board !== 'topic') return null;
      let board = shelf;
      if (includePlaylists && shelf.playlistId) {
        try {
          const playlistUrl = `https://www.youtube.com/playlist?list=${shelf.playlistId}&gl=${country}&hl=${locale}`;
          const playlistHtml = await fetchPageText(fetchImpl, playlistUrl, signal, fetchOptions);
          const entries = parsePlaylistEntries(extractJsonVar(playlistHtml, 'ytInitialData'));
          if (entries.length > 0) board = { ...shelf, source: 'playlist', entries };
        } catch {
          // 플레이리스트 실패 시 선반 초기 표시분으로 폴백한다.
        }
      }
      return board;
    })
  );
  const boards = maybeBoards.filter((board): board is HypeBoard => board !== null);

  return {
    sourceUrl,
    country,
    locale,
    capturedAt: new Date().toISOString(),
    entryCount: boards.reduce((sum, board) => sum + board.entries.length, 0),
    boards,
  };
}

export async function fetchVideoTranscript(
  fetchImpl: typeof fetch,
  options: { videoId: string; locale: string; maxCaptionChars: number },
  signal?: AbortSignal,
  fetchOptions: FetchTextOptions = {}
): Promise<VideoTranscriptResult> {
  const { videoId, locale, maxCaptionChars } = options;
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}&gl=KR&hl=${locale}`;
  const html = await fetchPageText(fetchImpl, watchUrl, signal, fetchOptions);
  const player = extractJsonVar(html, 'ytInitialPlayerResponse');
  const details = asRecord(player.videoDetails) ?? {};

  const tracks = asArray(
    asRecord(asRecord(player.captions)?.playerCaptionsTracklistRenderer)?.captionTracks
  )
    .map((track) => asRecord(track))
    .filter(Boolean) as JsonRecord[];
  const preferred =
    tracks.find((track) => String(track.languageCode ?? '').startsWith(locale)) ??
    tracks.find((track) => track.kind !== 'asr') ??
    tracks[0];

  let captionText = '';
  const baseUrl = preferred?.baseUrl;
  if (typeof baseUrl === 'string' && baseUrl) {
    try {
      const separator = baseUrl.includes('?') ? '&' : '?';
      const response = await fetchImpl(`${baseUrl}${separator}fmt=json3`, {
        headers: {
          'user-agent': USER_AGENT,
          referer: watchUrl,
        },
        signal,
      });
      if (response.ok) {
        captionText = parseCaptionJson3(await response.text()).slice(0, maxCaptionChars);
      }
    } catch {
      captionText = '';
    }
  }

  const description = typeof details.shortDescription === 'string' ? details.shortDescription : '';
  const durationSeconds =
    typeof details.lengthSeconds === 'string' ? Number(details.lengthSeconds) : undefined;

  return {
    videoId,
    title: typeof details.title === 'string' ? details.title : '',
    channelName: typeof details.author === 'string' ? details.author : null,
    channelId: typeof details.channelId === 'string' ? details.channelId : null,
    description,
    durationSeconds:
      durationSeconds !== undefined && Number.isFinite(durationSeconds) ? durationSeconds : null,
    captionLanguage: typeof preferred?.languageCode === 'string' ? preferred.languageCode : null,
    captionText,
    source: captionText ? 'captions' : 'description',
  };
}

export const HYPE_SUMMARY_SYSTEM_PROMPT =
  '당신은 유튜브 영상 큐레이션 편집자입니다. 주어진 자료(자막 또는 설명란) 안에서만 요약하고, 자료에 없는 내용을 추측해서 지어내지 마세요. 원문을 길게 인용하지 말고 구조화된 분석으로 재가공하세요. 반드시 JSON만 출력하세요.';

export interface HypeVideoSummary {
  core: string;
  timeline: string[];
  hypeFactors: string[];
  keywords: string[];
}

export function buildHypeSummaryPrompt(input: {
  title: string;
  channelName: string | null;
  description: string;
  captionText: string;
  source: 'captions' | 'description';
}): string {
  const material = (
    input.source === 'captions' && input.captionText ? input.captionText : input.description || ''
  ).slice(0, 9000);
  return `다음 유튜브 영상의 분석 요약을 JSON으로 만들어 주세요.

영상 제목: ${input.title}
채널명: ${input.channelName ?? ''}
자료 종류: ${input.source === 'captions' ? '자막' : '설명란'}
자료:
${material || '(자료 없음. 제목만으로 만들 수 있는 범위에서만 쓰고, 핵심 요약에 자료가 부족하다고 명시하세요.)'}

출력 형식 (JSON만):
{
  "core": "영상을 안 봐도 이해할 수 있도록 핵심 메시지·결과를 3~5문장으로 요약",
  "timeline": ["전개 순서대로 주요 장면/논점을 짧게 나눈 항목들 (자료에 있는 흐름만)"],
  "hypeFactors": ["시청자가 하이프 포인트를 보낼 만큼 반응한 이유를 자료 근거로 해석한 항목들"],
  "keywords": ["핵심 키워드 5~10개"]
}`;
}

export function parseHypeSummaryJson(text: string): HypeVideoSummary {
  const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw JobError.upstream('요약 JSON을 찾지 못했어요');
  let parsed: JsonRecord;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1)) as JsonRecord;
  } catch {
    throw JobError.upstream('요약 JSON 파싱에 실패했어요');
  }
  const strings = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];
  if (typeof parsed.core !== 'string' || !parsed.core.trim()) {
    throw JobError.upstream('요약 core가 비어 있어요');
  }
  return {
    core: parsed.core.trim(),
    timeline: strings(parsed.timeline).slice(0, 8),
    hypeFactors: strings(parsed.hypeFactors).slice(0, 6),
    keywords: strings(parsed.keywords).slice(0, 10),
  };
}

/** 요약 실패 사유가 기록되는 단계. */
export type HypeSummaryStage = 'transcript' | 'llm' | 'parse' | 'db';

export interface HypeSummaryFailureReason {
  videoId: string;
  stage: HypeSummaryStage;
  message: string;
}

export const HYPE_SUMMARY_FAILURE_REASON_LIMIT = 5;
const SUMMARY_FAILURE_MESSAGE_MAX = 300;

/** 실패 메시지에서 토큰/키류를 마스킹하고 300자 이내로 자른다. */
export function sanitizeSummaryFailureMessage(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***')
    .replace(/\beyJ[A-Za-z0-9._-]{8,}/g, '***')
    .replace(/\bsk[-_][A-Za-z0-9._-]{8,}/g, '***')
    .replace(
      /((?:api[_-]?key|apikey|service[_-]?key|key|token|secret|authorization)=)[^&\s"']+/gi,
      '$1***'
    )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, SUMMARY_FAILURE_MESSAGE_MAX);
}

export type HypeCrudExtra = {
  rows?: unknown;
  values?: Record<string, unknown>;
  filters?: Record<string, string | number | boolean | null>;
  select?: string;
  order?: string;
  limit?: number;
  onConflict?: string;
  single?: boolean;
};

export type HypeCrud = (
  operation: SupabaseOperation,
  table: string,
  extra?: HypeCrudExtra
) => Promise<Record<string, unknown>>;

export interface HypeSummaryTarget {
  videoId: string;
  title: string;
  channelName: string | null;
  description: string | null;
}

export interface HypeSummaryBatchResult {
  created: number;
  failed: number;
  reasons: HypeSummaryFailureReason[];
}

/**
 * 요약 대상 영상들을 자막/설명란 확보 → LLM 요약(1회 재시도) → videos 업로드 순서로 처리한다.
 * 자막 수집이 실패해도 이미 가진 제목/채널/설명란(없으면 제목/채널만)으로 요약을 시도한다.
 */
export async function summarizeHypeVideos(params: {
  fetchImpl: typeof fetch;
  gateway: GatewayClient;
  crud: HypeCrud;
  targets: HypeSummaryTarget[];
  locale: string;
  model?: string;
  signal?: AbortSignal;
}): Promise<HypeSummaryBatchResult> {
  const { fetchImpl, gateway, crud, targets, locale, model, signal } = params;
  const MAX_CONCURRENCY = 3;
  const result: HypeSummaryBatchResult = { created: 0, failed: 0, reasons: [] };

  const recordFailure = (videoId: string, stage: HypeSummaryStage, err: unknown): void => {
    result.failed += 1;
    if (result.reasons.length >= HYPE_SUMMARY_FAILURE_REASON_LIMIT) return;
    const raw = err instanceof Error ? err.message : String(err);
    result.reasons.push({ videoId, stage, message: sanitizeSummaryFailureMessage(raw) });
  };

  let nextIndex = 0;
  const summarizeNext = async (): Promise<void> => {
    while (true) {
      if (signal?.aborted) return;
      const index = nextIndex;
      nextIndex += 1;
      const target = targets[index];
      if (!target) return;
      const videoId = target.videoId;

      let transcript: VideoTranscriptResult | null = null;
      try {
        transcript = await fetchVideoTranscript(
          fetchImpl,
          { videoId, locale, maxCaptionChars: 12000 },
          signal
        );
      } catch {
        // 자막/영상 페이지 파싱 실패 시 제목·채널(과 기존 설명란)만으로 요약을 시도한다.
        transcript = null;
      }

      const title = transcript?.title || target.title || '';
      const channelName = transcript?.channelName ?? target.channelName;
      const description = transcript?.description || target.description || '';
      const captionText = transcript?.captionText ?? '';
      const source: 'captions' | 'description' = transcript?.source ?? 'description';

      let summary: HypeVideoSummary | null = null;
      let lastStage: HypeSummaryStage = 'llm';
      let lastError: unknown = new Error('요약 생성에 실패했어요');
      for (let attempt = 1; attempt <= 2 && !summary; attempt += 1) {
        let text: string;
        try {
          const llmResult = await gateway.postJson('/v1/chat/completions', {
            messages: [
              { role: 'system', content: HYPE_SUMMARY_SYSTEM_PROMPT },
              {
                role: 'user',
                content: buildHypeSummaryPrompt({
                  title,
                  channelName,
                  description,
                  captionText,
                  source,
                }),
              },
            ],
            ...(model ? { model } : {}),
          });
          const choice = asRecord(asArray(asRecord(llmResult)?.choices)[0]);
          const message = asRecord(choice?.message);
          text = typeof message?.content === 'string' ? message.content : '';
          if (!text.trim()) {
            lastStage = 'llm';
            lastError = new Error('LLM 응답이 비어 있어요');
            continue;
          }
        } catch (err) {
          lastStage = 'llm';
          lastError = err;
          continue;
        }
        try {
          summary = parseHypeSummaryJson(text);
        } catch (err) {
          lastStage = 'parse';
          lastError = err;
        }
      }
      if (!summary) {
        recordFailure(videoId, lastStage, lastError);
        continue;
      }

      try {
        const now = new Date().toISOString();
        await crud('update', 'videos', {
          filters: { video_id: videoId },
          values: {
            description: description || null,
            caption_language: transcript?.captionLanguage ?? null,
            summary_source: source,
            summary_core: summary.core,
            summary_timeline: summary.timeline,
            summary_hype_factors: summary.hypeFactors,
            summary_keywords: summary.keywords,
            summarized_at: now,
            updated_at: now,
          },
        });
        result.created += 1;
      } catch (err) {
        recordFailure(videoId, 'db', err);
      }
    }
  };

  const workerCount = Math.min(MAX_CONCURRENCY, targets.length);
  await Promise.all(Array.from({ length: workerCount }, () => summarizeNext()));
  return result;
}

function createHypeCrud(
  supabase: SupabaseClient,
  url: string,
  key: string,
  signal?: AbortSignal
): HypeCrud {
  return (operation, table, extra = {}) =>
    supabase.crud({
      url,
      key,
      table,
      operation,
      rows: extra.rows,
      values: extra.values,
      filters: extra.filters ?? {},
      select: extra.select,
      order: extra.order,
      limit: extra.limit,
      onConflict: extra.onConflict,
      single: extra.single,
      signal,
    });
}

const HYPE_FAILURE_REASONS_SCHEMA = {
  type: 'array',
  description: '요약 실패 사유(최대 5건, 토큰/키 마스킹)',
  items: {
    type: 'object',
    properties: {
      videoId: { type: 'string' },
      stage: { type: 'string', enum: ['transcript', 'llm', 'parse', 'db'] },
      message: { type: 'string' },
    },
  },
};

export interface YoutubeJobsDeps {
  gateway?: GatewayClient;
  supabase?: SupabaseClient;
  env?: ApiGatewayEnv;
  /** 마지막으로 성공한 유튜브 전송 방식 표시(운영 폴백 추적용) */
  transportLabel?: () => string | undefined;
}

export function createYoutubeJobs(
  fetchImpl: typeof fetch = fetch,
  deps: YoutubeJobsDeps = {}
): JobDefinition[] {
  const hypeLeaderboard: JobDefinition = {
    id: 'youtube.hypeLeaderboard',
    name: 'YouTube Hype 리더보드',
    description:
      '유튜브 하이프 리더보드(전체 Top 100 + 주제별)를 fetch로 수집해 순위/영상ID/제목/채널/조회수·게시 텍스트로 반환합니다. "모두 보기" 플레이리스트를 우선 사용하고 실패하면 선반 초기 표시분으로 폴백합니다.',
    version: 1,
    inputSchema: {
      type: 'object',
      properties: {
        country: { type: 'string', description: '국가 코드 (예: KR, 기본값 KR)' },
        locale: { type: 'string', description: '언어 코드 (기본값 ko)' },
        scope: {
          type: 'string',
          enum: ['overall', 'topics', 'all'],
          description: 'overall=전체만, topics=주제별만, all=전부 (기본값 all)',
        },
        includePlaylists: {
          type: 'boolean',
          description: 'playlists 전체 순위 사용 (기본값 true, 실패하면 선반으로 폴백)',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        sourceUrl: { type: 'string' },
        country: { type: 'string' },
        locale: { type: 'string' },
        capturedAt: { type: 'string', description: 'ISO 수집 시각' },
        entryCount: { type: 'integer', description: '보드 합계 엔트리 수' },
        boards: { type: 'array', description: '보드 목록 (board/topic/entries)' },
      },
    },
    async run(input, ctx) {
      const country = (optString(input, 'country') ?? 'KR').toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) throw JobError.invalid('country must be a 2-letter code');
      const locale = optString(input, 'locale') ?? 'ko';
      const scope = optEnum(input, 'scope', ['overall', 'topics', 'all'] as const) ?? 'all';
      const includePlaylists = optBoolean(input, 'includePlaylists') ?? true;
      return collectHypeLeaderboard(
        fetchImpl,
        { country, locale, scope, includePlaylists },
        ctx.signal
      );
    },
  };

  const videoTranscript: JobDefinition = {
    id: 'youtube.videoTranscript',
    name: 'YouTube 영상 설명/자막',
    description:
      '영상 페이지에서 제목/채널/설명란/길이와 자막 텍스트(조회 가능하면)를 가져옵니다. 자막은 IP 서명 문제로 비는 경우가 있어 그때는 description만 반환하고 source가 description이 됩니다.',
    version: 1,
    inputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string', description: '11자리 영상 ID' },
        locale: { type: 'string', description: '선호 언어 코드 (기본값 ko)' },
        maxCaptionChars: {
          type: 'integer',
          description: '자막 최대 글자 수 (기본 12000, 최대 30000)',
        },
      },
      required: ['videoId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        videoId: { type: 'string' },
        title: { type: 'string' },
        channelName: { type: 'string' },
        channelId: { type: 'string' },
        description: { type: 'string' },
        durationSeconds: { type: 'integer' },
        captionLanguage: { type: 'string' },
        captionText: { type: 'string' },
        source: { type: 'string', enum: ['captions', 'description'] },
      },
    },
    async run(input, ctx) {
      const videoId = reqString(input, 'videoId');
      if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
        throw JobError.invalid('videoId must be an 11-character YouTube id');
      }
      const locale = optString(input, 'locale') ?? 'ko';
      const maxCaptionChars = Math.min(
        30000,
        Math.max(500, optInteger(input, 'maxCaptionChars') ?? 12000)
      );
      return fetchVideoTranscript(fetchImpl, { videoId, locale, maxCaptionChars }, ctx.signal);
    },
  };

  const hypeCollectDaily: JobDefinition = {
    id: 'youtube.hypeCollectDaily',
    name: 'YouTube 하이프 일일 수집+요약 저장',
    description:
      '하이프 리더보드를 수집해 전용 Supabase(HYPE_SUPABASE_* 우선, 없으면 SUPABASE_*)에 스냅샷/엔트리를 저장하고, 요약 없는 영상에 자막·설명란 기반 AI 요약을 생성해 저장합니다. 스케줄러나 외부 cron이 이 잡을 호출하면 됩니다.',
    version: 1,
    inputSchema: {
      type: 'object',
      properties: {
        country: { type: 'string', description: '국가 코드 (기본값 KR)' },
        locale: { type: 'string', description: '언어 코드 (기본값 ko)' },
        url: { type: 'string', description: 'Supabase URL 오버라이드 (기본값은 서버 env)' },
        key: {
          type: 'string',
          description: 'Supabase service_role 키 오버라이드 (기본값은 서버 env)',
        },
        summaryLimit: {
          type: 'integer',
          description: '이번 실행에서 생성할 요약 최대 개수 (기본값은 서버 env, 0이면 요약 생략)',
        },
        model: {
          type: 'string',
          description: '요약 생성 LLM 모델 (기본값은 서버 env/게이트웨이 기본)',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        snapshotDate: { type: 'string' },
        capturedAt: { type: 'string' },
        country: { type: 'string' },
        boardCount: { type: 'integer' },
        entryCount: { type: 'integer' },
        videoCount: { type: 'integer' },
        summariesCreated: { type: 'integer' },
        summariesFailed: { type: 'integer' },
        summariesSkipped: { type: 'integer' },
        summariesFailedReasons: HYPE_FAILURE_REASONS_SCHEMA,
        transport: { type: 'string', description: '사용한 유튜브 전송 방식 (direct/curl/relay)' },
      },
    },
    async run(input, ctx) {
      const supabase = deps.supabase;
      if (!supabase) throw JobError.configMissing('Supabase client is not configured');
      const env = deps.env;
      const config = env ? hypeSupabaseConfig(env) : { url: '', key: '' };
      const url = optString(input, 'url') ?? (config.url || undefined);
      const key =
        optString(input, 'key') ?? optString(input, 'serviceKey') ?? (config.key || undefined);
      if (!url || !key) {
        throw JobError.configMissing(
          'Hype Supabase is not configured (set HYPE_SUPABASE_URL/HYPE_SUPABASE_SERVICE_ROLE_KEY or SUPABASE_*)'
        );
      }
      const country = (optString(input, 'country') ?? 'KR').toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) throw JobError.invalid('country must be a 2-letter code');
      const locale = optString(input, 'locale') ?? 'ko';
      const summaryLimit = Math.min(
        200,
        Math.max(0, optInteger(input, 'summaryLimit') ?? env?.hypeSummaryLimit ?? 20)
      );
      const model = optString(input, 'model') ?? env?.hypeLlmModel;

      const crud = createHypeCrud(supabase, url, key, ctx.signal);

      const leaderboard = await collectHypeLeaderboard(
        fetchImpl,
        { country, locale, scope: 'all', includePlaylists: true },
        ctx.signal
      );
      const allEntries = leaderboard.boards.flatMap((board) =>
        board.entries.map((entry) => ({ board: board.board, topic: board.topic, entry }))
      );

      const videosById = new Map<string, Record<string, unknown>>();
      for (const { entry } of allEntries) {
        const existing = videosById.get(entry.videoId) ?? {};
        videosById.set(entry.videoId, {
          video_id: entry.videoId,
          title: entry.title || (existing.title as string) || '',
          channel_id: entry.channelId ?? existing.channel_id ?? null,
          channel_name: entry.channelName ?? existing.channel_name ?? null,
          duration_text: entry.durationText ?? existing.duration_text ?? null,
          view_count_text: entry.viewCountText ?? existing.view_count_text ?? null,
          published_time_text: entry.publishedTimeText ?? existing.published_time_text ?? null,
          last_seen_at: new Date().toISOString(),
        });
      }
      const videoRows = [...videosById.values()];
      await crud('upsert', 'videos', { rows: videoRows, onConflict: 'video_id' });

      const snapshotDate = kstDateString();
      const snapshotResult = await crud('upsert', 'snapshots', {
        rows: [
          {
            snapshot_date: snapshotDate,
            captured_at: leaderboard.capturedAt,
            country,
            source_url: leaderboard.sourceUrl,
            entry_count: allEntries.length,
          },
        ],
        onConflict: 'snapshot_date,country',
        select: 'id',
        single: true,
      });
      const snapshotData = asRecord(snapshotResult.data);
      const snapshotId = typeof snapshotData?.id === 'string' ? snapshotData.id : undefined;
      if (!snapshotId) throw JobError.upstream('Failed to create hype snapshot row');

      await crud('delete', 'snapshot_entries', { filters: { snapshot_id: snapshotId } });
      await crud('insert', 'snapshot_entries', {
        rows: allEntries.map(({ board, topic, entry }) => ({
          snapshot_id: snapshotId,
          board,
          topic_key: topic ?? '',
          topic,
          rank: entry.rank,
          badge_label: entry.badgeLabel,
          video_id: entry.videoId,
        })),
      });

      let summariesCreated = 0;
      let summariesFailed = 0;
      let summariesSkipped = 0;
      let summariesFailedReasons: HypeSummaryFailureReason[] = [];
      if (summaryLimit > 0) {
        if (!deps.gateway) {
          summariesSkipped = Math.min(summaryLimit, videoRows.length);
        } else {
          const existingResult = await crud('select', 'videos', {
            select: 'video_id,summary_core,description',
            limit: 1000,
          });
          const summarizedIds = new Set<string>();
          const existingDescription = new Map<string, string>();
          for (const row of asArray(existingResult.data)) {
            const rec = asRecord(row);
            if (typeof rec?.video_id !== 'string') continue;
            if (rec.summary_core) summarizedIds.add(rec.video_id);
            if (typeof rec.description === 'string' && rec.description) {
              existingDescription.set(rec.video_id, rec.description);
            }
          }
          const targets = videoRows
            .filter((row) => !summarizedIds.has(String(row.video_id)))
            .slice(0, summaryLimit)
            .map((row) => ({
              videoId: String(row.video_id),
              title: String(row.title ?? ''),
              channelName: (row.channel_name as string | null) ?? null,
              description: existingDescription.get(String(row.video_id)) ?? null,
            }));
          summariesSkipped = videoRows.length - summarizedIds.size - targets.length;

          const batch = await summarizeHypeVideos({
            fetchImpl,
            gateway: deps.gateway,
            crud,
            targets,
            locale,
            model,
            signal: ctx.signal,
          });
          summariesCreated = batch.created;
          summariesFailed = batch.failed;
          summariesFailedReasons = batch.reasons;
        }
      }

      return {
        snapshotDate,
        capturedAt: leaderboard.capturedAt,
        country,
        boardCount: leaderboard.boards.length,
        entryCount: allEntries.length,
        videoCount: videoRows.length,
        summariesCreated,
        summariesFailed,
        summariesSkipped: Math.max(0, summariesSkipped),
        summariesFailedReasons,
        ...(deps.transportLabel ? { transport: deps.transportLabel() } : {}),
      };
    },
  };

  const hypeSummarize: JobDefinition = {
    id: 'youtube.hypeSummarize',
    name: 'YouTube 하이프 요약 백필',
    description:
      '리더보드 재수집·스냅샷 쓰기 없이 videos 테이블의 요약 없는(summary_core is null) 영상만 골라 AI 요약을 생성·업데이트합니다. videoIds를 주면 해당 영상만 대상으로 합니다.',
    version: 1,
    inputSchema: {
      type: 'object',
      properties: {
        limit: {
          type: 'integer',
          description: '이번 실행에서 요약할 최대 개수 (기본 20, 최대 200)',
        },
        model: { type: 'string', description: '요약 생성 LLM 모델 (기본값은 서버 env)' },
        videoIds: {
          type: 'array',
          items: { type: 'string' },
          description: '특정 영상 ID만 대상으로 지정 (선택)',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        candidates: { type: 'integer', description: '요약 미보유 후보 수 (limit 적용 전)' },
        summariesCreated: { type: 'integer' },
        summariesFailed: { type: 'integer' },
        summariesFailedReasons: HYPE_FAILURE_REASONS_SCHEMA,
      },
    },
    async run(input, ctx) {
      const supabase = deps.supabase;
      if (!supabase) throw JobError.configMissing('Supabase client is not configured');
      const gateway = deps.gateway;
      if (!gateway) throw JobError.configMissing('LLM gateway is not configured');
      const env = deps.env;
      const config = env ? hypeSupabaseConfig(env) : { url: '', key: '' };
      const url = config.url || undefined;
      const key = config.key || undefined;
      if (!url || !key) {
        throw JobError.configMissing(
          'Hype Supabase is not configured (set HYPE_SUPABASE_URL/HYPE_SUPABASE_SERVICE_ROLE_KEY or SUPABASE_*)'
        );
      }
      const limit = Math.min(200, Math.max(1, optInteger(input, 'limit') ?? 20));
      const model = optString(input, 'model') ?? env?.hypeLlmModel;
      const locale = 'ko';
      const videoIds = optStringArray(input, 'videoIds');
      const videoIdFilter = videoIds ? new Set(videoIds) : undefined;

      const crud = createHypeCrud(supabase, url, key, ctx.signal);
      // SupabaseClient.crud는 eq/is.null 필터만 지원하므로 summary_core is null 조건은 조회 후 클라이언트에서 거른다.
      const existingResult = await crud('select', 'videos', {
        select: 'video_id,title,channel_name,description,summary_core',
        limit: 1000,
      });
      const candidates: HypeSummaryTarget[] = [];
      for (const row of asArray(existingResult.data)) {
        const rec = asRecord(row);
        if (!rec || typeof rec.video_id !== 'string') continue;
        if (rec.summary_core) continue;
        if (videoIdFilter && !videoIdFilter.has(rec.video_id)) continue;
        candidates.push({
          videoId: rec.video_id,
          title: typeof rec.title === 'string' ? rec.title : '',
          channelName: typeof rec.channel_name === 'string' ? rec.channel_name : null,
          description: typeof rec.description === 'string' ? rec.description : null,
        });
      }

      const batch = await summarizeHypeVideos({
        fetchImpl,
        gateway,
        crud,
        targets: candidates.slice(0, limit),
        locale,
        model,
        signal: ctx.signal,
      });

      return {
        candidates: candidates.length,
        summariesCreated: batch.created,
        summariesFailed: batch.failed,
        summariesFailedReasons: batch.reasons,
      };
    },
  };

  return [hypeLeaderboard, videoTranscript, hypeCollectDaily, hypeSummarize];
}
