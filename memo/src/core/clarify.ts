// (A) 모호함 감지 — 로컬 1차 휴리스틱으로 호출 자체를 줄이고, 최대 1라운드만 질문
// 설계 근거: docs/spec.md ADR 4, docs/prompts.md 1절.

import { CLARIFY_MAX_TOKENS, type GatewayClient } from './gateway.ts';
import { clarifyPrompts } from './prompts.ts';
import { type ClarifyAnswer, type ClarifyQuestion, clarifyResponseSchema } from './schemas.ts';

const NOTE_HINT = /기록|메모|아이디어|생각|참고|정보|링크|url|http/i;
const TASK_VERB =
  /정리|보내|이관|완료|끝내|확인|수정|호출|연락|결제|등록|작성|업데이트|마감|제출|전달|추가|배포|검토|승인|요청|처리|열어|닫아/;
const AMBIGUOUS_TARGET = /그거|이거|저거|그것|이것|저것|저번|그 전|아까 그|위에 것|그녀석/;
const AMBIGUOUS_TIME = /조만간|나중|언제|얼마 안|곧|머지않아|수일 내|요즘/;

export interface AmbiguityAssessment {
  needsClarification: boolean;
  reasons: string[];
}

export function assessAmbiguity(text: string): AmbiguityAssessment {
  const value = text.trim();
  const reasons: string[] = [];
  if (!value) return { needsClarification: false, reasons };

  if (AMBIGUOUS_TARGET.test(value)) reasons.push('대상이 지시어로만 표현돼 있어요');
  if (AMBIGUOUS_TIME.test(value)) reasons.push('시점이 모호해요');
  const hasVerb = TASK_VERB.test(value);
  if (!hasVerb && NOTE_HINT.test(value)) return { needsClarification: false, reasons: [] };
  if (!hasVerb && reasons.length === 0) return { needsClarification: false, reasons: [] };
  return { needsClarification: reasons.length > 0, reasons };
}

export interface ClarifyContext {
  maskedText: string;
  quick: boolean;
  nowIso: string;
  tagNames: string[];
  recentSummaries: string[];
  gateway: GatewayClient;
}

export interface ClarifyResult {
  status: 'clear' | 'need_clarification';
  skipped: boolean;
  questions: ClarifyQuestion[];
  /** 이미 답변을 받은 경우 그대로 전달 */
  answers: ClarifyAnswer[];
  localReasons: string[];
}

export async function clarify(context: ClarifyContext): Promise<ClarifyResult> {
  const local = assessAmbiguity(context.maskedText);
  if (context.quick || !local.needsClarification) {
    return {
      status: 'clear',
      skipped: true,
      questions: [],
      answers: [],
      localReasons: local.reasons,
    };
  }
  const prompts = clarifyPrompts(
    { nowIso: context.nowIso },
    {
      tagNames: context.tagNames,
      recentSummaries: context.recentSummaries,
      maskedText: context.maskedText,
    }
  );
  const response = await context.gateway.chatJson(
    {
      system: prompts.system,
      user: prompts.user,
      maxTokens: CLARIFY_MAX_TOKENS,
      temperature: 0,
      outputLanguage: 'any',
      label: 'clarify',
    },
    clarifyResponseSchema
  );
  if (response.status === 'clear') {
    return {
      status: 'clear',
      skipped: false,
      questions: [],
      answers: [],
      localReasons: local.reasons,
    };
  }
  return {
    status: 'need_clarification',
    skipped: false,
    questions: response.questions,
    answers: [],
    localReasons: local.reasons,
  };
}

export function formatQALines(answers: ClarifyAnswer[]): string[] {
  return answers.map((answer) => `- [${answer.topic}] ${answer.question} → ${answer.answer}`);
}
