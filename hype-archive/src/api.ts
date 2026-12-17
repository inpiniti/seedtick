import { DEMO_SNAPSHOT } from './demoData';
import type {
  HypeBoardView,
  HypeEntryView,
  SnapshotView,
  SummarySource,
  VideoSummary,
} from './types';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

interface SnapshotRow {
  id: string;
  snapshot_date: string;
  captured_at: string;
  country: string;
}

interface VideoRow {
  video_id: string;
  title: string;
  channel_id: string | null;
  channel_name: string | null;
  duration_text: string | null;
  view_count_text: string | null;
  published_time_text: string | null;
  description: string | null;
  summary_source: SummarySource | null;
  summary_core: string | null;
  summary_timeline: string[] | null;
  summary_hype_factors: string[] | null;
  summary_keywords: string[] | null;
  summarized_at: string | null;
}

interface EntryRow {
  board: string;
  topic: string | null;
  rank: number;
  badge_label: string | null;
  videos: VideoRow | null;
}

async function supabaseGet<T>(path: string): Promise<T> {
  const base = (SUPABASE_URL as string).replace(/\/$/, '');
  const response = await fetch(`${base}/rest/v1/${path}`, {
    headers: {
      apikey: SUPABASE_ANON_KEY as string,
      authorization: `Bearer ${SUPABASE_ANON_KEY as string}`,
      accept: 'application/json',
    },
  });
  if (!response.ok) {
    throw new Error(`Supabase 조회에 실패했어요 (${response.status})`);
  }
  return (await response.json()) as T;
}

function toEntry(row: EntryRow): HypeEntryView | null {
  const video = row.videos;
  if (!video) return null;
  const summary: VideoSummary | null = video.summary_core
    ? {
        source: video.summary_source ?? 'description',
        core: video.summary_core,
        timeline: video.summary_timeline ?? [],
        hypeFactors: video.summary_hype_factors ?? [],
        keywords: video.summary_keywords ?? [],
        summarizedAt: video.summarized_at,
      }
    : null;
  return {
    rank: row.rank,
    videoId: video.video_id,
    title: video.title,
    channelName: video.channel_name,
    channelId: video.channel_id,
    viewCountText: video.view_count_text,
    publishedTimeText: video.published_time_text,
    durationText: video.duration_text,
    badgeLabel: row.badge_label,
    description: video.description,
    summary,
  };
}

function toBoards(rows: EntryRow[]): HypeBoardView[] {
  const boards = new Map<string, HypeBoardView>();
  const sorted = [...rows].sort((a, b) => a.board.localeCompare(b.board) || a.rank - b.rank);
  for (const row of sorted) {
    const isOverall = row.board === 'overall';
    const topic = isOverall ? null : (row.topic ?? '');
    const key = `${row.board}|${topic}`;
    let board = boards.get(key);
    if (!board) {
      board = {
        board: isOverall ? 'overall' : 'topic',
        topic,
        title: isOverall ? 'Top 100' : (topic as string),
        entries: [],
      };
      boards.set(key, board);
    }
    const entry = toEntry(row);
    if (entry) board.entries.push(entry);
  }
  // 전체 보드를 맨 앞에, 주제는 이름순으로 정리해요.
  return [...boards.values()].sort((a, b) => {
    if (a.board !== b.board) return a.board === 'overall' ? -1 : 1;
    return (a.topic ?? '').localeCompare(b.topic ?? '', 'ko');
  });
}

async function fetchEntries(snapshotId: string): Promise<EntryRow[]> {
  const select =
    'board,topic,rank,badge_label,videos(video_id,title,channel_id,channel_name,duration_text,view_count_text,published_time_text,description,summary_source,summary_core,summary_timeline,summary_hype_factors,summary_keywords,summarized_at)';
  const query = `snapshot_entries?select=${encodeURIComponent(select)}&snapshot_id=eq.${snapshotId}&order=board.asc,topic.asc,rank.asc&limit=1000`;
  return supabaseGet<EntryRow[]>(query);
}

/** 수집된 날짜 목록(최신순)을 가져와요. Supabase 미설정 시 데모 날짜만 반환해요. */
export async function fetchSnapshotDates(): Promise<string[]> {
  if (!isSupabaseConfigured) return [DEMO_SNAPSHOT.date];
  const rows = await supabaseGet<SnapshotRow[]>(
    'snapshots?select=snapshot_date&order=snapshot_date.desc&limit=366'
  );
  return rows.map((row) => row.snapshot_date);
}

export async function fetchSnapshot(date: string): Promise<SnapshotView | null> {
  if (!isSupabaseConfigured) {
    return date === DEMO_SNAPSHOT.date ? DEMO_SNAPSHOT : null;
  }
  const rows = await supabaseGet<SnapshotRow[]>(
    `snapshots?select=id,snapshot_date,captured_at,country&snapshot_date=eq.${date}&limit=1`
  );
  const snapshot = rows[0];
  if (!snapshot) return null;
  const entries = await fetchEntries(snapshot.id);
  return {
    date: snapshot.snapshot_date,
    capturedAt: snapshot.captured_at,
    country: snapshot.country,
    boards: toBoards(entries),
  };
}

/** 전일 대비 순위 변동 계산용: 직전 스냅샷의 보드별 videoId→rank 맵을 가져와요. */
export async function fetchPreviousRanks(
  date: string
): Promise<Map<string, number>> {
  const ranks = new Map<string, number>();
  if (!isSupabaseConfigured) return ranks;
  const rows = await supabaseGet<SnapshotRow[]>(
    `snapshots?select=id,snapshot_date&snapshot_date=lt.${date}&order=snapshot_date.desc&limit=1`
  );
  const previous = rows[0];
  if (!previous) return ranks;
  const entries = await fetchEntries(previous.id);
  for (const row of entries) {
    if (!row.videos) continue;
    const topic = row.board === 'overall' ? '' : (row.topic ?? '');
    ranks.set(`${row.board}|${topic}|${row.videos.video_id}`, row.rank);
  }
  return ranks;
}

export function boardKey(board: HypeBoardView): string {
  return `${board.board}|${board.topic ?? ''}`;
}

export function rankKey(board: HypeBoardView, videoId: string): string {
  return `${board.board}|${board.topic ?? ''}|${videoId}`;
}
