import { createHash } from 'node:crypto';
import { config } from '../../server/src/config.ts';
import type { AtomInput } from '../../server/src/db/atoms.ts';
import { upsertAtom } from '../../server/src/db/atoms.ts';
import { getDb, newId, nowIso, transaction } from '../../server/src/db/index.ts';
import {
  addDroppedItems,
  createIngestJob,
  updateIngestJob,
  updateSource,
} from '../../server/src/db/sources.ts';
import { type ExtractionResult, extractAtomsFromDocument } from './extractor.ts';
import { fetchRawMarkdown, fetchRepoTree, githubRateLimitHint } from './github.ts';
import { type SourceConfig, getSourceConfig, selectDocumentPaths } from './registry.ts';

export interface IngestOptions {
  force?: boolean;
  /** 트리 캐시(6시간)를 무시하고 최신 트리·commit SHA를 다시 받는다. 문서 해시 캐시는 유지된다. */
  refreshTree?: boolean;
  maxDocs?: number;
  maxAtoms?: number;
  onProgress?: (message: string) => void;
}

export interface IngestResult {
  sourceId: string;
  jobId: string;
  documents: number;
  keptDocuments: number;
  droppedDocuments: number;
  atomsCreated: number;
  atomsMerged: number;
  outlinesMapped: number;
  outlinesDropped: number;
  treeTruncated: boolean;
  fromCache: boolean;
  durationMs: number;
}

interface RawDocumentInput {
  sourceId: string;
  path: string;
  title: string;
  markdown: string;
  hash: string;
  status: 'kept' | 'dropped';
  score: number | null;
  reason: string | null;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function upsertRawDocument(input: RawDocumentInput): string {
  const db = getDb();
  const existing = db
    .query('SELECT id FROM raw_documents WHERE source_id = ? AND url_or_path = ?')
    .get(input.sourceId, input.path) as { id: string } | null;
  const timestamp = nowIso();
  if (existing) {
    db.query(
      `UPDATE raw_documents SET content_hash = ?, title = ?, raw_markdown = ?, language = ?,
        gatekeeper_status = ?, gatekeeper_score = ?, gatekeeper_reason = ?, fetched_at = ?
       WHERE id = ?`
    ).run(
      input.hash,
      input.title,
      input.markdown,
      'en',
      input.status,
      input.score,
      input.reason,
      timestamp,
      existing.id
    );
    db.query('DELETE FROM source_outlines WHERE raw_doc_id = ?').run(existing.id);
    return existing.id;
  }
  const id = newId('raw');
  db.query(
    `INSERT INTO raw_documents(id, source_id, url_or_path, depth, content_hash, title, raw_markdown,
      language, gatekeeper_status, gatekeeper_score, gatekeeper_reason, fetched_at)
     VALUES (?, ?, ?, 0, ?, ?, ?, 'en', ?, ?, ?, ?)`
  ).run(
    id,
    input.sourceId,
    input.path,
    input.hash,
    input.title,
    input.markdown,
    input.status,
    input.score,
    input.reason,
    timestamp
  );
  return id;
}

function insertOutlines(
  rawDocId: string,
  sourceId: string,
  extraction: ExtractionResult,
  atomIds: string[]
): { mapped: number; dropped: number } {
  const db = getDb();
  let mapped = 0;
  let dropped = 0;
  for (const outline of extraction.outlines) {
    const ids = outline.atomIndexes
      .map((index) => atomIds[index])
      .filter((value): value is string => Boolean(value));
    const status = ids.length > 0 ? 'mapped' : 'dropped_noise';
    if (status === 'mapped') mapped += 1;
    else dropped += 1;
    db.query(
      `INSERT INTO source_outlines(id, raw_doc_id, source_id, heading_path, level, status, mapped_atom_ids_json, drop_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId('outline'),
      rawDocId,
      sourceId,
      outline.headingPath,
      outline.level,
      status,
      JSON.stringify(ids),
      status === 'mapped'
        ? null
        : (outline.dropReason ?? extraction.documentDropReason ?? '지식 밀도 부족')
    );
  }
  return { mapped, dropped };
}

function documentTitle(path: string, markdown: string): string {
  const heading = markdown.match(/^#\s+(.+)$/m);
  if (heading)
    return heading[1]
      .replace(/[*_`#]/g, '')
      .trim()
      .slice(0, 140);
  return (path.split('/').at(-1) ?? path).replace(/\.(md|mdx)$/i, '');
}

function processDocument(
  source: SourceConfig,
  path: string,
  markdown: string,
  commit: string | null,
  options: { force?: boolean; atomBudget: number }
): {
  created: number;
  merged: number;
  mapped: number;
  dropped: number;
  kept: boolean;
  hash: string;
  title: string;
  atoms: number;
  reason: string | null;
} {
  const hash = sha256(markdown);
  const db = getDb();
  if (!options.force) {
    const existing = db
      .query(
        'SELECT id, content_hash, gatekeeper_status FROM raw_documents WHERE source_id = ? AND url_or_path = ?'
      )
      .get(source.id, path) as {
      id: string;
      content_hash: string;
      gatekeeper_status: string;
    } | null;
    if (existing && existing.content_hash === hash && existing.gatekeeper_status === 'kept') {
      const outlineStats = db
        .query(
          `SELECT SUM(CASE WHEN status = 'mapped' THEN 1 ELSE 0 END) AS mapped,
                  SUM(CASE WHEN status = 'dropped_noise' THEN 1 ELSE 0 END) AS dropped
           FROM source_outlines WHERE raw_doc_id = ?`
        )
        .get(existing.id) as { mapped: number | null; dropped: number | null };
      return {
        created: 0,
        merged: 0,
        mapped: Number(outlineStats.mapped ?? 0),
        dropped: Number(outlineStats.dropped ?? 0),
        kept: true,
        hash,
        title: documentTitle(path, markdown),
        atoms: 0,
        reason: null,
      };
    }
  }

  const title = documentTitle(path, markdown);
  const extraction = extractAtomsFromDocument({
    repo: source.repo,
    path,
    fallbackTitle: title,
    markdown,
    commit,
    source,
  });

  if (options.atomBudget <= 0 && extraction.atoms.length > 0) {
    return {
      created: 0,
      merged: 0,
      mapped: 0,
      dropped: extraction.outlines.length,
      kept: false,
      hash,
      title,
      atoms: 0,
      reason: '전체 원자 카드 상한(KD_INGEST_MAX_ATOMS)에 도달했어요.',
    };
  }

  const limitedAtoms = extraction.atoms.slice(0, Math.max(0, options.atomBudget));
  const droppedByBudget = extraction.atoms.length - limitedAtoms.length;
  const effectiveExtraction: ExtractionResult =
    droppedByBudget > 0
      ? {
          ...extraction,
          atoms: limitedAtoms,
          outlines: extraction.outlines.map((outline) => {
            const indexes = outline.atomIndexes.filter((index) => index < limitedAtoms.length);
            return indexes.length > 0
              ? { ...outline, atomIndexes: indexes }
              : { ...outline, atomIndexes: [], dropReason: '원자 카드 상한 도달' };
          }),
        }
      : extraction;

  const kept = limitedAtoms.length > 0;
  const gateStatus = kept ? 'kept' : 'dropped';
  const gateReason =
    effectiveExtraction.documentDropReason ??
    (kept
      ? (effectiveExtraction.outlines.find((outline) => outline.dropReason)?.dropReason ??
        '지식 밀도 통과')
      : '지식 밀도 부족');
  const gateScore = effectiveExtraction.documentGateScore;

  let created = 0;
  let merged = 0;
  const atomIds: string[] = [];
  transaction(() => {
    const rawDocId = upsertRawDocument({
      sourceId: source.id,
      path,
      title,
      markdown,
      hash,
      status: gateStatus,
      score: gateScore,
      reason: kept ? null : gateReason,
    });
    for (const atom of limitedAtoms) {
      const result = upsertAtom(atom.draft as AtomInput);
      atomIds.push(result.id);
      if (result.created) created += 1;
      else merged += 1;
    }
    const outlineStats = insertOutlines(rawDocId, source.id, effectiveExtraction, atomIds);
    const droppedItems = effectiveExtraction.outlines
      .filter((outline) => outline.atomIndexes.length === 0)
      .map((outline) => ({
        sourceId: source.id,
        urlOrPath: path,
        title: outline.headingPath,
        stage: 2,
        reason: outline.dropReason ?? gateReason,
      }));
    if (!kept) {
      droppedItems.push({
        sourceId: source.id,
        urlOrPath: path,
        title,
        stage: 2,
        reason: gateReason,
      });
    }
    addDroppedItems(droppedItems);
    return outlineStats;
  });

  const outlineStats = {
    mapped: effectiveExtraction.outlines.filter((outline) => outline.atomIndexes.length > 0).length,
    dropped: effectiveExtraction.outlines.filter((outline) => outline.atomIndexes.length === 0)
      .length,
  };
  return {
    created,
    merged,
    mapped: outlineStats.mapped,
    dropped: outlineStats.dropped + droppedByBudget,
    kept,
    hash,
    title,
    atoms: limitedAtoms.length,
    reason: kept ? null : gateReason,
  };
}

export async function ingestSource(
  sourceId: string,
  options: IngestOptions = {}
): Promise<IngestResult> {
  const source = getSourceConfig(sourceId);
  if (!source) throw new Error(`등록되지 않은 소스예요: ${sourceId}`);
  const started = Date.now();
  const job = createIngestJob(source.id);
  updateSource(source.id, { status: 'syncing', error: null });
  updateIngestJob(job.id, {
    status: 'running',
    phase: 'tree',
    message: '저장소 트리를 확인하는 중',
  });
  const onProgress = options.onProgress ?? (() => {});

  try {
    onProgress(`[${source.id}] GitHub 트리를 가져오는 중…`);
    const tree = await fetchRepoTree(source, { force: options.force || options.refreshTree });
    const selection = selectDocumentPaths(
      tree.entries.filter((entry) => entry.type === 'blob').map((entry) => entry.path),
      source,
      options.maxDocs ?? source.maxDocs
    );
    const allMarkdown = tree.entries.filter(
      (entry) => entry.type === 'blob' && /\.(md|mdx)$/i.test(entry.path)
    ).length;
    updateIngestJob(job.id, {
      total: selection.length,
      phase: 'fetch',
      message: `후보 ${selection.length}개 문서를 수집할게요 (전체 마크다운 ${allMarkdown}개)`,
    });
    onProgress(
      `[${source.id}] 후보 ${selection.length}개 / 전체 MD ${allMarkdown}개${
        tree.truncated ? ' (트리 응답이 잘렸어요)' : ''
      }`
    );

    let processed = 0;
    let documents = 0;
    let keptDocuments = 0;
    let droppedDocuments = 0;
    let atomsCreated = 0;
    let atomsMerged = 0;
    let outlinesMapped = 0;
    let outlinesDropped = 0;
    let atomBudget = options.maxAtoms ?? config.env.ingestMaxAtoms;

    if (options.force) {
      getDb().query('DELETE FROM raw_documents WHERE source_id = ?').run(source.id);
      getDb().query('DELETE FROM dropped_items WHERE source_id = ?').run(source.id);
    }

    const concurrency = 5;
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(concurrency, selection.length || 1) },
      async () => {
        while (cursor < selection.length) {
          const index = cursor;
          cursor += 1;
          const path = selection[index];
          try {
            const markdown = await fetchRawMarkdown(source, path);
            const result = processDocument(source, path, markdown, tree.commitSha, {
              force: options.force,
              atomBudget,
            });
            atomBudget = Math.max(0, atomBudget - result.created);
            documents += 1;
            if (result.kept) keptDocuments += 1;
            else droppedDocuments += 1;
            atomsCreated += result.created;
            atomsMerged += result.merged;
            outlinesMapped += result.mapped;
            outlinesDropped += result.dropped;
          } catch (error) {
            droppedDocuments += 1;
            addDroppedItems([
              {
                sourceId: source.id,
                urlOrPath: path,
                title: null,
                stage: 0,
                reason: error instanceof Error ? error.message : String(error),
              },
            ]);
          }
          processed += 1;
          updateIngestJob(job.id, {
            processed,
            atomsCreated,
            atomsMerged,
            dropped: outlinesDropped + droppedDocuments,
            message: `${processed}/${selection.length} 문서 처리 중 · 원자 ${atomsCreated}개 생성`,
          });
          if (processed % 10 === 0 || processed === selection.length) {
            onProgress(
              `[${source.id}] ${processed}/${selection.length} · 원자 +${atomsCreated} · 병합 ${atomsMerged} · 제외 ${outlinesDropped + droppedDocuments}`
            );
          }
        }
      }
    );
    await Promise.all(workers);

    const coveragePct = documents > 0 ? Math.round((keptDocuments / documents) * 1000) / 10 : 0;
    const stats = {
      documents,
      selectedDocuments: selection.length,
      markdownInRepo: allMarkdown,
      atoms: atomsCreated,
      merged: atomsMerged,
      outlines: outlinesMapped + outlinesDropped,
      dropped: outlinesDropped + droppedDocuments,
      coveragePct,
      treeTruncated: tree.truncated,
      fromCache: tree.fromCache,
    };
    updateSource(source.id, {
      status: 'done',
      lastCommitSha: tree.commitSha,
      lastSyncedAt: nowIso(),
      stats,
      error: null,
    });
    updateIngestJob(job.id, {
      status: 'done',
      phase: 'done',
      processed,
      total: selection.length,
      atomsCreated,
      atomsMerged,
      dropped: outcomesDropped(outlinesDropped, droppedDocuments),
      message: `완료 — 문서 ${keptDocuments}/${selection.length} 유지 · 원자 +${atomsCreated}`,
      finishedAt: nowIso(),
    });
    onProgress(`[${source.id}] 완료 (${Date.now() - started}ms)`);
    return {
      sourceId: source.id,
      jobId: job.id,
      documents,
      keptDocuments,
      droppedDocuments,
      atomsCreated,
      atomsMerged,
      outlinesMapped,
      outlinesDropped,
      treeTruncated: tree.truncated,
      fromCache: tree.fromCache,
      durationMs: Date.now() - started,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    updateSource(source.id, { status: 'error', error: message });
    updateIngestJob(job.id, {
      status: 'error',
      phase: 'error',
      message: `${message}\n${githubRateLimitHint()}`,
      finishedAt: nowIso(),
    });
    throw error;
  }
}

function outcomesDropped(outlinesDropped: number, droppedDocuments: number): number {
  return outlinesDropped + droppedDocuments;
}

export async function ingestAll(options: IngestOptions = {}): Promise<IngestResult[]> {
  const { enabledSources } = await import('./registry.ts');
  const results: IngestResult[] = [];
  for (const source of enabledSources()) {
    try {
      results.push(await ingestSource(source.id, options));
    } catch (error) {
      options.onProgress?.(
        `[${source.id}] 실패: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
  return results;
}
