import type { DroppedItem, IngestJob, SourceInfo } from '@shared/types';
import { getDb, newId, nowIso, parseJson } from './index.ts';

export interface SourceDefinition {
  id: string;
  name: string;
  tier: 'A' | 'B' | 'C' | 'USER';
  repoUrl: string;
  defaultBranch: string;
  sparsePaths: string[];
  domain: string | null;
  enabled: boolean;
}

export function ensureSources(sources: SourceDefinition[]): void {
  const db = getDb();
  const insert = db.query(
    `INSERT INTO sources(id, name, tier, repo_url, default_branch, sparse_paths_json, domain, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name, tier = excluded.tier, repo_url = excluded.repo_url,
       default_branch = excluded.default_branch, sparse_paths_json = excluded.sparse_paths_json,
       domain = excluded.domain`
  );
  for (const source of sources) {
    insert.run(
      source.id,
      source.name,
      source.tier,
      source.repoUrl,
      source.defaultBranch,
      JSON.stringify(source.sparsePaths),
      source.domain,
      source.enabled ? 1 : 0,
      nowIso()
    );
  }
}

export function listSources(): SourceInfo[] {
  const rows = getDb().query('SELECT * FROM sources ORDER BY tier ASC, id ASC').all() as Record<
    string,
    unknown
  >[];
  return rows.map((row) => ({
    id: String(row.id),
    name: String(row.name),
    tier: String(row.tier) as SourceInfo['tier'],
    repoUrl: String(row.repo_url),
    defaultBranch: String(row.default_branch),
    domain: row.domain == null ? null : String(row.domain),
    enabled: Boolean(row.enabled),
    status: String(row.status) as SourceInfo['status'],
    lastCommitSha: row.last_commit_sha == null ? null : String(row.last_commit_sha),
    lastSyncedAt: row.last_synced_at == null ? null : String(row.last_synced_at),
    stats: parseJson<SourceInfo['stats']>(String(row.stats_json ?? 'null'), null),
    error: row.error == null ? null : String(row.error),
  }));
}

export function getSource(id: string): SourceInfo | null {
  return listSources().find((source) => source.id === id) ?? null;
}

export function updateSource(
  id: string,
  patch: {
    status?: string;
    lastCommitSha?: string | null;
    lastSyncedAt?: string | null;
    stats?: unknown;
    error?: string | null;
  }
): void {
  const db = getDb();
  const current = db.query('SELECT * FROM sources WHERE id = ?').get(id) as Record<
    string,
    unknown
  > | null;
  if (!current) return;
  db.query(
    'UPDATE sources SET status = ?, last_commit_sha = ?, last_synced_at = ?, stats_json = ?, error = ? WHERE id = ?'
  ).run(
    patch.status ?? String(current.status),
    patch.lastCommitSha === undefined
      ? (current.last_commit_sha as string | null)
      : patch.lastCommitSha,
    patch.lastSyncedAt === undefined
      ? (current.last_synced_at as string | null)
      : patch.lastSyncedAt,
    patch.stats === undefined ? (current.stats_json as string | null) : JSON.stringify(patch.stats),
    patch.error === undefined ? (current.error as string | null) : patch.error,
    id
  );
}

export function createIngestJob(sourceId: string): IngestJob {
  const id = newId('job');
  getDb()
    .query(
      `INSERT INTO ingest_jobs(id, source_id, status, phase, message, started_at)
     VALUES (?, ?, 'queued', 'queued', '대기 중', ?)`
    )
    .run(id, sourceId, nowIso());
  const job = getIngestJob(id);
  if (!job) throw new Error('수집 작업을 만들지 못했어요.');
  return job;
}

export function updateIngestJob(
  id: string,
  patch: Partial<Omit<IngestJob, 'id' | 'sourceId' | 'startedAt'>>
): void {
  const db = getDb();
  const current = db.query('SELECT * FROM ingest_jobs WHERE id = ?').get(id) as Record<
    string,
    unknown
  > | null;
  if (!current) return;
  db.query(
    `UPDATE ingest_jobs SET status = ?, phase = ?, processed = ?, total = ?, atoms_created = ?,
      atoms_merged = ?, dropped = ?, message = ?, finished_at = ? WHERE id = ?`
  ).run(
    patch.status ?? String(current.status),
    patch.phase ?? String(current.phase),
    patch.processed ?? Number(current.processed),
    patch.total ?? Number(current.total),
    patch.atomsCreated ?? Number(current.atoms_created),
    patch.atomsMerged ?? Number(current.atoms_merged),
    patch.dropped ?? Number(current.dropped),
    patch.message ?? String(current.message),
    patch.finishedAt === undefined ? (current.finished_at as string | null) : patch.finishedAt,
    id
  );
}

export function getIngestJob(id: string): IngestJob | null {
  const row = getDb().query('SELECT * FROM ingest_jobs WHERE id = ?').get(id) as Record<
    string,
    unknown
  > | null;
  if (!row) return null;
  return {
    id: String(row.id),
    sourceId: String(row.source_id),
    status: String(row.status) as IngestJob['status'],
    phase: String(row.phase),
    processed: Number(row.processed),
    total: Number(row.total),
    atomsCreated: Number(row.atoms_created),
    atomsMerged: Number(row.atoms_merged),
    dropped: Number(row.dropped),
    message: String(row.message),
    startedAt: String(row.started_at),
    finishedAt: row.finished_at == null ? null : String(row.finished_at),
  };
}

export function latestJobForSource(sourceId: string): IngestJob | null {
  const row = getDb()
    .query('SELECT id FROM ingest_jobs WHERE source_id = ? ORDER BY started_at DESC LIMIT 1')
    .get(sourceId) as { id: string } | null;
  return row ? getIngestJob(row.id) : null;
}

export function listIngestJobs(limit = 30): IngestJob[] {
  const rows = getDb()
    .query('SELECT id FROM ingest_jobs ORDER BY started_at DESC LIMIT ?')
    .all(limit) as { id: string }[];
  return rows.map((row) => getIngestJob(row.id)).filter((job): job is IngestJob => job !== null);
}

export function addDroppedItems(
  items: {
    sourceId: string;
    urlOrPath: string;
    title?: string | null;
    stage: number;
    reason: string;
  }[]
): void {
  if (items.length === 0) return;
  const db = getDb();
  const stmt = db.query(
    'INSERT INTO dropped_items(id, source_id, url_or_path, title, stage, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const timestamp = nowIso();
  for (const item of items) {
    stmt.run(
      newId('drop'),
      item.sourceId,
      item.urlOrPath,
      item.title ?? null,
      item.stage,
      item.reason,
      timestamp
    );
  }
}

export function listDroppedItems(sourceId?: string, limit = 100): DroppedItem[] {
  const rows = sourceId
    ? (getDb()
        .query('SELECT * FROM dropped_items WHERE source_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(sourceId, limit) as Record<string, unknown>[])
    : (getDb()
        .query('SELECT * FROM dropped_items ORDER BY created_at DESC LIMIT ?')
        .all(limit) as Record<string, unknown>[]);
  return rows.map((row) => ({
    id: String(row.id),
    sourceId: String(row.source_id),
    urlOrPath: String(row.url_or_path),
    title: row.title == null ? null : String(row.title),
    stage: Number(row.stage),
    reason: String(row.reason),
    createdAt: String(row.created_at),
  }));
}

export function countDropped(sourceId?: string): number {
  const row = sourceId
    ? (getDb()
        .query('SELECT COUNT(*) AS count FROM dropped_items WHERE source_id = ?')
        .get(sourceId) as { count: number })
    : (getDb().query('SELECT COUNT(*) AS count FROM dropped_items').get() as { count: number });
  return Number(row.count);
}

export function clearSourceData(sourceId: string): void {
  const db = getDb();
  db.query('DELETE FROM source_outlines WHERE source_id = ?').run(sourceId);
  db.query('DELETE FROM raw_documents WHERE source_id = ?').run(sourceId);
  db.query('DELETE FROM dropped_items WHERE source_id = ?').run(sourceId);
}
