import { getDb, parseJson } from '../../server/src/db/index.ts';
import { listSources } from '../../server/src/db/sources.ts';
import type { SourceInfo } from '../../shared/types.ts';

export interface SourceAudit {
  sourceId: string;
  name: string;
  tier: string;
  status: string;
  documents: number;
  keptDocuments: number;
  droppedDocuments: number;
  outlines: number;
  mappedOutlines: number;
  droppedOutlines: number;
  unmappedOutlines: number;
  mappedAtoms: number;
  droppedItems: number;
  coveragePct: number;
  lastSyncedAt: string | null;
  error: string | null;
}

export interface AuditReport {
  generatedAt: string;
  totals: {
    sources: number;
    documents: number;
    atoms: number;
    mappedOutlines: number;
    droppedOutlines: number;
    coveragePct: number;
  };
  sources: SourceAudit[];
}

export function getAuditReport(): AuditReport {
  const db = getDb();
  const sources = listSources();
  const rows = sources.map((source) => auditSource(source));
  const documents = rows.reduce((sum, row) => sum + row.documents, 0);
  const mapped = rows.reduce((sum, row) => sum + row.mappedOutlines, 0);
  const dropped = rows.reduce((sum, row) => sum + row.droppedOutlines, 0);
  const atoms = new Set<string>();
  const mappedAtomRows = db
    .query("SELECT mapped_atom_ids_json FROM source_outlines WHERE status = 'mapped'")
    .all() as { mapped_atom_ids_json: string }[];
  for (const row of mappedAtomRows) {
    for (const id of parseJson<string[]>(row.mapped_atom_ids_json, [])) atoms.add(id);
  }
  return {
    generatedAt: new Date().toISOString(),
    totals: {
      sources: sources.length,
      documents,
      atoms: atoms.size,
      mappedOutlines: mapped,
      droppedOutlines: dropped,
      coveragePct: mapped + dropped > 0 ? Math.round((mapped / (mapped + dropped)) * 1000) / 10 : 0,
    },
    sources: rows,
  };
}

function auditSource(source: SourceInfo): SourceAudit {
  const db = getDb();
  const docs = db
    .query(
      `SELECT SUM(CASE WHEN gatekeeper_status = 'kept' THEN 1 ELSE 0 END) AS kept,
              SUM(CASE WHEN gatekeeper_status = 'dropped' THEN 1 ELSE 0 END) AS dropped,
              COUNT(*) AS total
       FROM raw_documents WHERE source_id = ?`
    )
    .get(source.id) as { kept: number | null; dropped: number | null; total: number };
  const outlines = db
    .query(
      `SELECT SUM(CASE WHEN status = 'mapped' THEN 1 ELSE 0 END) AS mapped,
              SUM(CASE WHEN status = 'dropped_noise' THEN 1 ELSE 0 END) AS dropped,
              SUM(CASE WHEN status = 'unmapped' THEN 1 ELSE 0 END) AS unmapped,
              COUNT(*) AS total
       FROM source_outlines WHERE source_id = ?`
    )
    .get(source.id) as {
    mapped: number | null;
    dropped: number | null;
    unmapped: number | null;
    total: number;
  };
  const mappedAtomRows = db
    .query(
      "SELECT mapped_atom_ids_json FROM source_outlines WHERE source_id = ? AND status = 'mapped'"
    )
    .all(source.id) as { mapped_atom_ids_json: string }[];
  const atomIds = new Set<string>();
  for (const row of mappedAtomRows) {
    for (const id of parseJson<string[]>(row.mapped_atom_ids_json, [])) atomIds.add(id);
  }
  const droppedItems = db
    .query('SELECT COUNT(*) AS count FROM dropped_items WHERE source_id = ?')
    .get(source.id) as { count: number };
  const mapped = Number(outlines.mapped ?? 0);
  const dropped = Number(outlines.dropped ?? 0);
  return {
    sourceId: source.id,
    name: source.name,
    tier: source.tier,
    status: source.status,
    documents: Number(docs.total ?? 0),
    keptDocuments: Number(docs.kept ?? 0),
    droppedDocuments: Number(docs.dropped ?? 0),
    outlines: Number(outlines.total ?? 0),
    mappedOutlines: mapped,
    droppedOutlines: dropped,
    unmappedOutlines: Number(outlines.unmapped ?? 0),
    mappedAtoms: atomIds.size,
    droppedItems: Number(droppedItems.count ?? 0),
    coveragePct: mapped + dropped > 0 ? Math.round((mapped / (mapped + dropped)) * 1000) / 10 : 0,
    lastSyncedAt: source.lastSyncedAt,
    error: source.error,
  };
}
