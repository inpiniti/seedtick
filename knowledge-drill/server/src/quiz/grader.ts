import type { CriterionResult, Question } from '@shared/types';
import { z } from 'zod';
import type { AtomInput } from '../db/atoms.ts';
import { getProvider, llmAvailable } from '../llm/index.ts';
import { answersMatch, keywords, normalizeAnswer, truncate } from './text.ts';

export interface GradeResult {
  correct: boolean;
  scorePercent: number | null;
  criteriaResults: CriterionResult[];
  detectedMisconceptions: string[];
  feedbackTitle: string;
  feedbackMd: string;
  correctAnswer: string;
  explanationMd: string | null;
  gradedBy: 'rule' | 'llm';
}

const llmGradeSchema = z.object({
  overallVerdict: z.enum(['correct', 'partial', 'incorrect']),
  scorePercent: z.number().min(0).max(100),
  criteriaResults: z.array(
    z.object({
      criterion: z.string(),
      status: z.enum(['met', 'partial', 'missing', 'wrong']),
      evidence: z.string(),
    })
  ),
  detectedMisconceptions: z.array(z.string()).default([]),
  feedbackMd: z.string(),
});

function titleForScore(score: number): string {
  if (score >= 92) return '정확해요, 핵심을 완벽하게 짚었어요';
  if (score >= 78) return '핵심은 잡았어요, 한두 군데만 다듬으면 돼요';
  if (score >= 60) return '절반은 맞았어요, 빠진 연결고리를 짚어볼게요';
  return '핵심 연결고리가 아직 안 붙었어요, 같이 천천히 볼게요';
}

function localCriteria(
  answer: string,
  rubric: string[]
): { criteria: CriterionResult[]; score: number } {
  const normalized = normalizeAnswer(answer);
  const criteria = rubric.map((criterion) => {
    const tokens = keywords(criterion, 8);
    const hits = tokens.filter((token) => normalized.includes(normalizeAnswer(token)));
    const ratio = tokens.length === 0 ? 0 : hits.length / Math.min(tokens.length, 5);
    const status: CriterionResult['status'] =
      ratio >= 0.45 ? 'met' : ratio >= 0.2 ? 'partial' : 'missing';
    return {
      criterion,
      status,
      evidence:
        status === 'met'
          ? `핵심 키워드(${hits.slice(0, 3).join(', ')})를 포함해 설명했어요.`
          : status === 'partial'
            ? `일부만 언급했어요. ${tokens
                .filter((token) => !hits.includes(token))
                .slice(0, 2)
                .join(', ')}까지 연결해 보세요.`
            : '이 체크포인트는 아직 답안에 드러나지 않았어요.',
    };
  });
  if (criteria.length === 0) {
    const score = Math.min(100, Math.round(Math.min(answer.length, 300) / 3));
    return {
      criteria: [
        {
          criterion: '핵심 개념을 자기 말로 설명했는가',
          status: score >= 60 ? 'met' : 'partial',
          evidence: `답안 길이 ${answer.length}자`,
        },
      ],
      score,
    };
  }
  const points = criteria.reduce(
    (sum, criterion) =>
      sum + (criterion.status === 'met' ? 1 : criterion.status === 'partial' ? 0.5 : 0),
    0
  );
  let score = Math.round((points / criteria.length) * 100);
  if (answer.trim().length < 30) score = Math.min(score, 55);
  return { criteria, score };
}

function feedbackMarkdown(
  score: number,
  criteria: CriterionResult[],
  incorrectChoiceReason: string | null,
  atom: AtomInput
): string {
  const lines: string[] = [];
  if (incorrectChoiceReason) {
    lines.push(`> 선택한 선지의 함정: ${incorrectChoiceReason}`);
    lines.push('');
  }
  if (criteria.length > 0) {
    lines.push('**체크포인트별 진단**');
    lines.push('');
    lines.push('| 체크포인트 | 판정 | 근거 |');
    lines.push('| :--- | :---: | :--- |');
    for (const criterion of criteria) {
      const mark =
        criterion.status === 'met'
          ? '✅ 충족'
          : criterion.status === 'partial'
            ? '🟡 부분'
            : criterion.status === 'wrong'
              ? '❌ 오류'
              : '⚠️ 누락';
      lines.push(`| ${criterion.criterion} | ${mark} | ${criterion.evidence} |`);
    }
    lines.push('');
  }
  if (score < 80) {
    lines.push('**다시 연결할 핵심**');
    lines.push('');
    lines.push(atom.elevatorPitch);
    lines.push('');
    if (atom.mechanismMd) {
      lines.push(truncate(atom.mechanismMd, 700));
    }
  } else {
    lines.push(atom.elevatorPitch);
  }
  return lines.join('\n');
}

async function llmGrade(
  atom: AtomInput,
  question: Question,
  answer: string
): Promise<GradeResult | null> {
  if (!llmAvailable()) return null;
  const provider = getProvider();
  if (!provider) return null;
  try {
    const { data } = await provider.completeJSON(
      [
        {
          role: 'system',
          content:
            '당신은 CS·프로그래밍 개념을 채점하는 엄격하지만 따뜻한 시니어 엔지니어입니다. 반드시 제공된 지식 카드와 루브릭 범위 안에서만 채점하고, 사용자가 맞게 말한 부분은 evidence에 구체적으로 인용하세요. 한국어 해요체로 답하세요.',
        },
        {
          role: 'user',
          content: [
            '# 지식 카드',
            `제목: ${atom.title}`,
            `정의: ${atom.elevatorPitch}`,
            `왜 필요: ${atom.whyNeeded}`,
            `내부 동작: ${truncate(atom.mechanismMd ?? '', 1800)}`,
            `흔한 오개념: ${JSON.stringify(atom.misconceptions ?? [])}`,
            '',
            '# 문제',
            question.stem,
            '',
            '# 루브릭',
            ...(question.rubric.length > 0 ? question.rubric : (atom.rubric ?? [])).map(
              (item) => `- ${item}`
            ),
            '',
            '# 사용자 답안',
            answer,
            '',
            '각 루브릭 항목을 met/partial/missing/wrong으로 판정하고, 0~100점을 매기세요. detectedMisconceptions에는 사용자가 실제로 보인 오개념만 적으세요. feedbackMd에는 무엇이 맞고 무엇이 빠졌는지, 어떻게 고치면 되는지 구체적으로 쓰세요.',
          ].join('\n'),
        },
      ],
      llmGradeSchema,
      { tier: 'smart', temperature: 0.1, maxTokens: 1600 }
    );
    const score = Math.round(data.scorePercent);
    const correct =
      data.overallVerdict === 'correct' || (data.overallVerdict === 'partial' && score >= 60);
    return {
      correct,
      scorePercent: score,
      criteriaResults: data.criteriaResults ?? [],
      detectedMisconceptions: data.detectedMisconceptions ?? [],
      feedbackTitle: titleForScore(score),
      feedbackMd: data.feedbackMd,
      correctAnswer: question.correctAnswer,
      explanationMd: question.explanationMd ?? null,
      gradedBy: 'llm',
    };
  } catch {
    return null;
  }
}

export async function gradeAnswer(
  atom: AtomInput,
  question: Question,
  answer: string
): Promise<GradeResult> {
  const trimmed = answer.trim();
  const choice = question.choices?.find(
    (candidate) =>
      candidate.key === trimmed || normalizeAnswer(candidate.text) === normalizeAnswer(trimmed)
  );

  if (question.type === 'mcq5') {
    const correct = trimmed === question.correctAnswer || choice?.key === question.correctAnswer;
    const incorrectChoiceReason =
      !correct && choice?.distractorReason ? choice.distractorReason : null;
    return {
      correct,
      scorePercent: correct ? 100 : 0,
      criteriaResults: [],
      detectedMisconceptions: incorrectChoiceReason ? [incorrectChoiceReason] : [],
      feedbackTitle: correct ? '정확해요' : '아쉬워요, 딱 한 부분만 헷갈렸어요',
      feedbackMd: feedbackMarkdown(correct ? 100 : 0, [], incorrectChoiceReason, atom),
      correctAnswer: question.correctAnswer,
      explanationMd: question.explanationMd ?? null,
      gradedBy: 'rule',
    };
  }

  if (question.type === 'short' || question.type === 'cloze' || question.type === 'code_trace') {
    const correct = answersMatch(trimmed, question.correctAnswer, [
      atom.englishTerm ?? '',
      atom.title,
      (atom.id ?? atom.title).replace(/^[^.]+\./, '').replaceAll('-', ' '),
    ]);
    return {
      correct,
      scorePercent: correct ? 100 : 0,
      criteriaResults: [
        {
          criterion: question.rubric[0] ?? '정확한 개념명을 인출했는가',
          status: correct ? 'met' : 'missing',
          evidence: correct ? '정확한 용어를 인출했어요.' : '정답 용어와 충분히 일치하지 않았어요.',
        },
      ],
      detectedMisconceptions: [],
      feedbackTitle: correct ? '정확해요' : '용어가 조금 어긋났어요',
      feedbackMd: feedbackMarkdown(correct ? 100 : 0, [], null, atom),
      correctAnswer: question.correctAnswer,
      explanationMd: question.explanationMd ?? null,
      gradedBy: 'rule',
    };
  }

  const llmResult = await llmGrade(atom, question, trimmed);
  if (llmResult) return llmResult;

  const rubric = question.rubric.length > 0 ? question.rubric : (atom.rubric ?? []);
  const { criteria, score } = localCriteria(trimmed, rubric);
  return {
    correct: score >= 60,
    scorePercent: score,
    criteriaResults: criteria,
    detectedMisconceptions: [],
    feedbackTitle: titleForScore(score),
    feedbackMd: feedbackMarkdown(score, criteria, null, atom),
    correctAnswer: question.correctAnswer,
    explanationMd: question.explanationMd ?? null,
    gradedBy: 'rule',
  };
}
