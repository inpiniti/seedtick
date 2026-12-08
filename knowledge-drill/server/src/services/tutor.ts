import type { Question, TutorMessage, TutorSession } from '@shared/types';
import { type AtomInput, getAtomDetail } from '../db/atoms.ts';
import { getDb, newId, nowIso, parseJson } from '../db/index.ts';
import { addMisconception, getReviewState, upsertReviewState } from '../db/reviews.ts';
import { getLearningSettings } from '../db/settings.ts';
import { getProvider, llmAvailable } from '../llm/index.ts';
import { type GradeResult, gradeAnswer } from '../quiz/grader.ts';
import { atomInputFromDetail, ensureQuestionsForStageAsync } from '../quiz/service.ts';
import { truncate } from '../quiz/text.ts';
import { scheduleIntraSession } from '../srs/fsrs.ts';

export type TutorGear = 'analogy' | 'trace' | 'compare' | 'prereq' | 'free';

interface TutorRow {
  id: string;
  atom_id: string;
  review_log_id: string | null;
  question_id: string | null;
  fsm_state: string;
  messages_json: string;
  micro_check_json: string | null;
  original_answer: string | null;
  resolved: number;
  created_at: string;
  resolved_at: string | null;
}

export interface TutorSessionView extends TutorSession {
  originalAnswer: string;
  atomDetail: ReturnType<typeof getAtomDetail>;
}

export interface MicroCheckView {
  question: {
    id: string;
    stem: string;
    type: string;
    stage: number;
    codeSnippet: string | null;
    choices: { key: string; text: string; distractorReason?: string | null }[] | null;
    hint: string | null;
  };
  passed: boolean | null;
  attempts: number;
}

interface StoredMicroCheck {
  question: Question;
  passed: boolean | null;
  attempts: number;
}

function message(role: TutorMessage['role'], content: string, gear?: string | null): TutorMessage {
  return { role, content, gear: gear ?? null, createdAt: nowIso() };
}

export function createTutorSession(input: {
  atomId: string;
  reviewLogId: string;
  questionId: string;
  originalAnswer: string;
  grade: GradeResult;
}): TutorSessionView {
  const detail = getAtomDetail(input.atomId);
  if (!detail) throw new Error('지식 카드를 찾지 못했어요.');
  const id = newId('tutor');
  const criteriaLines = input.grade.criteriaResults
    .map((criterion) => {
      const mark =
        criterion.status === 'met'
          ? '✅'
          : criterion.status === 'partial'
            ? '🟡'
            : criterion.status === 'wrong'
              ? '❌'
              : '⚠️';
      return `- ${mark} ${criterion.criterion} — ${criterion.evidence}`;
    })
    .join('\n');
  const misconceptionLine =
    input.grade.detectedMisconceptions.length > 0
      ? `\n\n**발견된 혼동 지점**\n${input.grade.detectedMisconceptions
          .map((item) => `- ${item}`)
          .join('\n')}`
      : '';
  const content = [
    `**진단부터 할게요.** ${input.grade.feedbackTitle}`,
    '',
    criteriaLines || '핵심 개념과 내부 동작을 단계별로 다시 짚어 볼게요.',
    misconceptionLine,
    '',
    `한 줄 핵심: ${detail.elevatorPitch}`,
    '',
    '이제 “왜 그렇게 되는지”를 순서대로 설명할게요. 이해되지 않는 부분은 바로 질문해 주세요. 아래 기어를 눌러도 됩니다.',
  ].join('\n');
  const messages = [message('assistant', content)];
  getDb()
    .query(
      `INSERT INTO tutor_sessions(id, atom_id, review_log_id, question_id, fsm_state, messages_json, micro_check_json, original_answer, resolved, created_at)
     VALUES (?, ?, ?, ?, 'EXPLAIN', ?, NULL, ?, 0, ?)`
    )
    .run(
      id,
      input.atomId,
      input.reviewLogId,
      input.questionId,
      JSON.stringify(messages),
      input.originalAnswer,
      nowIso()
    );
  const session = getTutorSession(id);
  if (!session) throw new Error('튜터 세션을 만들지 못했어요.');
  return session;
}

function rowToSession(row: TutorRow): TutorSessionView {
  const detail = getAtomDetail(row.atom_id);
  return {
    id: row.id,
    atomId: row.atom_id,
    atomTitle: detail?.title ?? row.atom_id,
    fsmState: row.fsm_state as TutorSession['fsmState'],
    messages: parseJson<TutorMessage[]>(row.messages_json, []),
    microCheck: parseMicroCheck(row.micro_check_json),
    resolved: Boolean(row.resolved),
    createdAt: row.created_at,
    originalAnswer: row.original_answer ?? '',
    atomDetail: detail,
  };
}

function parseMicroCheck(json: string | null): TutorSession['microCheck'] {
  if (!json) return null;
  const stored = parseJson<StoredMicroCheck | null>(json, null);
  if (!stored?.question) return null;
  return {
    question: stored.question,
    passed: stored.passed,
    attempts: stored.attempts,
  };
}

export function getTutorSession(id: string): TutorSessionView | null {
  const row = getDb().query('SELECT * FROM tutor_sessions WHERE id = ?').get(id) as TutorRow | null;
  return row ? rowToSession(row) : null;
}

export function getLatestTutorSession(atomId?: string): TutorSessionView | null {
  const row = atomId
    ? (getDb()
        .query('SELECT * FROM tutor_sessions WHERE atom_id = ? ORDER BY created_at DESC LIMIT 1')
        .get(atomId) as TutorRow | null)
    : (getDb()
        .query('SELECT * FROM tutor_sessions ORDER BY created_at DESC LIMIT 1')
        .get() as TutorRow | null);
  return row ? rowToSession(row) : null;
}

function saveMessages(
  id: string,
  messages: TutorMessage[],
  fsmState: string,
  patch?: Partial<TutorRow>
): void {
  const current = getDb()
    .query('SELECT * FROM tutor_sessions WHERE id = ?')
    .get(id) as TutorRow | null;
  if (!current) return;
  getDb()
    .query(
      `UPDATE tutor_sessions SET messages_json = ?, fsm_state = ?, micro_check_json = ?, resolved = ?,
      resolved_at = ? WHERE id = ?`
    )
    .run(
      JSON.stringify(messages),
      fsmState,
      patch?.micro_check_json === undefined ? current.micro_check_json : patch.micro_check_json,
      patch?.resolved === undefined ? current.resolved : patch.resolved,
      patch?.resolved_at === undefined ? current.resolved_at : patch.resolved_at,
      id
    );
}

function fallbackReply(atom: AtomInput, gear: TutorGear, userMessage: string): string {
  if (gear === 'trace') {
    return [
      '**한 단계씩 추적해 볼게요.**',
      '',
      atom.mechanismMd || atom.elevatorPitch,
      '',
      '어느 단계에서 연결이 끊기는지 알려 주세요. 그 지점만 더 잘게 쪼개서 설명할게요.',
    ].join('\n');
  }
  if (gear === 'compare') {
    return [
      '**헷갈리는 개념과 비교해 볼게요.**',
      '',
      atom.comparisonMd ||
        `이 카드에는 비교표가 아직 없어요. 핵심은 “${atom.elevatorPitch}”입니다.`,
      '',
      '비교 기준을 정의·동작·비용·실패 모드로 나눠 보면 차이가 더 선명해져요.',
    ].join('\n');
  }
  if (gear === 'prereq') {
    const detail = getAtomDetail(atom.id ?? '');
    const prerequisites = detail?.prerequisites ?? [];
    if (prerequisites.length === 0) {
      return `**선수 개념부터 짚어 볼게요.**\n\n이 카드에 등록된 선수 개념은 아직 없어요. 대신 한 줄 정의부터 다시 붙여 볼게요.\n\n> ${atom.elevatorPitch}\n\n이 문장에서 가장 낯선 단어가 무엇인가요?`;
    }
    return [
      '**선수 개념부터 짚어 볼게요.**',
      '',
      ...prerequisites.map(
        (item) =>
          `- **${item.title}** — 현재 기억력 ${item.retrievability == null ? '아직 학습 전' : `${Math.round(item.retrievability * 100)}%`}`
      ),
      '',
      '이 중 가장 약한 개념을 먼저 3분만 복습하면 지금 카드가 훨씬 쉽게 붙어요.',
    ].join('\n');
  }
  if (gear === 'analogy') {
    return [
      '**비유로 풀어 볼게요.**',
      '',
      `${atom.elevatorPitch}`,
      '',
      `이걸 일상에 비유하면, “${truncate(atom.whyNeeded || atom.elevatorPitch, 180)}” 상황에서 필요한 안전장치와 비슷해요.`,
      '',
      '비유가 실제 동작과 어긋나는 지점이 궁금하면 말해 주세요. 거기서부터 정확히 맞춰 볼게요.',
    ].join('\n');
  }
  return [
    `“${truncate(userMessage, 120)}”에 대해 카드 내용 안에서 짚어 볼게요.`,
    '',
    `**핵심 정의**: ${atom.elevatorPitch}`,
    '',
    `**내부 동작**: ${truncate(atom.mechanismMd ?? '', 700) || '카드에 메커니즘 설명이 아직 부족해요.'}`,
    '',
    'LLM을 연결하면 이 질문에 더 맞춤형으로 답할 수 있어요. 지금은 카드의 근거 범위에서 답했어요. 어느 부분을 더 파고들까요?',
  ].join('\n');
}

export async function sendTutorMessage(
  sessionId: string,
  input: { message?: string; gear?: TutorGear }
): Promise<TutorSessionView> {
  const session = getTutorSession(sessionId);
  if (!session) throw new Error('튜터 세션을 찾지 못했어요.');
  const detail = session.atomDetail;
  if (!detail) throw new Error('지식 카드를 찾지 못했어요.');
  const atom: AtomInput = {
    id: detail.id,
    title: detail.title,
    englishTerm: detail.englishTerm,
    domain: detail.domain,
    subdomain: detail.subdomain,
    difficulty: detail.difficulty,
    frequency: detail.frequency,
    elevatorPitch: detail.elevatorPitch,
    whyNeeded: detail.whyNeeded,
    mechanismMd: detail.mechanismMd,
    comparisonMd: detail.comparisonMd,
    codeExampleMd: detail.codeExampleMd,
    misconceptions: detail.misconceptions,
    edgeCasesMd: detail.edgeCasesMd,
    rubric: detail.rubric,
    sources: detail.sources,
    tags: detail.tags,
    quality: detail.quality,
    language: detail.language,
  };
  const gear = input.gear ?? 'free';
  const userText =
    gear === 'analogy'
      ? '더 쉬운 비유로 설명해 줘'
      : gear === 'trace'
        ? '코드/동작을 한 줄씩 추적해서 보여줘'
        : gear === 'compare'
          ? '헷갈리는 개념과 표로 비교해 줘'
          : gear === 'prereq'
            ? '선수 개념부터 먼저 짚어 줘'
            : (input.message ?? '').trim();
  if (!userText) throw new Error('질문이나 기어를 선택해 주세요.');

  let reply: string;
  if (llmAvailable()) {
    const provider = getProvider();
    if (!provider) {
      reply = fallbackReply(atom, gear, userText);
    } else {
      try {
        const history = session.messages.slice(-8).map((item) => ({
          role: item.role,
          content: item.content,
        }));
        const result = await provider.complete(
          [
            {
              role: 'system',
              content: [
                '당신은 CS·프로그래밍 개념을 1:1로 교정하는 소크라테스식 시니어 엔지니어 튜터입니다.',
                '반드시 아래 지식 카드의 사실 범위 안에서만 설명하고, 모르는 내용은 지어내지 마세요.',
                '한국어 해요체로 따뜻하고 명료하게, 한 턴에 3~4문단 + 필요하면 짧은 코드/표로 답하세요.',
                '사용자가 틀린 부분은 구체적으로 반박하고, 맞게 말한 부분은 인정해 주세요.',
                '마지막에는 이해를 확인하는 짧은 질문 1개를 던지세요.',
                '',
                `# 지식 카드: ${detail.title}`,
                `정의: ${detail.elevatorPitch}`,
                `왜 필요: ${detail.whyNeeded}`,
                `내부 동작: ${truncate(detail.mechanismMd, 2400)}`,
                `비교: ${truncate(detail.comparisonMd ?? '', 1000)}`,
                `오개념: ${JSON.stringify(detail.misconceptions)}`,
                `루브릭: ${JSON.stringify(detail.rubric)}`,
                '',
                '# 사용자의 원래 답안',
                session.originalAnswer,
              ].join('\n'),
            },
            ...history,
            { role: 'user', content: userText },
          ],
          { tier: 'smart', temperature: 0.35, maxTokens: 1400 }
        );
        reply = result.content.trim();
      } catch {
        reply = fallbackReply(atom, gear, userText);
      }
    }
  } else {
    reply = fallbackReply(atom, gear, userText);
  }

  const messages = [
    ...session.messages,
    message('user', userText, gear === 'free' ? null : gear),
    message('assistant', reply),
  ];
  saveMessages(sessionId, messages, 'INTERACTIVE_QA');
  const updated = getTutorSession(sessionId);
  if (!updated) throw new Error('튜터 세션을 불러오지 못했어요.');
  return updated;
}

async function generateMicroCheck(session: TutorSessionView): Promise<StoredMicroCheck> {
  const settings = getLearningSettings();
  const original = session.microCheck?.question;
  const stages: (1 | 2 | 3)[] = [2, 3, 1];
  for (const stage of stages) {
    const questions = await ensureQuestionsForStageAsync(session.atomId, stage, { settings });
    const candidate = questions.find((question) => question.id !== session.microCheck?.question.id);
    if (candidate) {
      return { question: candidate, passed: null, attempts: 0 };
    }
  }
  if (original) return { question: original, passed: null, attempts: 0 };
  throw new Error('확인 문제를 만들지 못했어요. 잠시 후 다시 시도해 주세요.');
}

function toMicroCheckView(stored: StoredMicroCheck): MicroCheckView {
  const question = stored.question;
  return {
    question: {
      id: question.id,
      stem: question.stem,
      type: question.type,
      stage: question.stage,
      codeSnippet: question.codeSnippet ?? null,
      choices: question.choices ?? null,
      hint: question.hint ?? null,
    },
    passed: stored.passed,
    attempts: stored.attempts,
  };
}

export async function getMicroCheck(sessionId: string): Promise<MicroCheckView> {
  const session = getTutorSession(sessionId);
  if (!session) throw new Error('튜터 세션을 찾지 못했어요.');
  if (session.microCheck) {
    const stored: StoredMicroCheck = {
      question: session.microCheck.question,
      passed: session.microCheck.passed,
      attempts: session.microCheck.attempts,
    };
    return toMicroCheckView(stored);
  }
  const stored = await generateMicroCheck(session);
  saveMessages(sessionId, session.messages, 'MICRO_CHECK', {
    micro_check_json: JSON.stringify(stored),
  });
  return toMicroCheckView(stored);
}

export interface MicroCheckResult {
  passed: boolean;
  scorePercent: number | null;
  feedbackMd: string;
  attempts: number;
  nextDueAt: string | null;
  session: TutorSessionView;
}

export async function submitMicroCheck(
  sessionId: string,
  answer: string
): Promise<MicroCheckResult> {
  const session = getTutorSession(sessionId);
  if (!session) throw new Error('튜터 세션을 찾지 못했어요.');
  if (!session.microCheck) await getMicroCheck(sessionId);
  const refreshed = getTutorSession(sessionId);
  if (!refreshed?.microCheck) throw new Error('확인 문제를 불러오지 못했어요.');
  const stored: StoredMicroCheck = {
    question: refreshed.microCheck.question,
    passed: refreshed.microCheck.passed,
    attempts: refreshed.microCheck.attempts,
  };
  const atom = atomInputFromDetail(refreshed.atomId);
  if (!atom || !stored.question) throw new Error('확인 문제를 찾지 못했어요.');
  const grade = await gradeAnswer(atom, stored.question, answer);
  const attempts = stored.attempts + 1;
  let nextDueAt: string | null = null;
  let messages = [...refreshed.messages, message('user', answer, 'micro-check')];

  if (grade.correct) {
    const settings = getLearningSettings();
    const state = getReviewState(refreshed.atomId);
    if (state) {
      const scheduled = scheduleIntraSession(
        state,
        stored.question.id,
        settings.sessionRecheckMinutes
      );
      upsertReviewState(scheduled);
      nextDueAt = scheduled.intra_session_due_at;
    }
    messages = [
      ...messages,
      message(
        'assistant',
        [
          '🎉 **정확해요. 이제 내 머릿속에 자리 잡았어요.**',
          '',
          grade.feedbackMd,
          '',
          `약 ${settings.sessionRecheckMinutes}분 뒤와 내일 한 번 더 확인할게요.`,
        ].join('\n')
      ),
    ];
    const updatedStored: StoredMicroCheck = { question: stored.question, passed: true, attempts };
    saveMessages(sessionId, messages, 'CONSOLIDATE', {
      micro_check_json: JSON.stringify(updatedStored),
      resolved: 1,
      resolved_at: nowIso(),
    });
  } else {
    for (const misconception of grade.detectedMisconceptions) {
      addMisconception(refreshed.atomId, misconception);
    }
    messages = [
      ...messages,
      message(
        'assistant',
        [
          '아직 한 연결고리가 덜 붙었어요. 괜찮아요, 그 부분만 다시 볼게요.',
          '',
          grade.feedbackMd,
          '',
          '어느 단계가 가장 헷갈렸는지 말해 주면 그 지점부터 다시 쪼개서 설명할게요.',
        ].join('\n')
      ),
    ];
    const updatedStored: StoredMicroCheck = { question: stored.question, passed: false, attempts };
    saveMessages(sessionId, messages, 'INTERACTIVE_QA', {
      micro_check_json: JSON.stringify(updatedStored),
    });
  }

  const updatedSession = getTutorSession(sessionId);
  if (!updatedSession) throw new Error('튜터 세션을 불러오지 못했어요.');

  return {
    passed: grade.correct,
    scorePercent: grade.scorePercent,
    feedbackMd: grade.feedbackMd,
    attempts,
    nextDueAt,
    session: updatedSession,
  };
}
