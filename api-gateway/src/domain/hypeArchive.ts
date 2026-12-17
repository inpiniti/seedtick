import { type ApiGatewayEnv, hypeSupabaseConfig } from '../config/env.ts';
import { SupabaseClient } from './clients/SupabaseClient.ts';
import { JobError } from './errors.ts';

// 하이프 아카이브 공개 조회 로직.
// 프론트엔드는 Supabase에 직접 붙지 않고 이 서버의 GET /hype/* 를 읽는다.
// service_role 키는 서버 env(HYPE_SUPABASE_*)에만 두면 된다.

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export interface HypeEntryView {
  rank: number;
  videoId: string;
  title: string;
  channelName: string | null;
  channelId: string | null;
  viewCountText: string | null;
  publishedTimeText: string | null;
  durationText: string | null;
  badgeLabel: string | null;
  description: string | null;
  summary: {
    source: 'captions' | 'description';
    core: string;
    timeline: string[];
    hypeFactors: string[];
    keywords: string[];
    summarizedAt: string | null;
  } | null;
}

export interface HypeBoardView {
  board: 'overall' | 'topic';
  topic: string | null;
  title: string;
  entries: HypeEntryView[];
}

export interface HypeSnapshotView {
  date: string;
  capturedAt: string;
  country: string;
  boards: HypeBoardView[];
  previousRanks: Record<string, number>;
}

const ENTRY_SELECT =
  'board,topic,rank,badge_label,videos(video_id,title,channel_id,channel_name,duration_text,view_count_text,published_time_text,description,summary_source,summary_core,summary_timeline,summary_hype_factors,summary_keywords,summarized_at)';

export class HypeArchiveService {
  private readonly supabase: SupabaseClient;
  private readonly env: ApiGatewayEnv;

  constructor(env: ApiGatewayEnv, fetchImpl?: typeof fetch) {
    this.env = env;
    this.supabase = new SupabaseClient({ fetchImpl });
  }

  get configured(): boolean {
    const { url, key } = hypeSupabaseConfig(this.env);
    return Boolean(url && key);
  }

  private requireConfig(): { url: string; key: string } {
    const config = hypeSupabaseConfig(this.env);
    if (!config.url || !config.key) {
      throw JobError.configMissing(
        'Hype Supabase is not configured (set HYPE_SUPABASE_URL/HYPE_SUPABASE_SERVICE_ROLE_KEY or SUPABASE_*)'
      );
    }
    return config;
  }

  private async crud(
    table: string,
    params: {
      filters?: Record<string, string | number | boolean | null>;
      select?: string;
      order?: string;
      limit?: number;
    }
  ): Promise<unknown> {
    const { url, key } = this.requireConfig();
    const result = await this.supabase.crud({
      url,
      key,
      table,
      operation: 'select',
      filters: params.filters ?? {},
      select: params.select,
      order: params.order,
      limit: params.limit,
    });
    return result.data;
  }

  async listDates(): Promise<string[]> {
    const rows = asArray(
      await this.crud('snapshots', {
        select: 'snapshot_date',
        order: 'snapshot_date.desc',
        limit: 366,
      })
    );
    return rows
      .map((row) => strOrNull(asRecord(row)?.snapshot_date))
      .filter((date): date is string => date !== null);
  }

  private async fetchSnapshotRow(date: string): Promise<JsonRecord | undefined> {
    const rows = asArray(
      await this.crud('snapshots', {
        filters: { snapshot_date: date },
        select: 'id,snapshot_date,captured_at,country',
        limit: 1,
      })
    );
    return asRecord(rows[0]);
  }

  private async fetchEntries(snapshotId: string): Promise<JsonRecord[]> {
    const rows = asArray(
      await this.crud('snapshot_entries', {
        filters: { snapshot_id: snapshotId },
        select: ENTRY_SELECT,
        order: 'board.asc,topic.asc,rank.asc',
        limit: 1000,
      })
    );
    return rows.map((row) => asRecord(row) ?? {});
  }

  async getSnapshot(date: string): Promise<HypeSnapshotView | null> {
    const snapshot = await this.fetchSnapshotRow(date);
    if (!snapshot || typeof snapshot.id !== 'string') return null;

    const entryRows = await this.fetchEntries(snapshot.id);
    const boards = toBoards(entryRows);
    const previousRanks = await this.fetchPreviousRanks(date);

    return {
      date: strOrNull(snapshot.snapshot_date) ?? date,
      capturedAt: strOrNull(snapshot.captured_at) ?? '',
      country: strOrNull(snapshot.country) ?? 'KR',
      boards,
      previousRanks,
    };
  }

  private async fetchPreviousRanks(date: string): Promise<Record<string, number>> {
    const ranks: Record<string, number> = {};
    // lt 필터는 SupabaseClient(eq 고정)를 쓸 수 없어 order+limit으로 최신 1건을 찾되,
    // 날짜가 date보다 작은 행만 남긴다. (select 전체 중 최신순 첫 행이 date와 같으면 그 다음 행이 전일분)
    const rows = asArray(
      await this.crud('snapshots', {
        select: 'id,snapshot_date',
        order: 'snapshot_date.desc',
        limit: 366,
      })
    )
      .map((row) => asRecord(row))
      .filter((row): row is JsonRecord => Boolean(row?.id && row?.snapshot_date));
    const previous = rows.find(
      (row) => typeof row.snapshot_date === 'string' && (row.snapshot_date as string) < date
    );
    if (!previous || typeof previous.id !== 'string') return ranks;

    for (const row of await this.fetchEntries(previous.id)) {
      const video = asRecord(row.videos);
      const videoId = strOrNull(video?.video_id);
      const rank = row.rank;
      if (!videoId || typeof rank !== 'number') continue;
      const board = strOrNull(row.board) ?? '';
      const topic = board === 'overall' ? '' : (strOrNull(row.topic) ?? '');
      ranks[`${board}|${topic}|${videoId}`] = rank;
    }
    return ranks;
  }
}

function toBoards(rows: JsonRecord[]): HypeBoardView[] {
  const boards = new Map<string, HypeBoardView>();
  const sorted = [...rows].sort((a, b) => {
    const boardA = strOrNull(a.board) ?? '';
    const boardB = strOrNull(b.board) ?? '';
    if (boardA !== boardB) return boardA.localeCompare(boardB);
    return (typeof a.rank === 'number' ? a.rank : 0) - (typeof b.rank === 'number' ? b.rank : 0);
  });

  for (const row of sorted) {
    const video = asRecord(row.videos);
    if (!video) continue;
    const isOverall = row.board === 'overall';
    const topic = isOverall ? null : (strOrNull(row.topic) ?? '');
    const key = `${isOverall ? 'overall' : 'topic'}|${topic ?? ''}`;
    let board = boards.get(key);
    if (!board) {
      board = {
        board: isOverall ? 'overall' : 'topic',
        topic,
        title: isOverall ? 'Top 100' : (topic ?? ''),
        entries: [],
      };
      boards.set(key, board);
    }

    const summaryCore = strOrNull(video.summary_core);
    board.entries.push({
      rank: typeof row.rank === 'number' ? row.rank : 0,
      videoId: strOrNull(video.video_id) ?? '',
      title: strOrNull(video.title) ?? '',
      channelName: strOrNull(video.channel_name),
      channelId: strOrNull(video.channel_id),
      viewCountText: strOrNull(video.view_count_text),
      publishedTimeText: strOrNull(video.published_time_text),
      durationText: strOrNull(video.duration_text),
      badgeLabel: strOrNull(row.badge_label),
      description: strOrNull(video.description),
      summary: summaryCore
        ? {
            source: video.summary_source === 'captions' ? 'captions' : 'description',
            core: summaryCore,
            timeline: asArray(video.summary_timeline).filter(
              (item): item is string => typeof item === 'string'
            ),
            hypeFactors: asArray(video.summary_hype_factors).filter(
              (item): item is string => typeof item === 'string'
            ),
            keywords: asArray(video.summary_keywords).filter(
              (item): item is string => typeof item === 'string'
            ),
            summarizedAt: strOrNull(video.summarized_at),
          }
        : null,
    });
  }

  return [...boards.values()].sort((a, b) => {
    if (a.board !== b.board) return a.board === 'overall' ? -1 : 1;
    return (a.topic ?? '').localeCompare(b.topic ?? '', 'ko');
  });
}
