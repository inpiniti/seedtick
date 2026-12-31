// sources.ts - PM 기술 소식 레이더 외부 출처 수집기 (모두 실패 허용, 타임아웃 10초 내외)

export type RadarSourceId = 'github-trending' | 'bestofjs' | 'geeknews' | 'hackernews';

export interface RadarCandidate {
  source: RadarSourceId;
  sourceLabel: string;
  title: string;
  url: string;
  summary: string;
  tags: string[];
  /** 출처별 인기 지표(오늘 stars, 일간 트렌드, HN 점수 등) */
  hotness?: number;
  /** 본문에 표시할 인기 지표 문구 */
  hotnessLabel?: string;
}

export interface RadarSourceFailure {
  source: string;
  reason: string;
}

/** 공식 API·피드가 없어 수집 대상에서 제외한 출처와 사유 */
export interface RadarSkippedSource {
  source: string;
  reason: string;
}

export const DEFAULT_RADAR_TIMEOUT_MS = 10_000;
const USER_AGENT = 'agent-board-radar/1.0 (+https://github.com/seedtick/agent-board)';

export const RADAR_SKIPPED_SOURCES: RadarSkippedSource[] = [
  {
    source: 'star-history',
    reason: '공식 공개 API/피드가 없어 HTML 스크레이핑 없이는 안정적으로 수집할 수 없어요.',
  },
  {
    source: 'youtube',
    reason: '공식 RSS/API 키가 없어 자동 수집 대상에서 제외했어요.',
  },
];

export interface RadarFetchContext {
  fetchImpl: typeof fetch;
  timeoutMs: number;
}

function decodeNumericEntity(raw: string, radix: number): string {
  const code = Number.parseInt(raw, radix);
  if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => decodeNumericEntity(hex, 16))
    .replace(/&#(\d+);/g, (_, dec: string) => decodeNumericEntity(dec, 10));
}

function stripHtml(input: string): string {
  // RSS/Atom CDATA 래퍼를 먼저 벗긴 뒤 태그를 제거해야 내용이 통째로 사라지지 않는다.
  const unwrapped = input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodeHtmlEntities(
    unwrapped
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCount(raw: string | undefined): number {
  if (!raw) return 0;
  const num = Number.parseInt(raw.replace(/,/g, ''), 10);
  return Number.isFinite(num) ? num : 0;
}

function truncateText(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function unescapeJsonString(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(`"${raw.replace(/"/g, '\\"')}"`);
    return typeof parsed === 'string' ? parsed : raw;
  } catch {
    return raw;
  }
}

async function fetchResponse(
  ctx: RadarFetchContext,
  url: string,
  accept: string
): Promise<Response> {
  const res = await ctx.fetchImpl(url, {
    headers: { 'user-agent': USER_AGENT, accept },
    signal: AbortSignal.timeout(ctx.timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res;
}

/** GitHub Trending 일간 페이지(HTML)에서 저장소 항목을 파싱한다. */
export async function fetchGithubTrending(ctx: RadarFetchContext): Promise<RadarCandidate[]> {
  const res = await fetchResponse(ctx, 'https://github.com/trending?since=daily', 'text/html');
  const html = await res.text();
  const blocks = html.split('<article class="Box-row"').slice(1);
  const items: RadarCandidate[] = [];
  const seen = new Set<string>();
  for (const rawBlock of blocks) {
    const endIdx = rawBlock.indexOf('</article>');
    const block = endIdx >= 0 ? rawBlock.slice(0, endIdx) : rawBlock.slice(0, 20_000);
    const repo = block.match(/<h2[^>]*>[\s\S]*?href="\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)"/)?.[1];
    if (!repo) continue;
    const key = repo.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const descriptionHtml = block.match(/<p[^>]*class="[^"]*col-9[^"]*"[^>]*>([\s\S]*?)<\/p>/)?.[1];
    const description = descriptionHtml ? stripHtml(descriptionHtml) : '';
    const starsToday = parseCount(block.match(/([\d,]+)\s*stars?\s*today/i)?.[1]);
    items.push({
      source: 'github-trending',
      sourceLabel: 'GitHub Trending',
      title: repo,
      url: `https://github.com/${repo}`,
      summary: description || 'GitHub Trending 일간 상위 저장소',
      tags: [],
      hotness: starsToday,
      hotnessLabel:
        starsToday > 0 ? `오늘 +${starsToday.toLocaleString('en-US')} stars` : undefined,
    });
  }
  return items;
}

/**
 * Best of JS 프로젝트 목록 페이지(HTML)의 서버 렌더링 데이터에서 프로젝트를 파싱한다.
 * 공식 JSON API가 공개되어 있지 않아 페이지에 포함된 RSC 데이터를 읽는다.
 */
export async function fetchBestOfJs(ctx: RadarFetchContext): Promise<RadarCandidate[]> {
  const res = await fetchResponse(ctx, 'https://bestofjs.org/projects?sort=daily', 'text/html');
  const html = await res.text();
  const decoded = html.replace(/\\"/g, '"');
  const pattern =
    /"slug":"([^"]+)","name":"((?:\\.|[^"\\])*)","description":"((?:\\.|[^"\\])*)","added_at":"[^"]*","created_at":"[^"]*","full_name":"([^"]+)","owner_id":\d+,"pushed_at":"[^"]*","contributor_count":\d+,"stars":(\d+),"trends":\{"daily":(-?\d+),"weekly":(-?\d+),"monthly":(-?\d+)\}/g;
  const items: RadarCandidate[] = [];
  const seen = new Set<string>();
  for (const match of decoded.matchAll(pattern)) {
    const slug = match[1] ?? '';
    const name = unescapeJsonString(match[2] ?? '');
    const description = unescapeJsonString(match[3] ?? '');
    const fullName = (match[4] ?? '').trim();
    if (!slug || !fullName) continue;
    const key = fullName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const dailyTrend = Number.parseInt(match[6] ?? '0', 10);
    const hotness = Number.isFinite(dailyTrend) ? Math.max(0, dailyTrend) : 0;
    items.push({
      source: 'bestofjs',
      sourceLabel: 'Best of JS',
      title: name || fullName,
      url: `https://github.com/${fullName}`,
      summary: description || 'Best of JS 일간 트렌드 상위 프로젝트',
      tags: [],
      hotness,
      hotnessLabel:
        hotness > 0 ? `Best of JS 일간 트렌드 +${hotness.toLocaleString('en-US')}` : undefined,
    });
  }
  return items;
}

/** GeekNews(Hada) Atom RSS 피드에서 최신 글을 파싱한다. */
export async function fetchGeekNews(ctx: RadarFetchContext): Promise<RadarCandidate[]> {
  const res = await fetchResponse(
    ctx,
    'https://news.hada.io/rss/news',
    'application/atom+xml, application/xml, text/xml'
  );
  const xml = await res.text();
  const items: RadarCandidate[] = [];
  const entryPattern = /<entry>([\s\S]*?)<\/entry>/g;
  for (const match of xml.matchAll(entryPattern)) {
    const entry = match[1] ?? '';
    const rawTitle =
      entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ??
      entry.match(/<title[^>]*>(<!\[CDATA\[[\s\S]*?\]\]>[\s\S]*?)<\/title>/)?.[1] ??
      '';
    const title = stripHtml(rawTitle);
    const linkHref =
      entry.match(/<link[^>]*href=['"]([^'"]+)['"]/)?.[1] ??
      entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ??
      '';
    const url = decodeHtmlEntities(linkHref).trim();
    if (!title || !url) continue;
    const contentHtml =
      entry.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1] ??
      entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ??
      '';
    const summary = truncateText(stripHtml(contentHtml), 280);
    items.push({
      source: 'geeknews',
      sourceLabel: 'GeekNews',
      title,
      url,
      summary: summary || 'GeekNews 최신 개발 소식',
      tags: [],
    });
  }
  return items;
}

/** Hacker News 상위 스토리 목록을 가져와 상위 일부 스토리의 제목·점수를 수집한다. */
export async function fetchHackerNews(
  ctx: RadarFetchContext,
  limit = 12
): Promise<RadarCandidate[]> {
  const listRes = await fetchResponse(
    ctx,
    'https://hacker-news.firebaseio.com/v0/topstories.json',
    'application/json'
  );
  const ids: unknown = await listRes.json();
  if (!Array.isArray(ids)) return [];
  const topIds = ids
    .filter((id): id is number => typeof id === 'number' && Number.isFinite(id))
    .slice(0, Math.max(1, limit));

  const settled = await Promise.allSettled(
    topIds.map(async (id) => {
      const res = await fetchResponse(
        ctx,
        `https://hacker-news.firebaseio.com/v0/item/${id}.json`,
        'application/json'
      );
      return (await res.json()) as {
        type?: string;
        title?: string;
        url?: string;
        score?: number;
        descendants?: number;
        by?: string;
      };
    })
  );

  const items: RadarCandidate[] = [];
  const seen = new Set<string>();
  for (const result of settled) {
    if (result.status !== 'fulfilled') continue;
    const story = result.value;
    if (story.type !== 'story' || !story.title) continue;
    const url = story.url || '';
    if (!url) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    const score = typeof story.score === 'number' ? story.score : 0;
    const comments = typeof story.descendants === 'number' ? story.descendants : 0;
    items.push({
      source: 'hackernews',
      sourceLabel: 'Hacker News',
      title: story.title,
      url,
      summary: `Hacker News 상위 스토리${story.by ? ` (by ${story.by})` : ''}`,
      tags: [],
      hotness: score,
      hotnessLabel: `HN ${score}점 · 댓글 ${comments}개`,
    });
  }
  return items;
}

export interface RadarSourceDefinition {
  id: RadarSourceId;
  label: string;
  collect(ctx: RadarFetchContext): Promise<RadarCandidate[]>;
}

export const RADAR_SOURCES: RadarSourceDefinition[] = [
  { id: 'github-trending', label: 'GitHub Trending', collect: fetchGithubTrending },
  { id: 'bestofjs', label: 'Best of JS', collect: fetchBestOfJs },
  { id: 'geeknews', label: 'GeekNews', collect: fetchGeekNews },
  { id: 'hackernews', label: 'Hacker News', collect: (ctx) => fetchHackerNews(ctx) },
];
