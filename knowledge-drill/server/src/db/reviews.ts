import type { FsrsRating } from '@shared/types';
import type { ReviewStateRow } from './atoms.ts';
import { getDb, newId, nowIso, parseJson } from './index.ts';

export function getReviewState(atomId: string): ReviewStateRow | null {
  return (
    (getDb()
      .query('SELECT * FROM review_states WHERE atom_id = ?')
      .get(atomId) as ReviewStateRow | null) ?? null
  );
}

export function upsertReviewState(state: ReviewStateRow): void {
  getDb()
    .query(
      `INSERT INTO review_states (
      atom_id, fsrs_state, difficulty, stability, elapsed_days, scheduled_days, reps, lapses,
      mastery_stage, stage_streak, is_leech, is_mastered, is_suspended, due_at, last_review_at,
      intra_session_due_at, intra_session_question_id, card_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(atom_id) DO UPDATE SET
      fsrs_state = excluded.fsrs_state, difficulty = excluded.difficulty,
      stability = excluded.stability, elapsed_days = excluded.elapsed_days,
      scheduled_days = excluded.scheduled_days, reps = excluded.reps, lapses = excluded.lapses,
      mastery_stage = excluded.mastery_stage, stage_streak = excluded.stage_streak,
      is_leech = excluded.is_leech, is_mastered = excluded.is_mastered,
      is_suspended = excluded.is_suspended, due_at = excluded.due_at,
      last_review_at = excluded.last_review_at,
      intra_session_due_at = excluded.intra_session_due_at,
      intra_session_question_id = excluded.intra_session_question_id,
      card_json = excluded.card_json, updated_at = excluded.updated_at`
    )
    .run(
      state.atom_id,
      state.fsrs_state,
      state.difficulty,
      state.stability,
      state.elapsed_days,
      state.scheduled_days,
      state.reps,
      state.lapses,
      state.mastery_stage,
      state.stage_streak,
      state.is_leech,
      state.is_mastered,
      state.is_suspended,
      state.due_at,
      state.last_review_at,
      state.intra_session_due_at,
      state.intra_session_question_id,
      state.card_json,
      nowIso()
    );
}

export function listDueAtoms(
  limit = 20,
  domain?: string
): { atom_id: string; due_at: string; is_leech: number }[] {
  const params: (string | number)[] = [nowIso()];
  let domainFilter = '';
  if (domain) {
    domainFilter = 'AND a.domain = ?';
    params.push(domain);
  }
  params.push(limit);
  return getDb()
    .query(
      `SELECT r.atom_id, r.due_at, r.is_leech FROM review_states r
       JOIN knowledge_atoms a ON a.id = r.atom_id
       WHERE r.is_suspended = 0 AND r.is_mastered = 0 AND r.fsrs_state > 0 AND r.due_at <= ? ${domainFilter}
       ORDER BY r.is_leech DESC, r.due_at ASC LIMIT ?`
    )
    .all(...params) as { atom_id: string; due_at: string; is_leech: number }[];
}

export function listIntraSessionDue(limit = 5): { atom_id: string; question_id: string | null }[] {
  return getDb()
    .query(
      `SELECT atom_id, intra_session_question_id AS question_id FROM review_states
       WHERE is_suspended = 0 AND intra_session_due_at IS NOT NULL AND intra_session_due_at <= ?
       ORDER BY intra_session_due_at ASC LIMIT ?`
    )
    .all(nowIso(), limit) as { atom_id: string; question_id: string | null }[];
}

export function listLeeches(
  limit = 50,
  domain?: string
): {
  atom_id: string;
  lapses: number;
  stability: number;
  due_at: string;
  last_review_at: string | null;
}[] {
  const params: (string | number)[] = [];
  let domainFilter = '';
  if (domain) {
    domainFilter = 'AND a.domain = ?';
    params.push(domain);
  }
  params.push(limit);
  return getDb()
    .query(
      `SELECT r.atom_id, r.lapses, r.stability, r.due_at, r.last_review_at
       FROM review_states r JOIN knowledge_atoms a ON a.id = r.atom_id
       WHERE r.is_leech = 1 AND r.is_suspended = 0 AND r.is_mastered = 0 ${domainFilter}
       ORDER BY r.lapses DESC, r.stability ASC LIMIT ?`
    )
    .all(...params) as {
    atom_id: string;
    lapses: number;
    stability: number;
    due_at: string;
    last_review_at: string | null;
  }[];
}

export function listNewAtoms(limit = 20, domain?: string): { id: string }[] {
  const params: (string | number)[] = [];
  let domainFilter = '';
  if (domain) {
    domainFilter = 'AND a.domain = ?';
    params.push(domain);
  }
  params.push(limit);
  return getDb()
    .query(
      `SELECT a.id FROM knowledge_atoms a
       LEFT JOIN review_states r ON r.atom_id = a.id
       WHERE r.atom_id IS NULL ${domainFilter}
       ORDER BY a.quality = 'curated' DESC, a.frequency DESC, a.difficulty ASC, a.title ASC LIMIT ?`
    )
    .all(...params) as { id: string }[];
}

export function getDueCounts(domain?: string): {
  dueCount: number;
  leechCount: number;
  newCount: number;
  masteredCount: number;
  totalAtoms: number;
} {
  const db = getDb();
  const domainWhere = domain ? 'AND a.domain = ?' : '';
  const params = domain ? [domain] : [];
  const due = db
    .query(
      `SELECT COUNT(*) AS count FROM review_states r JOIN knowledge_atoms a ON a.id = r.atom_id
       WHERE r.is_suspended = 0 AND r.is_mastered = 0 AND r.fsrs_state > 0 AND r.due_at <= ? ${domainWhere}`
    )
    .get(nowIso(), ...params) as { count: number };
  const leech = db
    .query(
      `SELECT COUNT(*) AS count FROM review_states r JOIN knowledge_atoms a ON a.id = r.atom_id
       WHERE r.is_leech = 1 AND r.is_suspended = 0 AND r.is_mastered = 0 ${domainWhere}`
    )
    .get(...params) as { count: number };
  const newCount = db
    .query(
      `SELECT COUNT(*) AS count FROM knowledge_atoms a LEFT JOIN review_states r ON r.atom_id = a.id
       WHERE r.atom_id IS NULL ${domainWhere}`
    )
    .get(...params) as { count: number };
  const mastered = db
    .query(
      `SELECT COUNT(*) AS count FROM review_states r JOIN knowledge_atoms a ON a.id = r.atom_id
       WHERE r.is_mastered = 1 ${domainWhere}`
    )
    .get(...params) as { count: number };
  const total = db
    .query(`SELECT COUNT(*) AS count FROM knowledge_atoms a WHERE 1=1 ${domainWhere}`)
    .get(...params) as { count: number };
  return {
    dueCount: Number(due.count),
    leechCount: Number(leech.count),
    newCount: Number(newCount.count),
    masteredCount: Number(mastered.count),
    totalAtoms: Number(total.count),
  };
}

export function countReviewedToday(): number {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const row = getDb()
    .query('SELECT COUNT(*) AS count FROM review_logs WHERE reviewed_at >= ?')
    .get(start.toISOString()) as { count: number };
  return Number(row.count);
}

export function calculateStreak(): number {
  const rows = getDb()
    .query(
      'SELECT DISTINCT substr(reviewed_at, 1, 10) AS day FROM review_logs ORDER BY day DESC LIMIT 400'
    )
    .all() as { day: string }[];
  if (rows.length === 0) return 0;
  const days = new Set(rows.map((row) => row.day));
  let streak = 0;
  const cursor = new Date();
  cursor.setHours(0, 0, 0, 0);
  for (let index = 0; index < 400; index += 1) {
    const key = cursor.toISOString().slice(0, 10);
    if (days.has(key)) {
      streak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else if (index === 0) {
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }
  return streak;
}

export interface ReviewLogInput {
  atomId: string;
  questionId: string | null;
  stage: number;
  userAnswer: string;
  isCorrect: boolean;
  scorePercent: number | null;
  rating: FsrsRating;
  responseMs: number;
  usedHint: boolean;
  didNotKnow: boolean;
  graderFeedback?: unknown;
}

export function addReviewLog(input: ReviewLogInput): string {
  const id = newId('log');
  getDb()
    .query(
      `INSERT INTO review_logs (
      id, atom_id, question_id, stage, user_answer, is_correct, score_percent,
      fsrs_rating, response_ms, used_hint, did_not_know, grader_feedback_json, reviewed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      input.atomId,
      input.questionId,
      input.stage,
      input.userAnswer.slice(0, 8000),
      input.isCorrect ? 1 : 0,
      input.scorePercent,
      input.rating,
      input.responseMs,
      input.usedHint ? 1 : 0,
      input.didNotKnow ? 1 : 0,
      input.graderFeedback ? JSON.stringify(input.graderFeedback) : null,
      nowIso()
    );
  return id;
}

export function recentLogs(limit = 12): {
  atomId: string;
  atomTitle: string;
  isCorrect: boolean;
  rating: FsrsRating;
  reviewedAt: string;
}[] {
  const rows = getDb()
    .query(
      `SELECT l.atom_id AS atomId, a.title AS atomTitle, l.is_correct AS isCorrect,
              l.fsrs_rating AS rating, l.reviewed_at AS reviewedAt
       FROM review_logs l JOIN knowledge_atoms a ON a.id = l.atom_id
       ORDER BY l.reviewed_at DESC LIMIT ?`
    )
    .all(limit) as {
    atomId: string;
    atomTitle: string;
    isCorrect: number;
    rating: number;
    reviewedAt: string;
  }[];
  return rows.map((row) => ({
    atomId: row.atomId,
    atomTitle: row.atomTitle,
    isCorrect: Boolean(row.isCorrect),
    rating: row.rating as FsrsRating,
    reviewedAt: row.reviewedAt,
  }));
}

export function addMisconception(atomId: string, description: string): void {
  const trimmed = description.trim().slice(0, 500);
  if (!trimmed) return;
  getDb()
    .query(
      `INSERT INTO user_misconceptions(id, atom_id, description, occurrences, last_seen_at, resolved)
     VALUES (?, ?, ?, 1, ?, 0)
     ON CONFLICT(atom_id, description) DO UPDATE SET
       occurrences = occurrences + 1, last_seen_at = excluded.last_seen_at, resolved = 0`
    )
    .run(newId('mis'), atomId, trimmed, nowIso());
}

export function listTopMisconceptions(limit = 8): {
  id: string;
  atomId: string;
  atomTitle: string;
  description: string;
  occurrences: number;
  lastSeenAt: string;
}[] {
  return getDb()
    .query(
      `SELECT m.id, m.atom_id AS atomId, a.title AS atomTitle, m.description,
              m.occurrences, m.last_seen_at AS lastSeenAt
       FROM user_misconceptions m JOIN knowledge_atoms a ON a.id = m.atom_id
       WHERE m.resolved = 0 ORDER BY m.occurrences DESC, m.last_seen_at DESC LIMIT ?`
    )
    .all(limit) as {
    id: string;
    atomId: string;
    atomTitle: string;
    description: string;
    occurrences: number;
    lastSeenAt: string;
  }[];
}

export function averageRetrievability(): number | null {
  const rows = getDb()
    .query(
      `SELECT stability, last_review_at FROM review_states
       WHERE is_suspended = 0 AND fsrs_state > 0 AND stability > 0 AND last_review_at IS NOT NULL`
    )
    .all() as { stability: number; last_review_at: string }[];
  if (rows.length === 0) return null;
  const values = rows.map((row) => {
    const elapsedDays = Math.max(
      0,
      (Date.now() - new Date(row.last_review_at).getTime()) / 86_400_000
    );
    return Math.max(0, Math.min(1, (1 + elapsedDays / (9 * row.stability)) ** -1));
  });
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function incrementLapses(atomId: string): void {
  getDb().query('UPDATE review_states SET lapses = lapses + 1 WHERE atom_id = ?').run(atomId);
}

export function getReviewLog(id: string): Record<string, unknown> | null {
  return (
    (getDb().query('SELECT * FROM review_logs WHERE id = ?').get(id) as Record<
      string,
      unknown
    > | null) ?? null
  );
}

export function getReviewFeedback(id: string): Record<string, unknown> | null {
  const row = getReviewLog(id);
  if (!row) return null;
  return parseJson<Record<string, unknown>>(String(row.grader_feedback_json ?? '{}'), {});
}
