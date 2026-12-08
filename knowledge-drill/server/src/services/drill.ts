import type {
  DrillMode,
  DrillNextRequest,
  DrillNextResponse,
  OverrideRequest,
  Question,
  SubmitRequest,
  SubmitResponse,
} from '@shared/types';
import { getAtom, getAtomDetail } from '../db/atoms.ts';
import { getQuestion, recordResult, recordServed } from '../db/questions.ts';
import {
  addMisconception,
  addReviewLog,
  getDueCounts,
  getReviewState,
  listDueAtoms,
  listIntraSessionDue,
  listLeeches,
  listNewAtoms,
  upsertReviewState,
} from '../db/reviews.ts';
import { getLearningSettings } from '../db/settings.ts';
import { gradeAnswer } from '../quiz/grader.ts';
import {
  atomInputFromDetail,
  ensureQuestionsForStageAsync,
  pickQuestion,
  stageForMode,
} from '../quiz/service.ts';
import { buildTemplateQuestions } from '../quiz/templates.ts';
import { clearIntraSession, deriveRating, forceMastered, scheduleReview } from '../srs/fsrs.ts';
import { createTutorSession } from './tutor.ts';

function formatCorrectAnswer(question: Question): string {
  if (question.type === 'mcq5' && question.choices) {
    const choice = question.choices.find((candidate) => candidate.key === question.correctAnswer);
    if (choice) return `${question.correctAnswer}번 — ${choice.text}`;
  }
  return question.correctAnswer;
}

function labelForMode(mode: DrillMode): string {
  if (mode === 'mcq-first') return '5지선다 중심';
  if (mode === 'interview') return '서술·시나리오 중심';
  return '자동 숙달 사다리';
}

async function buildResponse(
  atomId: string,
  options: { reason: string; preferredQuestionId?: string | null; mode: DrillMode }
): Promise<DrillNextResponse | null> {
  const detail = getAtomDetail(atomId);
  if (!detail) return null;
  const settings = getLearningSettings();
  let stage = stageForMode(detail.masteryStage, options.mode);
  let question: Question | null = null;

  if (options.preferredQuestionId) {
    const preferred = getQuestion(options.preferredQuestionId);
    if (preferred && preferred.atomId === atomId) {
      question = preferred;
      stage = preferred.stage;
    }
  }

  if (!question) {
    const questions = await ensureQuestionsForStageAsync(atomId, stage, { settings });
    question = pickQuestion(atomId, stage);
    if (!question) {
      const atom = atomInputFromDetail(atomId);
      if (atom) {
        const templates = buildTemplateQuestions(atom, stage);
        if (templates.length > 0) {
          const template = templates[0];
          question = {
            id: `fallback_${atomId}_${stage}`,
            atomId,
            stage: template.stage,
            type: template.type,
            stem: template.stem,
            codeSnippet: template.codeSnippet ?? null,
            choices: template.choices ?? null,
            correctAnswer: template.correctAnswer,
            hint: template.hint ?? null,
            rubric: template.rubric,
            explanationMd: template.explanationMd ?? null,
            difficulty: atom.difficulty ?? detail.difficulty,
            generatedBy: 'fallback',
          };
        }
      }
    }
    if (!question) return null;
  }

  recordServed(question.id);
  const stats = getDueCounts(detail.domain);
  return {
    caughtUp: false,
    reason: `${options.reason} · ${labelForMode(options.mode)}`,
    atom: {
      ...detail,
      masteryStage: detail.masteryStage,
    },
    atomDetail: detail,
    question,
    stats: {
      dueCount: stats.dueCount,
      leechCount: stats.leechCount,
      newCount: stats.newCount,
    },
  };
}

export async function nextDrill(request: DrillNextRequest): Promise<DrillNextResponse> {
  const settings = getLearningSettings();
  const mode = request.mode ?? settings.drillMode;
  const domain = request.domain;
  const stats = getDueCounts(domain);
  const base = {
    dueCount: stats.dueCount,
    leechCount: stats.leechCount,
    newCount: stats.newCount,
  };

  if (request.atomId) {
    const response = await buildResponse(request.atomId, {
      reason: '선택한 개념 집중 훈련',
      mode,
    });
    if (response) return response;
    return { caughtUp: true, reason: '선택한 개념을 찾지 못했어요.', stats: base };
  }

  if (request.clinicOnly) {
    const leeches = listLeeches(50, domain);
    for (const leech of leeches.slice(0, 3)) {
      const response = await buildResponse(leech.atom_id, {
        reason: `취약 개념 집중 교정 (${leech.lapses}회 오답)`,
        mode,
      });
      if (response) return response;
    }
    return {
      caughtUp: true,
      reason: '아직 취약 개념이 없어요. 일반 드릴로 기초를 쌓아 보세요.',
      stats: base,
    };
  }

  // 1) Same-session recheck after a tutor consolidation.
  const intra = listIntraSessionDue(20);
  for (const item of intra) {
    const atom = getAtom(item.atom_id);
    if (!atom) continue;
    if (domain && atom.domain !== domain) continue;
    const response = await buildResponse(item.atom_id, {
      reason: '10분 세션 재검증 — 방금 교정한 개념',
      preferredQuestionId: item.question_id,
      mode,
    });
    if (response) return response;
  }

  // 2) Leech interleaving.
  const leeches = listLeeches(50, domain);
  for (const leech of leeches.slice(0, 5)) {
    const response = await buildResponse(leech.atom_id, {
      reason: `취약 개념 우선 반복 (${leech.lapses}회 오답)`,
      mode,
    });
    if (response) return response;
  }

  // 3) Due reviews.
  const due = listDueAtoms(60, domain);
  if (due.length > 0) {
    const response = await buildResponse(due[0].atom_id, {
      reason: due[0].is_leech ? '취약 개념 기한 도래' : '복습 기한 도래 — 기억이 흐려지기 전에',
      mode,
    });
    if (response) return response;
  }

  // 4) New atoms, respecting the daily new limit loosely.
  const newLimit = Math.max(1, Math.min(settings.dailyNewLimit, 50));
  const newAtoms = listNewAtoms(newLimit, domain);
  if (newAtoms.length > 0) {
    const response = await buildResponse(newAtoms[0].id, {
      reason: '새 개념 시작 — 먼저 정의와 메커니즘을 붙여요',
      mode,
    });
    if (response) return response;
  }

  return {
    caughtUp: true,
    reason:
      stats.totalAtoms > 0
        ? '오늘 큐를 모두 비웠어요. 취약 클리닉이나 지식 백과에서 새 개념을 골라 보세요.'
        : '아직 지식 카드가 없어요. 설정에서 소스를 동기화하면 바로 훈련을 시작할 수 있어요.',
    stats: base,
  };
}

export async function submitAnswer(request: SubmitRequest): Promise<SubmitResponse> {
  const atom = atomInputFromDetail(request.atomId);
  const question = getQuestion(request.questionId);
  if (!atom || !question || question.atomId !== request.atomId) {
    throw new Error('문제를 찾지 못했어요. 새 문제를 다시 불러와 주세요.');
  }
  const settings = getLearningSettings();
  const grade = await gradeAnswer(atom, question, request.answer);
  const rating = deriveRating({
    correct: grade.correct,
    questionType: question.type,
    responseMs: request.responseMs,
    usedHint: request.usedHint ?? false,
    didNotKnow: request.didNotKnow ?? false,
    selfReportedGuess: request.selfReportedGuess,
    scorePercent: grade.scorePercent,
  });
  const previous = getReviewState(request.atomId);
  const scheduled = scheduleReview({
    atomId: request.atomId,
    state: previous,
    rating,
    settings,
  });
  if (previous?.intra_session_due_at && grade.correct) {
    scheduled.state = clearIntraSession(scheduled.state);
  }
  if (!grade.correct) {
    scheduled.state = clearIntraSession(scheduled.state);
  }
  upsertReviewState(scheduled.state);
  const logId = addReviewLog({
    atomId: request.atomId,
    questionId: question.id,
    stage: question.stage,
    userAnswer: request.answer,
    isCorrect: grade.correct,
    scorePercent: grade.scorePercent,
    rating,
    responseMs: request.responseMs,
    usedHint: request.usedHint ?? false,
    didNotKnow: request.didNotKnow ?? false,
    graderFeedback: {
      feedbackTitle: grade.feedbackTitle,
      feedbackMd: grade.feedbackMd,
      criteriaResults: grade.criteriaResults,
      detectedMisconceptions: grade.detectedMisconceptions,
      gradedBy: grade.gradedBy,
    },
  });
  recordResult(question.id, grade.correct);
  for (const misconception of grade.detectedMisconceptions) {
    addMisconception(request.atomId, misconception);
  }

  const needsRemediation =
    !grade.correct || (grade.scorePercent != null && grade.scorePercent < 80);
  let tutorSessionId: string | null = null;
  if (needsRemediation) {
    tutorSessionId = createTutorSession({
      atomId: request.atomId,
      reviewLogId: logId,
      questionId: question.id,
      originalAnswer: request.answer,
      grade,
    }).id;
  }

  const xpGained = grade.correct ? 8 + (atom.difficulty ?? 3) * 2 : 2;
  return {
    correct: grade.correct,
    scorePercent: grade.scorePercent,
    rating,
    feedbackTitle: grade.feedbackTitle,
    feedbackMd: grade.feedbackMd,
    correctAnswer: formatCorrectAnswer(question),
    explanationMd: grade.explanationMd,
    criteriaResults: grade.criteriaResults,
    detectedMisconceptions: grade.detectedMisconceptions,
    tutorSessionId,
    nextDueAt: scheduled.state.due_at,
    masteryStage: scheduled.state.mastery_stage,
    isLeech: Boolean(scheduled.state.is_leech),
    isMastered: Boolean(scheduled.state.is_mastered),
    xpGained,
  };
}

export function overrideCard(request: OverrideRequest): {
  ok: true;
  dueAt: string | null;
  suspended: boolean;
  mastered: boolean;
} {
  const settings = getLearningSettings();
  let state = getReviewState(request.atomId);
  if (!state) {
    const initial = scheduleReview({
      atomId: request.atomId,
      state: null,
      rating: 3,
      settings,
    });
    state = initial.state;
    upsertReviewState(state);
  }
  if (request.action === 'guess-again') {
    const scheduled = scheduleReview({
      atomId: request.atomId,
      state,
      rating: 1,
      settings,
    });
    upsertReviewState(scheduled.state);
    return {
      ok: true,
      dueAt: scheduled.state.due_at,
      suspended: Boolean(scheduled.state.is_suspended),
      mastered: Boolean(scheduled.state.is_mastered),
    };
  }
  if (request.action === 'easy-mastered') {
    const mastered = forceMastered(state);
    upsertReviewState(mastered);
    return { ok: true, dueAt: mastered.due_at, suspended: false, mastered: true };
  }
  if (request.action === 'suspend') {
    state = { ...state, is_suspended: 1 };
    upsertReviewState(state);
    return { ok: true, dueAt: state.due_at, suspended: true, mastered: Boolean(state.is_mastered) };
  }
  if (request.action === 'unsuspend') {
    state = { ...state, is_suspended: 0 };
    upsertReviewState(state);
    return {
      ok: true,
      dueAt: state.due_at,
      suspended: false,
      mastered: Boolean(state.is_mastered),
    };
  }
  const deferred = new Date(Date.now() + 86_400_000).toISOString();
  state = { ...state, due_at: deferred };
  upsertReviewState(state);
  return {
    ok: true,
    dueAt: deferred,
    suspended: Boolean(state.is_suspended),
    mastered: Boolean(state.is_mastered),
  };
}
