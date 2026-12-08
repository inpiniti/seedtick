import type { QuestionChoice, QuestionType } from '@shared/types';
import type { AtomInput } from '../db/atoms.ts';
import { listRandomAtomsForDistractors } from '../db/atoms.ts';
import { shortHash } from '../domain/taxonomy.ts';
import { firstParagraph, keywords, stripMarkdown, truncate } from './text.ts';

export interface GeneratedQuestion {
  stage: 1 | 2 | 3 | 4;
  type: QuestionType;
  stem: string;
  codeSnippet?: string | null;
  choices?: QuestionChoice[] | null;
  correctAnswer: string;
  hint?: string | null;
  rubric: string[];
  explanationMd?: string | null;
  fingerprint: string;
}

function fingerprint(atomId: string, stage: number, type: string, stem: string): string {
  return `${atomId}:${stage}:${type}:${shortHash(stem, 12)}`;
}

function seededShuffle<T>(items: T[], seed: string): T[] {
  const result = [...items];
  let value = Number.parseInt(shortHash(seed, 8), 36) || 1;
  for (let index = result.length - 1; index > 0; index -= 1) {
    value = (value * 1103515245 + 12345) & 0x7fffffff;
    const target = value % (index + 1);
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result;
}

function makeChoices(
  correctText: string,
  distractors: { text: string; reason: string }[],
  seed: string
): { choices: QuestionChoice[]; correctKey: string } {
  const all = [
    { text: correctText, reason: null as string | null, correct: true },
    ...distractors.map((distractor) => ({
      text: distractor.text,
      reason: distractor.reason,
      correct: false,
    })),
  ];
  const shuffled = seededShuffle(all, seed);
  const choices = shuffled.map((choice, index) => ({
    key: String(index + 1),
    text: truncate(choice.text, 240),
    distractorReason: choice.reason,
  }));
  const correctIndex = shuffled.findIndex((choice) => choice.correct);
  return { choices, correctKey: String(correctIndex + 1) };
}

function fallbackDistractors(
  atom: AtomInput,
  count: number,
  excludeTexts: string[] = []
): { text: string; reason: string }[] {
  const pool = listRandomAtomsForDistractors(atom.domain, atom.id ?? '', 16)
    .filter((candidate) => !excludeTexts.includes(candidate.title))
    .filter((candidate) => candidate.title !== atom.title);
  const result: { text: string; reason: string }[] = [];
  for (const candidate of pool) {
    if (result.length >= count) break;
    if (result.some((item) => item.text === candidate.title)) continue;
    result.push({
      text: candidate.title,
      reason: '다른 개념의 이름이에요. 정의와 메커니즘을 다시 구분해 보세요.',
    });
  }
  const generic = [
    '해당 개념은 항상 비동기적으로만 동작한다',
    '해당 개념은 메모리를 전혀 사용하지 않는다',
    '해당 개념은 컴파일 타임에만 결정된다',
    '해당 개념은 모든 언어에서 동일하게 동작한다',
  ];
  for (const text of generic) {
    if (result.length >= count) break;
    if (!result.some((item) => item.text === text)) {
      result.push({ text, reason: '핵심 메커니즘과 무관한 일반화된 함정이에요.' });
    }
  }
  return result.slice(0, count);
}

export function buildConceptMcq(atom: AtomInput): GeneratedQuestion {
  const correctText = atom.title;
  const candidates = (atom.misconceptions ?? []).map((misconception) => ({
    text: misconception.wrong,
    reason: misconception.whyConfusing || '이 개념에서 자주 나오는 대표 오개념이에요.',
  }));
  const distractors = [
    ...candidates.slice(0, 4),
    ...fallbackDistractors(atom, Math.max(0, 4 - candidates.length), [correctText]),
  ].slice(0, 4);
  const stem = `다음 설명에 해당하는 개념으로 가장 알맞은 것은?\n\n“${truncate(
    firstParagraph(atom.elevatorPitch || atom.mechanismMd || '', 300),
    260
  )}”`;
  const { choices, correctKey } = makeChoices(correctText, distractors, `${atom.id}-concept`);
  return {
    stage: 1,
    type: 'mcq5',
    stem,
    choices,
    correctAnswer: correctKey,
    hint: `키워드: ${keywords(`${atom.title} ${atom.englishTerm ?? ''} ${atom.tags?.join(' ') ?? ''}`, 4).join(', ')}`,
    rubric: atom.rubric ?? [],
    explanationMd: `**${atom.title}** — ${atom.elevatorPitch}`,
    fingerprint: fingerprint(atom.id ?? atom.title, 1, 'mcq5-concept', stem),
  };
}

export function buildStatementMcq(atom: AtomInput): GeneratedQuestion | null {
  const misconceptions = atom.misconceptions ?? [];
  if (misconceptions.length === 0) return null;
  const correctText = atom.elevatorPitch;
  const distractors = misconceptions.slice(0, 4).map((misconception) => ({
    text: misconception.wrong,
    reason: misconception.whyConfusing || `실제로는 ${truncate(misconception.actual, 120)}`,
  }));
  const filled = [
    ...distractors,
    ...fallbackDistractors(atom, Math.max(0, 4 - distractors.length), [correctText]),
  ].slice(0, 4);
  const { choices, correctKey } = makeChoices(correctText, filled, `${atom.id}-statement`);
  const stem = `‘${atom.title}’에 대한 설명으로 옳은 것은?`;
  return {
    stage: 1,
    type: 'mcq5',
    stem,
    choices,
    correctAnswer: correctKey,
    hint: `“왜 필요한가”와 “내부 동작”을 떠올려 보세요. ${atom.englishTerm ? `영어로는 ${atom.englishTerm}.` : ''}`,
    rubric: atom.rubric ?? [],
    explanationMd: `**정답** — ${atom.elevatorPitch}\n\n${atom.whyNeeded ?? ''}`,
    fingerprint: fingerprint(atom.id ?? atom.title, 1, 'mcq5-statement', stem),
  };
}

export function buildShortQuestion(atom: AtomInput): GeneratedQuestion {
  const stem = `다음 설명이 가리키는 개념의 이름을 쓰세요.\n\n“${truncate(
    firstParagraph(atom.elevatorPitch || atom.mechanismMd || '', 260),
    230
  )}”`;
  return {
    stage: 2,
    type: 'short',
    stem,
    correctAnswer: atom.title,
    hint: `영어 표기는 “${atom.englishTerm || atom.title}”예요.`,
    rubric: [`정확한 개념명 또는 동의어(${atom.englishTerm || atom.title})를 인출했는가`],
    explanationMd: `정답은 **${atom.title}**${atom.englishTerm ? ` (${atom.englishTerm})` : ''}입니다.\n\n${atom.elevatorPitch}`,
    fingerprint: fingerprint(atom.id ?? atom.title, 2, 'short', stem),
  };
}

export function buildClozeQuestion(atom: AtomInput): GeneratedQuestion | null {
  const source = firstParagraph(atom.elevatorPitch || atom.mechanismMd || '', 320);
  const candidates = [atom.englishTerm, atom.title].filter(Boolean) as string[];
  for (const candidate of candidates) {
    if (candidate.length < 2) continue;
    const index = source.toLowerCase().indexOf(candidate.toLowerCase());
    if (index >= 0) {
      const before = source.slice(0, index);
      const after = source.slice(index + candidate.length);
      const stem = `빈칸에 들어갈 개념을 쓰세요.\n\n“${before}____${after}”`;
      return {
        stage: 2,
        type: 'cloze',
        stem,
        correctAnswer: candidate,
        hint: `정답은 ${candidate.length}글자 안팎의 핵심 용어예요.`,
        rubric: [`빈칸에 ${candidate}에 해당하는 용어를 넣었는가`],
        explanationMd: `정답은 **${candidate}**입니다. ${atom.elevatorPitch}`,
        fingerprint: fingerprint(atom.id ?? atom.title, 2, 'cloze', stem),
      };
    }
  }
  return null;
}

export function buildOpenEndedQuestion(atom: AtomInput): GeneratedQuestion {
  const stem = `‘${atom.title}’이 무엇이고 왜 필요한지, 내부에서 어떤 일이 일어나는지 **내 말로 3~5문장**으로 설명해 보세요.`;
  const rubric =
    (atom.rubric ?? []).length > 0
      ? (atom.rubric ?? [])
      : [
          `${atom.title}의 핵심 정의를 말했는가`,
          '왜 필요한지(문제 배경)를 설명했는가',
          '내부 동작 메커니즘을 순서대로 설명했는가',
        ];
  return {
    stage: 3,
    type: 'open_ended',
    stem,
    correctAnswer: atom.elevatorPitch,
    hint: '다음 뼈대를 채워 보세요: 정의 → 문제 배경 → 내부 동작 → 트레이드오프.',
    rubric,
    explanationMd: `**모범 답안**\n\n${atom.elevatorPitch}\n\n${stripMarkdown(atom.mechanismMd ?? '').slice(0, 900)}`,
    fingerprint: fingerprint(atom.id ?? atom.title, 3, 'open_ended', stem),
  };
}

export function buildScenarioQuestion(atom: AtomInput): GeneratedQuestion {
  const background =
    truncate(firstParagraph(atom.whyNeeded || atom.elevatorPitch, 240), 220) ||
    '실무에서 이 개념과 관련된 문제가 발생했습니다.';
  const stem = `시나리오: ${background}\n\n현재 상황에서 ‘${atom.title}’ 관점으로 **원인을 진단하고 해결 순서를 설계**해 보세요. (3~5문장)`;
  const rubric =
    (atom.rubric ?? []).length > 0
      ? (atom.rubric ?? [])
      : [
          `${atom.title}의 원리를 문제 상황에 정확히 연결했는가`,
          '원인과 결과를 구분해 진단했는가',
          '실행 가능한 해결 순서와 트레이드오프를 제시했는가',
        ];
  return {
    stage: 4,
    type: 'scenario',
    stem,
    correctAnswer: atom.elevatorPitch,
    hint: '정의를 외우기보다 “어떤 신호를 보고, 무엇을 먼저 확인하고, 어떤 대안을 비교할지”를 말해 보세요.',
    rubric,
    explanationMd: `**핵심 적용 포인트**\n\n${atom.elevatorPitch}\n\n${atom.comparisonMd ?? ''}`,
    fingerprint: fingerprint(atom.id ?? atom.title, 4, 'scenario', stem),
  };
}

export function buildTemplateQuestions(atom: AtomInput, stage?: number): GeneratedQuestion[] {
  const builders: Record<number, (() => GeneratedQuestion | null)[]> = {
    1: [() => buildConceptMcq(atom), () => buildStatementMcq(atom)],
    2: [() => buildShortQuestion(atom), () => buildClozeQuestion(atom)],
    3: [() => buildOpenEndedQuestion(atom)],
    4: [() => buildScenarioQuestion(atom)],
  };
  const stages = stage ? [stage] : [1, 2, 3, 4];
  const result: GeneratedQuestion[] = [];
  for (const currentStage of stages) {
    for (const builder of builders[currentStage] ?? []) {
      const question = builder();
      if (question) result.push(question);
    }
  }
  return result;
}
