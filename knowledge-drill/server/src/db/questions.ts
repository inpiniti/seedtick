import type { Question, QuestionChoice, QuestionType } from '@shared/types';
import { getDb, newId, nowIso, parseJson } from './index.ts';

export interface QuestionInput {
  atomId: string;
  stage: 1 | 2 | 3 | 4;
  type: QuestionType;
  stem: string;
  codeSnippet?: string | null;
  choices?: QuestionChoice[] | null;
  correctAnswer: string;
  hint?: string | null;
  rubric?: string[];
  explanationMd?: string | null;
  difficulty?: number;
  generatedBy?: string;
  fingerprint: string;
}

export interface QuestionRow {
  id: string;
  atom_id: string;
  stage: number;
  question_type: string;
  stem: string;
  code_snippet: string | null;
  choices_json: string | null;
  correct_answer: string;
  hint: string | null;
  rubric_json: string;
  explanation_md: string | null;
  difficulty: number;
  fingerprint: string;
  times_served: number;
  times_correct: number;
  generated_by: string;
  created_at: string;
}

export function questionRowToQuestion(row: QuestionRow): Question {
  return {
    id: row.id,
    atomId: row.atom_id,
    stage: row.stage as 1 | 2 | 3 | 4,
    type: row.question_type as QuestionType,
    stem: row.stem,
    codeSnippet: row.code_snippet,
    choices: parseJson<QuestionChoice[] | null>(row.choices_json, null),
    correctAnswer: row.correct_answer,
    hint: row.hint,
    rubric: parseJson<string[]>(row.rubric_json, []),
    explanationMd: row.explanation_md,
    difficulty: row.difficulty,
    generatedBy: row.generated_by,
  };
}

export function insertQuestion(input: QuestionInput): Question {
  const db = getDb();
  const existing = db
    .query('SELECT * FROM questions WHERE fingerprint = ?')
    .get(input.fingerprint) as QuestionRow | null;
  if (existing) return questionRowToQuestion(existing);
  const id = newId('q');
  db.query(
    `INSERT INTO questions (
      id, atom_id, stage, question_type, stem, code_snippet, choices_json, correct_answer,
      hint, rubric_json, explanation_md, difficulty, fingerprint, generated_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.atomId,
    input.stage,
    input.type,
    input.stem,
    input.codeSnippet ?? null,
    input.choices ? JSON.stringify(input.choices) : null,
    input.correctAnswer,
    input.hint ?? null,
    JSON.stringify(input.rubric ?? []),
    input.explanationMd ?? null,
    input.difficulty ?? 3,
    input.fingerprint,
    input.generatedBy ?? 'template',
    nowIso()
  );
  const created = getQuestion(id);
  if (!created) throw new Error('문제를 저장하지 못했어요.');
  return created;
}

export function getQuestion(id: string): Question | null {
  const row = getDb().query('SELECT * FROM questions WHERE id = ?').get(id) as QuestionRow | null;
  return row ? questionRowToQuestion(row) : null;
}

export function getQuestionsForAtom(atomId: string, stage: number, limit = 8): Question[] {
  const rows = getDb()
    .query(
      'SELECT * FROM questions WHERE atom_id = ? AND stage = ? ORDER BY times_served ASC, created_at ASC LIMIT ?'
    )
    .all(atomId, stage, limit) as QuestionRow[];
  return rows.map(questionRowToQuestion);
}

export function countQuestionsForAtom(atomId: string): number {
  const row = getDb()
    .query('SELECT COUNT(*) AS count FROM questions WHERE atom_id = ?')
    .get(atomId) as { count: number };
  return Number(row.count);
}

export function listRecentStems(atomId: string, limit = 6): string[] {
  const rows = getDb()
    .query('SELECT stem FROM questions WHERE atom_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(atomId, limit) as { stem: string }[];
  return rows.map((row) => row.stem);
}

export function recordServed(questionId: string): void {
  getDb()
    .query('UPDATE questions SET times_served = times_served + 1 WHERE id = ?')
    .run(questionId);
}

export function recordResult(questionId: string, correct: boolean): void {
  getDb()
    .query('UPDATE questions SET times_correct = times_correct + ? WHERE id = ?')
    .run(correct ? 1 : 0, questionId);
}

export function countAllQuestions(): number {
  const row = getDb().query('SELECT COUNT(*) AS count FROM questions').get() as { count: number };
  return Number(row.count);
}
