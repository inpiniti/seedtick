// OutputLanguageGuard.ts — 요청 언어와 다른 스크립트가 섞인 응답을 걸러낸다.
// 'ko'는 기존 한국어 가드를 그대로 사용하고, 나머지 언어는 한글/CJK 혼입만 차단한다.

import type { ChatMessage, ChatResponse } from '../types.ts';

export const OUTPUT_LANGUAGES = ['ko', 'en', 'ja', 'zh', 'es', 'fr', 'de', 'any'] as const;
export type OutputLanguage = (typeof OUTPUT_LANGUAGES)[number];

const KOREAN_PATTERN = /[\uAC00-\uD7A3]/;
// CJK 통합 한자(확장 A)와 한자 호환 문자. 연속 두 글자 이상이면 중국어 문장으로 본다.
// 단독 한자는 의도한 표기일 수 있어 허용한다.
const CHINESE_RUN_PATTERN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]{2}/;
// 가나는 한국어·중국어 문장에 거의 쓰이지 않으므로 한 글자도 허용하지 않는다.
const KANA_PATTERN = /[\u3040-\u30FF]/;

/** 응답 본문에서 텍스트만 추출한다. 멀티모달 파트가 섞여 와도 텍스트 파트만 검사한다. */
export function extractMessageText(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const text = (part as { text?: unknown }).text;
      return typeof text === 'string' ? text : '';
    })
    .join(' ');
}

export function hasForeignCjkScript(text: string): boolean {
  return CHINESE_RUN_PATTERN.test(text) || KANA_PATTERN.test(text);
}

/** 한국어만 기대하는 요청의 응답인지 확인한다. 중국어·일본어 문자가 있으면 거부한다. */
export function isKoreanOutput(response: ChatResponse): boolean {
  if (!Array.isArray(response.choices) || response.choices.length === 0) return false;
  return response.choices.every(
    (choice) => !hasForeignCjkScript(extractMessageText(choice?.message?.content))
  );
}

/**
 * 기대 언어에 맞는 응답인지 확인한다.
 * - 'any': 검사 없이 통과 (일반 채팅)
 * - 'ko': 기존 한국어 가드 (중국어 2연속 한자·가나 금지)
 * - 'ja': 한글 금지
 * - 'zh': 한글·가나 금지
 * - 'en'/'es'/'fr'/'de': 한글·CJK 2연속 한자·가나 금지
 */
export function isExpectedLanguageOutput(response: ChatResponse, lang: OutputLanguage): boolean {
  if (lang === 'any') return true;
  if (lang === 'ko') return isKoreanOutput(response);
  if (!Array.isArray(response.choices) || response.choices.length === 0) return false;
  return response.choices.every((choice) => {
    const text = extractMessageText(choice?.message?.content);
    if (KOREAN_PATTERN.test(text)) return false;
    if (lang === 'ja') return true;
    if (KANA_PATTERN.test(text)) return false;
    if (lang === 'zh') return true;
    return !CHINESE_RUN_PATTERN.test(text);
  });
}

/** 헤더 값을 허용 언어로 정규화한다. 알 수 없는 값은 'any'로 처리한다. */
export function parseOutputLanguage(value: unknown): OutputLanguage {
  if (typeof value !== 'string') return 'any';
  const normalized = value.trim().toLowerCase();
  return (OUTPUT_LANGUAGES as readonly string[]).includes(normalized)
    ? (normalized as OutputLanguage)
    : 'any';
}
