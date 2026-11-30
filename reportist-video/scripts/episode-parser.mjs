// episode-parser.mjs — 사전 생성 동물 에피소드의 파이프(|) 포맷 파서·검증기
//
// 무료 모델이 긴 JSON 배열을 중간에서 잘거나 따옴표를 깨뜨리는 문제를 피하기 위해
// 라인 기반 프로토콜(TOPIC/CONTEXT/BG/Q/LINE/SUMMARY)만 파싱한다. 응답이 도중에
// 잘려도 앞에서 완성된 LINE은 그대로 복원된다.
//
// locale 인자를 생략하면 'ko'로 동작해 기존 테스트/호출과 100% 호환된다.

import { buildSpeakerAliases, LOCALES } from './episode-locales.mjs';

/** 스테이지에 등장하는 16종 동물 ID (species.ts 의 ANIMAL_SPECIES 와 1:1). */
export const ANIMAL_SPECIES_IDS = [
  'penguin', 'cat', 'dog', 'rabbit', 'bear', 'fox', 'panda', 'koala',
  'squirrel', 'raccoon', 'polar-bear', 'owl', 'deer', 'elephant', 'hedgehog', 'frog',
];

/** 영문 ID + 7개국 현지어 이름을 동일 종으로 매핑한다. */
export const SPEAKER_ALIASES = buildSpeakerAliases();

/** 하위 호환용 기본(한국어) 하드 필터. */
export const BLOCKED_PATTERN = LOCALES.ko.blockedPattern;

const META_PATTERN =
  /(user|assistant|system|thinking|sure,|here is|act as|prompt|json|프롬프트|대사만|プロンプト|提示词)/i;

function localeConfig(locale) {
  return LOCALES[locale] ?? LOCALES.ko;
}

/** 로케일별 안전 검사. */
export function isSafeText(text, locale = 'ko') {
  if (typeof text !== 'string') return true;
  return !localeConfig(locale).blockedPattern.test(text);
}

/** 제목·키워드 비교용 정규화 키. */
export function normalizeTopicKey(text) {
  return String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s,.!?…·'"“”‘’()[\]]/g, '');
}

/** 앞뒤 따옴표·연속 공백·반복 문장부호를 정리하고 로케일 최대 길이로 자른다. */
export function cleanLine(raw, maxLen = 110) {
  return String(raw ?? '')
    .trim()
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/([?!.,~])\1+/g, '$1')
    .trim()
    .slice(0, maxLen);
}

/** 로케일 문자셋·길이·프롬프트 누수 검증. */
export function isValidLineText(text, locale = 'ko') {
  if (typeof text !== 'string') return false;
  const rules = localeConfig(locale).scriptRules;
  if (text.length < rules.minLen || text.length > rules.maxLen) return false;
  if ((text.match(new RegExp(rules.target.source, 'g'))?.length ?? 0) < rules.minTargetChars) return false;
  if ((text.match(/[A-Za-z]/g)?.length ?? 0) > rules.maxLatin) return false;
  if (META_PATTERN.test(text)) return false;
  if (rules.forbidden.test(text)) return false;
  return true;
}

/** 화자 문자열을 16종 ID로 매핑한다. 알 수 없으면 null. */
export function mapSpeaker(raw) {
  const key = String(raw ?? '').trim().toLowerCase();
  return SPEAKER_ALIASES[key] ?? null;
}

function summaryMax(locale) {
  return ['en', 'es', 'fr', 'de'].includes(locale) ? 140 : 90;
}

/**
 * 모델 출력을 파싱해 완성 에피소드로 반환한다. 품질 기준 미달이면 null.
 *
 * @param {string} rawOutput 모델 원문 응답
 * @param {object} fallback RSS 수집 단계에서 결정론적으로 만든 값
 * @param {string} locale 대상 로케일 (생략 시 'ko')
 */
export function parseEpisode(rawOutput, fallback = {}, locale = 'ko') {
  const cfg = localeConfig(locale);
  const maxLen = cfg.scriptRules.maxLen;
  const summaryLimit = summaryMax(locale);
  const text = String(rawOutput ?? '');
  const lines = text.split(/\r?\n/);

  let topic = '';
  let context = '';
  let background = '';
  let summaryLine = '';
  const questions = [];
  const entries = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const bar = trimmed.indexOf('|');
    if (bar < 0) continue;
    const kind = trimmed.slice(0, bar).trim().toUpperCase();
    const value = trimmed.slice(bar + 1);

    if (kind === 'TOPIC') {
      if (!topic) topic = cleanLine(value, 240).slice(0, 240);
    } else if (kind === 'CONTEXT') {
      if (!context) context = cleanLine(value, 120).slice(0, 120);
    } else if (kind === 'BG') {
      if (!background) background = cleanLine(value, 320).slice(0, 320);
    } else if (kind === 'Q') {
      const q = cleanLine(value, 100).slice(0, 100);
      if (q.length >= 4 && questions.length < 3) questions.push(q);
    } else if (kind === 'SUMMARY') {
      if (!summaryLine) summaryLine = cleanLine(value, summaryLimit).slice(0, summaryLimit);
    } else if (kind === 'LINE') {
      const inner = value.indexOf('|');
      if (inner < 0) continue; // 잘린 라인 (화자만 있고 대사 없음)은 버린다.
      const speaker = mapSpeaker(value.slice(0, inner));
      const dialogue = cleanLine(value.slice(inner + 1), maxLen);
      if (!speaker || !isValidLineText(dialogue, locale)) continue;
      if (!isSafeText(dialogue, locale)) continue;
      // 직전 유효 라인과 같은 화자면 스킵 (연속 동일 화자 금지).
      if (entries.length > 0 && entries[entries.length - 1].speaker === speaker) continue;
      // 앞 12자 정규화 키가 직전 라인과 같으면 스킵 (되풀이 대사 금지).
      if (entries.length > 0 && normalizeTopicKey(dialogue).slice(0, 12) === normalizeTopicKey(entries[entries.length - 1].text).slice(0, 12)) continue;
      entries.push({ speaker, text: dialogue });
    }
  }

  // 최소 품질 기준: 10줄 이상, 6종 이상 화자.
  if (entries.length < 10) return null;
  if (new Set(entries.map((entry) => entry.speaker)).size < 6) return null;

  const resolvedContext = context || String(fallback.context ?? '').slice(0, 120);
  const resolvedTopic = topic || cfg.fallbackTopic(
    String(fallback.keyword ?? ''),
    String(fallback.headline ?? '')
  );
  const briefing = {
    background: '',
    facts: Array.isArray(fallback?.facts) ? fallback.facts.slice(0, 4) : [],
    questions: [],
    limitation: typeof fallback?.limitation === 'string' ? fallback.limitation.slice(0, 160) : cfg.limitationText,
  };
  briefing.background = background || cfg.fallbackBackground(resolvedContext, resolvedTopic);
  briefing.questions = questions.length > 0
    ? questions
    : (Array.isArray(fallback.questions) ? fallback.questions.slice(0, 3) : []);

  if (!isSafeText(resolvedTopic, locale) || !isSafeText(briefing.background, locale)) return null;
  if (resolvedTopic.length < 4 || briefing.background.length < 8) return null;

  const last = entries[entries.length - 1];
  const resolvedSummary = summaryLine || cfg.fallbackSummary(String(fallback.keyword ?? '')).slice(0, summaryLimit);

  return {
    keyword: String(fallback.keyword ?? '').slice(0, 24),
    topic: resolvedTopic,
    context: resolvedContext,
    briefing,
    lines: entries,
    summaryLine: resolvedSummary,
  };
}

/** Supabase 저장 전 최종 안전 검사. */
export function isEpisodeSafe(episode, locale = 'ko') {
  if (!episode) return false;
  if (!isSafeText(episode.topic, locale) || !isSafeText(episode.briefing?.background, locale)) return false;
  return episode.lines.every((entry) => isSafeText(entry.text, locale));
}
