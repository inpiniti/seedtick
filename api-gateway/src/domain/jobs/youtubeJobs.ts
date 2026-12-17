import { JobError } from '../errors.ts';
import type { JobDefinition } from '../types.ts';
import { optBoolean, optEnum, optInteger, optString, reqString } from '../validation.ts';

// 유튜브 하이프 리더보드 수집 잡.
// Playwright 없이 일반 fetch로 받아 페이지의 ytInitialData / ytInitialPlayerResponse JSON을 파싱한다.
// (2026-12-17 실측: /feed/hype 선반(Top 100 + 주제별) + ../playlist?list=OLH... 전체 100개를
//  일반 GET으로 얻을 수 있었다. 렌더링 방식이 바뀌면 여기서만 파서를 고치면 된다.)

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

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

async function fetchPageText(
  fetchImpl: typeof fetch,
  url: string,
  signal?: AbortSignal
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers: {
        'user-agent': USER_AGENT,
        'accept-language': 'ko-KR,ko;q=0.9,en;q=0.8',
        accept: 'text/html',
      },
      signal,
    });
  } catch (cause) {
    throw JobError.upstream(`YouTube fetch failed: ${url}`, undefined, String(cause));
  }
  if (!response.ok) {
    throw JobError.upstream(`YouTube fetch failed (${response.status}): ${url}`, response.status);
  }
  return response.text();
}

export function createYoutubeJobs(fetchImpl: typeof fetch = fetch): JobDefinition[] {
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

      const sourceUrl = `https://www.youtube.com/feed/hype?gl=${country}&hl=${locale}`;
      const feedHtml = await fetchPageText(fetchImpl, sourceUrl, ctx.signal);
      const shelves = parseHypeFeedShelves(extractJsonVar(feedHtml, 'ytInitialData'));

      const boards: HypeBoard[] = [];
      for (const shelf of shelves) {
        if (scope === 'overall' && shelf.board !== 'overall') continue;
        if (scope === 'topics' && shelf.board !== 'topic') continue;
        let board = shelf;
        if (includePlaylists && shelf.playlistId) {
          try {
            const playlistUrl = `https://www.youtube.com/playlist?list=${shelf.playlistId}&gl=${country}&hl=${locale}`;
            const playlistHtml = await fetchPageText(fetchImpl, playlistUrl, ctx.signal);
            const entries = parsePlaylistEntries(extractJsonVar(playlistHtml, 'ytInitialData'));
            if (entries.length > 0) board = { ...shelf, source: 'playlist', entries };
          } catch {
            // 플레이리스트 실패 시 선반 초기 표시분으로 폴백한다.
          }
        }
        boards.push(board);
      }

      return {
        sourceUrl,
        country,
        locale,
        capturedAt: new Date().toISOString(),
        entryCount: boards.reduce((sum, board) => sum + board.entries.length, 0),
        boards,
      };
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

      const watchUrl = `https://www.youtube.com/watch?v=${videoId}&gl=KR&hl=${locale}`;
      const html = await fetchPageText(fetchImpl, watchUrl, ctx.signal);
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
            signal: ctx.signal,
          });
          if (response.ok) {
            captionText = parseCaptionJson3(await response.text()).slice(0, maxCaptionChars);
          }
        } catch {
          captionText = '';
        }
      }

      const description =
        typeof details.shortDescription === 'string' ? details.shortDescription : '';
      const durationSeconds =
        typeof details.lengthSeconds === 'string' ? Number(details.lengthSeconds) : undefined;

      return {
        videoId,
        title: typeof details.title === 'string' ? details.title : '',
        channelName: typeof details.author === 'string' ? details.author : null,
        channelId: typeof details.channelId === 'string' ? details.channelId : null,
        description,
        durationSeconds:
          durationSeconds !== undefined && Number.isFinite(durationSeconds)
            ? durationSeconds
            : null,
        captionLanguage:
          typeof preferred?.languageCode === 'string' ? preferred.languageCode : null,
        captionText,
        source: captionText ? 'captions' : 'description',
      };
    },
  };

  return [hypeLeaderboard, videoTranscript];
}
