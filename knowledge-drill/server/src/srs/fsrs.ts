import type { FsrsRating } from '@shared/types';
import type { LearningSettings } from '@shared/types';
import { type Card, type Grade, Rating, State, createEmptyCard, fsrs } from 'ts-fsrs';
import type { ReviewStateRow } from '../db/atoms.ts';
import { getDb, nowIso } from '../db/index.ts';

export interface ScheduleInput {
  atomId: string;
  state: ReviewStateRow | null;
  rating: FsrsRating;
  settings: LearningSettings;
  now?: Date;
}

export interface ScheduleResult {
  state: ReviewStateRow;
  intervalDays: number;
  dueAt: string;
}

function makeScheduler(settings: LearningSettings) {
  return fsrs({
    request_retention: settings.targetRetention,
    maximum_interval: 36500,
    enable_fuzz: true,
    enable_short_term: true,
    learning_steps: ['1m', '10m'],
    relearning_steps: ['10m'],
  });
}

function deserializeCard(json: string | null, now: Date): Card {
  if (!json) return createEmptyCard(now);
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>;
    return {
      ...(parsed as unknown as Card),
      due: new Date(String(parsed.due)),
      last_review: parsed.last_review ? new Date(String(parsed.last_review)) : undefined,
    };
  } catch {
    return createEmptyCard(now);
  }
}

function serializeCard(card: Card): string {
  return JSON.stringify({
    ...card,
    due: card.due.toISOString(),
    last_review: card.last_review?.toISOString(),
  });
}

function countRecentMistakes(atomId: string, limit = 4): number {
  const row = getDb()
    .query(
      `SELECT COUNT(*) AS count FROM (
         SELECT is_correct FROM review_logs WHERE atom_id = ? ORDER BY reviewed_at DESC LIMIT ?
       ) WHERE is_correct = 0`
    )
    .get(atomId, limit) as { count: number };
  return Number(row.count);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function scheduleReview(input: ScheduleInput): ScheduleResult {
  const now = input.now ?? new Date();
  const scheduler = makeScheduler(input.settings);
  const card = deserializeCard(input.state?.card_json ?? null, now);
  const result = scheduler.next(card, now, input.rating as Grade);
  const nextCard = result.card;

  const previousStage = input.state?.mastery_stage ?? 1;
  const previousStreak = input.state?.stage_streak ?? 0;
  let stage = previousStage;
  let streak = previousStreak;
  const correct = input.rating >= 3;

  if (correct) {
    streak += 1;
    if (input.settings.autoAdvanceStage && stage < 4) {
      if (input.rating === 4 || streak >= 2) {
        stage += 1;
        streak = 0;
      }
    }
  } else {
    stage = Math.max(1, stage - 1);
    streak = 0;
  }

  const lapses = Math.max(
    nextCard.lapses,
    (input.state?.lapses ?? 0) + (input.rating === 1 ? 1 : 0)
  );
  const recentMistakes = countRecentMistakes(input.atomId, 4) + (input.rating === 1 ? 1 : 0);
  const isLeech = lapses >= 3 || recentMistakes >= 2;
  const isMastered = !isLeech && stage >= 4 && nextCard.stability >= 180;

  let due = nextCard.due;
  if (input.rating === 1) {
    due = addDays(now, 1);
    due = new Date(due.getTime() + Math.floor(Math.random() * 20) * 60_000);
  }

  const state: ReviewStateRow = {
    atom_id: input.atomId,
    fsrs_state: nextCard.state,
    difficulty: nextCard.difficulty,
    stability: nextCard.stability,
    elapsed_days: nextCard.elapsed_days,
    scheduled_days: nextCard.scheduled_days,
    reps: nextCard.reps,
    lapses,
    mastery_stage: stage,
    stage_streak: streak,
    is_leech: isLeech ? 1 : 0,
    is_mastered: isMastered ? 1 : 0,
    is_suspended: input.state?.is_suspended ?? 0,
    due_at: due.toISOString(),
    last_review_at: now.toISOString(),
    intra_session_due_at: input.state?.intra_session_due_at ?? null,
    intra_session_question_id: input.state?.intra_session_question_id ?? null,
    card_json: serializeCard(nextCard),
    updated_at: nowIso(),
  };
  return { state, intervalDays: nextCard.scheduled_days, dueAt: due.toISOString() };
}

export function forceMastered(state: ReviewStateRow): ReviewStateRow {
  return {
    ...state,
    is_mastered: 1,
    is_leech: 0,
    mastery_stage: 4,
    due_at: addDays(new Date(), 180).toISOString(),
    updated_at: nowIso(),
  };
}

export function scheduleIntraSession(
  state: ReviewStateRow,
  questionId: string,
  minutes: number
): ReviewStateRow {
  return {
    ...state,
    intra_session_due_at: new Date(Date.now() + minutes * 60_000).toISOString(),
    intra_session_question_id: questionId,
    updated_at: nowIso(),
  };
}

export function clearIntraSession(state: ReviewStateRow): ReviewStateRow {
  return {
    ...state,
    intra_session_due_at: null,
    intra_session_question_id: null,
    updated_at: nowIso(),
  };
}

export function stateToCard(state: ReviewStateRow | null): Card {
  return deserializeCard(state?.card_json ?? null, new Date());
}

export function previewIntervals(
  state: ReviewStateRow | null,
  settings: LearningSettings
): Record<FsrsRating, string> {
  const scheduler = makeScheduler(settings);
  const card = deserializeCard(state?.card_json ?? null, new Date());
  const preview = scheduler.repeat(card, new Date());
  const pick = (rating: Grade) => preview[rating].card.due.toISOString();
  return {
    1: pick(Rating.Again),
    2: pick(Rating.Hard),
    3: pick(Rating.Good),
    4: pick(Rating.Easy),
  };
}

export const FSRS_STATE_LABEL: Record<number, string> = {
  [State.New]: 'New',
  [State.Learning]: 'Learning',
  [State.Review]: 'Review',
  [State.Relearning]: 'Relearning',
};

export interface RatingInput {
  correct: boolean;
  questionType: string;
  responseMs: number;
  usedHint: boolean;
  didNotKnow: boolean;
  selfReportedGuess?: boolean;
  scorePercent: number | null;
}

export function deriveRating(input: RatingInput): FsrsRating {
  if (
    input.didNotKnow ||
    input.selfReportedGuess ||
    !input.correct ||
    (input.scorePercent != null && input.scorePercent < 60)
  ) {
    return 1;
  }
  if (input.usedHint || input.responseMs > 25_000) return 2;
  if (input.scorePercent != null) {
    if (input.scorePercent >= 95) return 4;
    if (input.scorePercent >= 80) return 3;
    return 2;
  }
  if (input.responseMs < 6_000) return 4;
  return 3;
}
