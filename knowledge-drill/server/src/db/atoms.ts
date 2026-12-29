import type {
  AtomDetail,
  AtomSummary,
  DomainNode,
  Misconception,
  SearchResult,
  SourceRef,
} from '@shared/types';
import {
  DOMAINS,
  canonicalKey,
  domainExists,
  makeAtomId,
  normalizeTitle,
} from '../domain/taxonomy.ts';
import { getDb, nowIso, parseJson } from './index.ts';

export interface AtomInput {
  id?: string;
  title: string;
  englishTerm?: string;
  domain: string;
  subdomain?: string;
  difficulty?: number;
  frequency?: number;
  elevatorPitch: string;
  whyNeeded?: string;
  mechanismMd?: string;
  comparisonMd?: string | null;
  codeExampleMd?: string | null;
  misconceptions?: Misconception[];
  edgeCasesMd?: string | null;
  rubric?: string[];
  sources?: SourceRef[];
  tags?: string[];
  language?: string;
  quality?: 'curated' | 'imported';
  verifiedGrounding?: boolean;
  prerequisites?: string[];
  related?: string[];
  createdAt?: string;
}

export interface AtomRow {
  id: string;
  canonical_key: string;
  title: string;
  english_term: string;
  domain: string;
  subdomain: string;
  difficulty: number;
  frequency: number;
  elevator_pitch: string;
  why_needed: string;
  mechanism_md: string;
  comparison_md: string | null;
  code_example_md: string | null;
  misconceptions_json: string;
  edge_cases_md: string | null;
  rubric_json: string;
  sources_json: string;
  tags_json: string;
  language: string;
  quality: string;
  verified_grounding: number;
  created_at: string;
  updated_at: string;
}

export interface ReviewStateRow {
  atom_id: string;
  fsrs_state: number;
  difficulty: number;
  stability: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  mastery_stage: number;
  stage_streak: number;
  is_leech: number;
  is_mastered: number;
  is_suspended: number;
  due_at: string;
  last_review_at: string | null;
  intra_session_due_at: string | null;
  intra_session_question_id: string | null;
  card_json: string | null;
  updated_at: string;
}

export function retrievability(
  stability: number | null,
  lastReviewAt: string | null
): number | null {
  if (!stability || stability <= 0 || !lastReviewAt) return null;
  const elapsedDays = Math.max(0, (Date.now() - new Date(lastReviewAt).getTime()) / 86_400_000);
  const value = (1 + elapsedDays / (9 * stability)) ** -1;
  return Math.max(0, Math.min(1, value));
}

export function mergeSources(existing: SourceRef[], incoming: SourceRef[]): SourceRef[] {
  const map = new Map<string, SourceRef>();
  for (const source of [...existing, ...incoming]) {
    const key = `${source.repo}::${source.path}`;
    if (!map.has(key)) map.set(key, source);
  }
  return [...map.values()];
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function contentContains(haystack: string, needle: string): boolean {
  const normalizedHaystack = normalizeTitle(haystack);
  const normalizedNeedle = normalizeTitle(needle).slice(0, 120);
  return normalizedNeedle.length > 0 && normalizedHaystack.includes(normalizedNeedle);
}

export function upsertAtom(input: AtomInput): {
  id: string;
  created: boolean;
  merged: boolean;
} {
  const db = getDb();
  const domain = domainExists(input.domain) ? input.domain : '09-software-design-patterns';
  const quality = input.quality ?? 'imported';
  const proposedId = input.id || makeAtomId(domain, input.title);
  const key = canonicalKey(domain, input.title);
  const existingByKey = db
    .query('SELECT * FROM knowledge_atoms WHERE canonical_key = ?')
    .get(key) as AtomRow | null;
  const existingById = db
    .query('SELECT * FROM knowledge_atoms WHERE id = ?')
    .get(proposedId) as AtomRow | null;
  const existing = existingByKey ?? existingById;
  const timestamp = nowIso();

  if (!existing) {
    db.query(
      `INSERT INTO knowledge_atoms (
        id, canonical_key, title, english_term, domain, subdomain, difficulty, frequency,
        elevator_pitch, why_needed, mechanism_md, comparison_md, code_example_md,
        misconceptions_json, edge_cases_md, rubric_json, sources_json, tags_json,
        language, quality, verified_grounding, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      proposedId,
      key,
      input.title.trim(),
      input.englishTerm?.trim() ?? '',
      domain,
      input.subdomain?.trim() || 'general',
      input.difficulty ?? 3,
      input.frequency ?? 1,
      input.elevatorPitch.trim(),
      input.whyNeeded?.trim() ?? '',
      input.mechanismMd?.trim() ?? '',
      input.comparisonMd?.trim() || null,
      input.codeExampleMd?.trim() || null,
      JSON.stringify(input.misconceptions ?? []),
      input.edgeCasesMd?.trim() || null,
      JSON.stringify(input.rubric ?? []),
      JSON.stringify(input.sources ?? []),
      JSON.stringify(input.tags ?? []),
      input.language ?? 'ko',
      quality,
      input.verifiedGrounding ? 1 : 0,
      input.createdAt ?? timestamp,
      timestamp
    );
    insertRelations(proposedId, input.prerequisites, 'prerequisite_of');
    insertRelations(proposedId, input.related, 'related_to');
    return { id: proposedId, created: true, merged: false };
  }

  const existingSources = parseJson<SourceRef[]>(existing.sources_json, []);
  const sources = mergeSources(existingSources, input.sources ?? []);
  const existingTags = parseJson<string[]>(existing.tags_json, []);
  const tags = uniqueStrings([...existingTags, ...(input.tags ?? [])]);
  const incomingIsCurated = quality === 'curated';
  const existingIsCurated = existing.quality === 'curated';

  if (incomingIsCurated || !existingIsCurated) {
    const mechanism = incomingIsCurated
      ? input.mechanismMd?.trim() || existing.mechanism_md
      : mergeMechanism(existing.mechanism_md, input.mechanismMd ?? '', input.sources ?? []);
    const elevator =
      incomingIsCurated || !existing.elevator_pitch || existing.elevator_pitch.length < 40
        ? input.elevatorPitch.trim()
        : existing.elevator_pitch;
    db.query(
      `UPDATE knowledge_atoms SET
        title = ?, english_term = ?, domain = ?, subdomain = ?, difficulty = ?, frequency = ?,
        elevator_pitch = ?, why_needed = ?, mechanism_md = ?, comparison_md = ?, code_example_md = ?,
        misconceptions_json = ?, edge_cases_md = ?, rubric_json = ?, sources_json = ?, tags_json = ?,
        language = ?, quality = ?, verified_grounding = ?, updated_at = ?
      WHERE id = ?`
    ).run(
      incomingIsCurated ? input.title.trim() : existing.title,
      incomingIsCurated
        ? (input.englishTerm?.trim() ?? '')
        : existing.english_term || input.englishTerm || '',
      domain,
      incomingIsCurated ? input.subdomain?.trim() || existing.subdomain : existing.subdomain,
      Math.max(existing.difficulty, input.difficulty ?? 0),
      Math.max(existing.frequency, input.frequency ?? 1),
      elevator || existing.elevator_pitch,
      incomingIsCurated
        ? (input.whyNeeded?.trim() ?? existing.why_needed)
        : existing.why_needed || input.whyNeeded || '',
      mechanism,
      incomingIsCurated
        ? input.comparisonMd?.trim() || null
        : existing.comparison_md || input.comparisonMd || null,
      incomingIsCurated
        ? input.codeExampleMd?.trim() || null
        : existing.code_example_md || input.codeExampleMd || null,
      JSON.stringify(
        incomingIsCurated
          ? (input.misconceptions ?? [])
          : parseJson<Misconception[]>(existing.misconceptions_json, [])
      ),
      incomingIsCurated
        ? input.edgeCasesMd?.trim() || null
        : existing.edge_cases_md || input.edgeCasesMd || null,
      JSON.stringify(
        incomingIsCurated
          ? (input.rubric ?? parseJson<string[]>(existing.rubric_json, []))
          : parseJson<string[]>(existing.rubric_json, []).length > 0
            ? parseJson<string[]>(existing.rubric_json, [])
            : (input.rubric ?? [])
      ),
      JSON.stringify(sources),
      JSON.stringify(tags),
      incomingIsCurated ? (input.language ?? 'ko') : existing.language,
      incomingIsCurated || existingIsCurated ? 'curated' : 'imported',
      incomingIsCurated ? 1 : existing.verified_grounding,
      timestamp,
      existing.id
    );
    insertRelations(existing.id, input.prerequisites, 'prerequisite_of');
    insertRelations(existing.id, input.related, 'related_to');
    return { id: existing.id, created: false, merged: true };
  }

  const newSource = (input.sources ?? []).some(
    (source) =>
      !existingSources.some(
        (current) => current.repo === source.repo && current.path === source.path
      )
  );
  const mergedMechanism = mergeMechanism(
    existing.mechanism_md,
    input.mechanismMd ?? '',
    input.sources ?? []
  );
  db.query(
    `UPDATE knowledge_atoms SET
      mechanism_md = ?, sources_json = ?, tags_json = ?, frequency = ?,
      comparison_md = COALESCE(comparison_md, ?), code_example_md = COALESCE(code_example_md, ?),
      edge_cases_md = COALESCE(edge_cases_md, ?), rubric_json = ?, updated_at = ?
    WHERE id = ?`
  ).run(
    mergedMechanism,
    JSON.stringify(sources),
    JSON.stringify(tags),
    Math.min(5, existing.frequency + (newSource ? 1 : 0)),
    input.comparisonMd?.trim() || null,
    input.codeExampleMd?.trim() || null,
    input.edgeCasesMd?.trim() || null,
    JSON.stringify(
      parseJson<string[]>(existing.rubric_json, []).length > 0
        ? parseJson<string[]>(existing.rubric_json, [])
        : (input.rubric ?? [])
    ),
    timestamp,
    existing.id
  );
  insertRelations(existing.id, input.prerequisites, 'prerequisite_of');
  insertRelations(existing.id, input.related, 'related_to');
  return { id: existing.id, created: false, merged: true };
}

const MAX_MERGED_MECHANISM = 24_000;

function mergeMechanism(existing: string, incoming: string, sources: SourceRef[]): string {
  if (!incoming.trim()) return existing;
  if (!existing.trim()) return incoming.trim();
  if (contentContains(existing, incoming) || contentContains(incoming, existing)) {
    return existing.length >= incoming.length ? existing : incoming.trim();
  }
  if (existing.length >= MAX_MERGED_MECHANISM) return existing;
  const sourceLabel = sources[0]
    ? `\n\n> 보강 출처: ${sources[0].repo}/${sources[0].path}\n\n`
    : '\n\n---\n\n';
  const remaining = MAX_MERGED_MECHANISM - existing.length - sourceLabel.length;
  if (remaining <= 200) return existing;
  return `${existing.trim()}${sourceLabel}${incoming.trim().slice(0, remaining)}`;
}

export function insertRelations(
  fromAtomId: string,
  targets: string[] | undefined,
  relationType: 'prerequisite_of' | 'related_to' | 'contrasts_with'
): void {
  if (!targets?.length) return;
  const db = getDb();
  for (const target of targets) {
    if (!target || target === fromAtomId) continue;
    const exists = db.query('SELECT 1 FROM knowledge_atoms WHERE id = ?').get(target);
    if (!exists) continue;
    db.query(
      'INSERT OR IGNORE INTO atom_relations(from_atom_id, to_atom_id, relation_type, weight) VALUES (?, ?, ?, 1.0)'
    ).run(fromAtomId, target, relationType);
  }
}

function estimateReadingMinutes(row: Record<string, unknown>): number {
  const text = [
    row.elevator_pitch,
    row.why_needed,
    row.mechanism_md,
    row.comparison_md,
    row.code_example_md,
    row.edge_cases_md,
  ]
    .filter((value): value is string => typeof value === 'string')
    .join(' ');
  // 한국어·영어 혼합 문서를 분당 약 700자로 읽는다고 가정한다.
  return Math.max(1, Math.ceil(text.length / 700));
}

export function atomRowToSummary(row: Record<string, unknown>): AtomSummary {
  const sources = parseJson<SourceRef[]>(String(row.sources_json ?? '[]'), []);
  const stability = row.stability == null ? null : Number(row.stability);
  const lastReviewAt = row.last_review_at == null ? null : String(row.last_review_at);
  return {
    id: String(row.id),
    title: String(row.title),
    englishTerm: String(row.english_term ?? ''),
    domain: String(row.domain),
    subdomain: String(row.subdomain ?? 'general'),
    difficulty: Number(row.difficulty ?? 3),
    frequency: Number(row.frequency ?? 1),
    elevatorPitch: String(row.elevator_pitch ?? ''),
    tags: parseJson<string[]>(String(row.tags_json ?? '[]'), []),
    quality: row.quality === 'curated' ? 'curated' : 'imported',
    language: String(row.language ?? 'en'),
    sourceCount: new Set(sources.map((source) => source.repo)).size,
    readingMinutes: estimateReadingMinutes(row),
    masteryStage: Number(row.mastery_stage ?? 1),
    retrievability: retrievability(stability, lastReviewAt),
    stability,
    dueAt: row.due_at == null ? null : String(row.due_at),
    isLeech: Boolean(row.is_leech),
    isMastered: Boolean(row.is_mastered),
    isNew: row.fsrs_state == null || Number(row.fsrs_state) === 0,
  };
}

export function getAtom(id: string): AtomSummary | null {
  const row = getDb()
    .query(
      `SELECT a.*, r.mastery_stage, r.stability, r.due_at, r.is_leech, r.is_mastered, r.fsrs_state, r.last_review_at
       FROM knowledge_atoms a LEFT JOIN review_states r ON r.atom_id = a.id WHERE a.id = ?`
    )
    .get(id) as Record<string, unknown> | null;
  return row ? atomRowToSummary(row) : null;
}

export function getAtomDetail(id: string): AtomDetail | null {
  const db = getDb();
  const row = db
    .query(
      `SELECT a.*, r.mastery_stage, r.stability, r.due_at, r.is_leech, r.is_mastered, r.fsrs_state, r.last_review_at
       FROM knowledge_atoms a LEFT JOIN review_states r ON r.atom_id = a.id WHERE a.id = ?`
    )
    .get(id) as Record<string, unknown> | null;
  if (!row) return null;
  const summary = atomRowToSummary(row);
  const prerequisites = db
    .query(
      `SELECT a.id, a.title, r.stability, r.last_review_at FROM atom_relations rel
       JOIN knowledge_atoms a ON a.id = rel.to_atom_id
       LEFT JOIN review_states r ON r.atom_id = a.id
       WHERE rel.from_atom_id = ? AND rel.relation_type = 'prerequisite_of'`
    )
    .all(id) as {
    id: string;
    title: string;
    stability: number | null;
    last_review_at: string | null;
  }[];
  const related = db
    .query(
      `SELECT a.id, a.title, r.stability, r.last_review_at FROM atom_relations rel
       JOIN knowledge_atoms a ON a.id = rel.to_atom_id
       LEFT JOIN review_states r ON r.atom_id = a.id
       WHERE rel.from_atom_id = ? AND rel.relation_type = 'related_to'`
    )
    .all(id) as {
    id: string;
    title: string;
    stability: number | null;
    last_review_at: string | null;
  }[];
  const logStats = db
    .query(
      'SELECT COUNT(*) AS total, SUM(is_correct) AS correct FROM review_logs WHERE atom_id = ?'
    )
    .get(id) as { total: number; correct: number | null };
  return {
    ...summary,
    whyNeeded: String(row.why_needed ?? ''),
    mechanismMd: String(row.mechanism_md ?? ''),
    comparisonMd: row.comparison_md == null ? null : String(row.comparison_md),
    codeExampleMd: row.code_example_md == null ? null : String(row.code_example_md),
    misconceptions: parseJson<Misconception[]>(String(row.misconceptions_json ?? '[]'), []),
    edgeCasesMd: row.edge_cases_md == null ? null : String(row.edge_cases_md),
    rubric: parseJson<string[]>(String(row.rubric_json ?? '[]'), []),
    sources: parseJson<SourceRef[]>(String(row.sources_json ?? '[]'), []),
    prerequisites: prerequisites.map((item) => ({
      id: item.id,
      title: item.title,
      retrievability: retrievability(item.stability, item.last_review_at),
    })),
    related: related.map((item) => ({
      id: item.id,
      title: item.title,
      retrievability: retrievability(item.stability, item.last_review_at),
    })),
    reviewLogsCount: Number(logStats.total ?? 0),
    correctRate:
      logStats.total > 0
        ? Math.round((Number(logStats.correct ?? 0) / logStats.total) * 100)
        : null,
  };
}

export function listAtoms(options: {
  domain?: string;
  subdomain?: string;
  quality?: string;
  limit?: number;
  offset?: number;
  orderBy?: 'frequency' | 'title' | 'recent';
}): AtomSummary[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (options.domain) {
    where.push('a.domain = ?');
    params.push(options.domain);
  }
  if (options.subdomain) {
    where.push('a.subdomain = ?');
    params.push(options.subdomain);
  }
  if (options.quality) {
    where.push('a.quality = ?');
    params.push(options.quality);
  }
  const order =
    options.orderBy === 'title'
      ? 'a.title ASC'
      : options.orderBy === 'recent'
        ? 'a.updated_at DESC'
        : 'a.frequency DESC, a.difficulty ASC, a.title ASC';
  const sql = `SELECT a.*, r.mastery_stage, r.stability, r.due_at, r.is_leech, r.is_mastered, r.fsrs_state, r.last_review_at
    FROM knowledge_atoms a LEFT JOIN review_states r ON r.atom_id = a.id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY ${order} LIMIT ? OFFSET ?`;
  params.push(options.limit ?? 100, options.offset ?? 0);
  const rows = getDb()
    .query(sql)
    .all(...params) as Record<string, unknown>[];
  return rows.map(atomRowToSummary);
}

export function countAtoms(options: { domain?: string; quality?: string } = {}): number {
  const where: string[] = [];
  const params: string[] = [];
  if (options.domain) {
    where.push('domain = ?');
    params.push(options.domain);
  }
  if (options.quality) {
    where.push('quality = ?');
    params.push(options.quality);
  }
  const row = getDb()
    .query(
      `SELECT COUNT(*) AS count FROM knowledge_atoms ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`
    )
    .get(...params) as { count: number };
  return Number(row.count);
}

export function searchAtoms(query: string, limit = 30): SearchResult[] {
  const cleaned = query
    .replace(/["'*:^(){}[\]]/g, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .slice(0, 8);
  if (cleaned.length === 0) return [];
  const ftsQuery = cleaned.map((token) => `"${token}"*`).join(' OR ');
  try {
    const rows = getDb()
      .query(
        `SELECT a.id AS atomId, a.title, a.domain, a.elevator_pitch AS elevatorPitch,
                bm25(knowledge_atoms_fts) AS score
         FROM knowledge_atoms_fts f JOIN knowledge_atoms a ON a.id = f.atom_id
         WHERE knowledge_atoms_fts MATCH ? ORDER BY score LIMIT ?`
      )
      .all(ftsQuery, limit) as SearchResult[];
    return rows.map((row) => ({ ...row, score: Number(row.score) }));
  } catch {
    const like = `%${cleaned.join('%')}%`;
    const rows = getDb()
      .query(
        `SELECT id AS atomId, title, domain, elevator_pitch AS elevatorPitch, 0 AS score
         FROM knowledge_atoms WHERE title LIKE ? OR elevator_pitch LIKE ? LIMIT ?`
      )
      .all(like, like, limit) as SearchResult[];
    return rows;
  }
}

export function listDomainNodes(): DomainNode[] {
  const rows = getDb()
    .query(
      `SELECT a.domain, a.subdomain, a.quality, r.stability, r.last_review_at, r.mastery_stage,
              r.is_mastered, r.is_leech, r.fsrs_state
       FROM knowledge_atoms a LEFT JOIN review_states r ON r.atom_id = a.id`
    )
    .all() as Record<string, unknown>[];
  return DOMAINS.map((domain) => {
    const domainRows = rows.filter((row) => row.domain === domain.id);
    const subdomains = [
      ...new Set(domainRows.map((row) => String(row.subdomain ?? 'general')).filter(Boolean)),
    ];
    const retentions = domainRows
      .map((row) =>
        retrievability(
          row.stability == null ? null : Number(row.stability),
          row.last_review_at == null ? null : String(row.last_review_at)
        )
      )
      .filter((value): value is number => value != null);
    return {
      id: domain.id,
      name: domain.name,
      subdomains: subdomains.length > 0 ? subdomains : domain.subdomains,
      atomCount: domainRows.length,
      curatedCount: domainRows.filter((row) => row.quality === 'curated').length,
      learnedCount: domainRows.filter((row) => Number(row.fsrs_state ?? 0) > 0).length,
      masteredCount: domainRows.filter((row) => Boolean(row.is_mastered)).length,
      leechCount: domainRows.filter((row) => Boolean(row.is_leech)).length,
      avgRetrievability:
        retentions.length > 0
          ? retentions.reduce((sum, value) => sum + value, 0) / retentions.length
          : null,
    };
  });
}

export function listRandomAtomsForDistractors(
  domain: string,
  excludeId: string,
  limit = 12
): { id: string; title: string; elevatorPitch: string }[] {
  const rows = getDb()
    .query(
      `SELECT id, title, elevator_pitch AS elevatorPitch FROM knowledge_atoms
       WHERE domain = ? AND id != ? AND length(title) > 3
       ORDER BY RANDOM() LIMIT ?`
    )
    .all(domain, excludeId, limit) as { id: string; title: string; elevatorPitch: string }[];
  return rows;
}

export function getAllAtomsForExport(limit = 50000): Record<string, unknown>[] {
  return getDb()
    .query('SELECT * FROM knowledge_atoms ORDER BY domain, title LIMIT ?')
    .all(limit) as Record<string, unknown>[];
}

export function deleteAtom(id: string): void {
  getDb().query('DELETE FROM knowledge_atoms WHERE id = ?').run(id);
}
