import type { QuestionChoice } from '@shared/types';
import { z } from 'zod';
import type { AtomInput } from '../db/atoms.ts';
import { listRecentStems } from '../db/questions.ts';
import { shortHash } from '../domain/taxonomy.ts';
import { getProvider, llmAvailable } from '../llm/index.ts';
import type { GeneratedQuestion } from './templates.ts';
import { truncate } from './text.ts';

const choiceSchema = z.object({
  key: z.string(),
  text: z.string(),
  distractorReason: z.string().nullable().optional(),
});

const generatedSchema = z.object({
  stage: z.number().min(1).max(4),
  type: z.enum(['mcq5', 'short', 'cloze', 'code_trace', 'open_ended', 'scenario']),
  stem: z.string().min(10),
  codeSnippet: z.string().nullable().optional(),
  choices: z.array(choiceSchema).length(5).nullable().optional(),
  correctAnswer: z.string().min(1),
  hint: z.string().nullable().optional(),
  rubric: z.array(z.string()).min(1).max(6),
  explanationMd: z.string().nullable().optional(),
});

const stageGuidance: Record<number, string> = {
  1: '5지선다(정확히 5개 선지, key는 "1"~"5", correctAnswer는 정답 key). 매력적인 오답 4개에는 distractorReason을 반드시 한국어로 적으세요. 정답이 너무 쉽게 드러나지 않게 하세요.',
  2: '단답형(short) 또는 빈칸형(cloze). 보기 없이 핵심 용어나 코드 실행 결과를 인출하게 하세요.',
  3: '주관식 서술형(open_ended). “왜/어떻게”를 내 말로 3~5문장 설명하게 하고, 루브릭 3~5개를 주세요.',
  4: '실무 시나리오형(scenario). 장애/설계 상황을 주고 진단·해결·트레이드오프를 서술하게 하세요.',
};

export async function generateLLMQuestion(
  atom: AtomInput,
  stage: 1 | 2 | 3 | 4,
  questionType?: string
): Promise<GeneratedQuestion | null> {
  if (!llmAvailable()) return null;
  const provider = getProvider();
  if (!provider) return null;
  try {
    const recent = listRecentStems(atom.id ?? atom.title, 5);
    const { data } = await provider.completeJSON(
      [
        {
          role: 'system',
          content:
            '당신은 CS·프로그래밍 지식 카드로 능동 인출 문제를 만드는 시니어 학습 설계자입니다. 반드시 제공된 지식 카드의 사실만 사용하고, 외부 지식을 지어내지 마세요. 모든 문제/선지/해설은 한국어 해요체로 작성하세요.',
        },
        {
          role: 'user',
          content: [
            '# 지식 카드',
            `제목: ${atom.title}`,
            `영어 용어: ${atom.englishTerm || '(없음)'}`,
            `도메인: ${atom.domain} / ${atom.subdomain}`,
            `난이도: ${atom.difficulty}/5`,
            `한 줄 정의: ${atom.elevatorPitch}`,
            `왜 필요: ${atom.whyNeeded}`,
            `내부 동작: ${truncate(atom.mechanismMd ?? '', 2200)}`,
            `비교/트레이드오프: ${truncate(atom.comparisonMd ?? '', 800)}`,
            `코드 예시: ${truncate(atom.codeExampleMd ?? '', 1200)}`,
            `흔한 오개념: ${JSON.stringify(atom.misconceptions ?? [])}`,
            `체크포인트 루브릭: ${JSON.stringify(atom.rubric ?? [])}`,
            '',
            '# 요청',
            `Stage ${stage}: ${stageGuidance[stage]}`,
            questionType ? `가능하면 question type은 ${questionType}으로 맞춰 주세요.` : '',
            recent.length > 0 ? `# 최근 출제한 문제(중복 금지)\n${recent.join('\n')}` : '',
            '',
            '위 내용을 바탕으로 문제 1개를 JSON으로만 출력하세요.',
          ].join('\n'),
        },
      ],
      generatedSchema,
      { tier: stage >= 3 ? 'smart' : 'fast', temperature: 0.55, maxTokens: 1600 }
    );
    if (data.stage !== stage) return null;
    if (stage === 1) {
      if (data.type !== 'mcq5' || !data.choices || data.choices.length !== 5) return null;
      if (!data.choices.some((choice) => choice.key === data.correctAnswer.trim())) return null;
    }
    const choices: QuestionChoice[] | null = data.choices
      ? data.choices.map((choice) => ({
          key: choice.key,
          text: choice.text,
          distractorReason: choice.distractorReason ?? null,
        }))
      : null;
    return {
      stage,
      type: data.type,
      stem: data.stem,
      codeSnippet: data.codeSnippet ?? null,
      choices,
      correctAnswer: data.correctAnswer.trim(),
      hint: data.hint ?? null,
      rubric: data.rubric,
      explanationMd: data.explanationMd ?? null,
      fingerprint: `${atom.id ?? atom.title}:${stage}:llm:${shortHash(data.stem, 12)}`,
    };
  } catch {
    return null;
  }
}
