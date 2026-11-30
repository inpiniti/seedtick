// episode-parser.mjs — 사전 생성 동물 에피소드의 파이프(|) 포맷 파서·검증기
//
// 무료 모델이 긴 JSON 배열을 중간에서 잘거나 따옴표를 깨뜨리는 문제를 피하기 위해
// 라인 기반 프로토콜(TOPIC/CONTEXT/BG/Q/LINE/SUMMARY)만 파싱한다. 응답이 도중에
// 잘려도 앞에서 완성된 LINE은 그대로 복원된다.
//
// 이 모듈은 순수 함수만 노출한다. (Node --test 단위 테스트 / 배치 스크립트 공용)

/** 스테이지에 등장하는 16종 동물 ID (species.ts 의 ANIMAL_SPECIES 와 1:1). */
export const ANIMAL_SPECIES_IDS = [
  'penguin', 'cat', 'dog', 'rabbit', 'bear', 'fox', 'panda', 'koala',
  'squirrel', 'raccoon', 'polar-bear', 'owl', 'deer', 'elephant', 'hedgehog', 'frog',
];

/** 영문 ID · 한글 라벨 · 흔한 변형을 동일 종으로 매핑한다. */
export const SPEAKER_ALIASES = {
  penguin: 'penguin', '펭귄': 'penguin',
  cat: 'cat', '고양이': 'cat',
  dog: 'dog', '강아지': 'dog',
  rabbit: 'rabbit', '토끼': 'rabbit',
  bear: 'bear', '곰': 'bear',
  fox: 'fox', '여우': 'fox',
  panda: 'panda', '판다': 'panda',
  koala: 'koala', '코알라': 'koala',
  squirrel: 'squirrel', '다람쥐': 'squirrel',
  raccoon: 'raccoon', '너구리': 'raccoon',
  'polar-bear': 'polar-bear', polarbear: 'polar-bear', polar_bear: 'polar-bear', 북극곰: 'polar-bear',
  owl: 'owl', '올빼미': 'owl',
  deer: 'deer', '사슴': 'deer',
  elephant: 'elephant', '코끼리': 'elephant',
  hedgehog: 'hedgehog', '고슴도치': 'hedgehog',
  frog: 'frog', '개구리': 'frog',
};

/** 아기 동물 수다에 부적절한 사건·사고·범죄·재난·정치·전쟁·자극적 가십 하드 필터. */
export const BLOCKED_PATTERN =
  /(사망|숨져|숨진|시신|살인|살해|폭행|성폭행|성추행|성범죄|구속|체포|경찰|검찰|수사|기소|재판|징역|실형|고소|고발|피소|선고|화재|폭발|추락|참사|사고|지진|실종|학대|마약|도박|사기|피해자|용의자|부검|투신|극단적|대통령|국회|여당|야당|민주당|국민의힘|탄핵|대권|총선|대선|장관|의원|특검|계엄|정치|북한|미사일|전쟁|공습|폭격|테러|타결\s*불발|파업|사단|부대|동거|불륜|이혼|폭로|폭락|눈물|음주운전|빚더미|부작용|두드러기|특종세상|별별TV|앵커리포트|전남편|전처|결별|파경|열애설)/i;

export function isSafeText(text) {
  return typeof text !== 'string' || !BLOCKED_PATTERN.test(text);
}

/** 제목·키워드 비교용 정규화 키. */
export function normalizeTopicKey(text) {
  return String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s,.!?…·'"“”‘’()[\]]/g, '');
}

/** 앞뒤 따옴표·연속 공백·반복 문장부호를 정리하고 110자로 자른다. */
export function cleanLine(raw) {
  return String(raw ?? '')
    .trim()
    .replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, '')
    .replace(/\s+/g, ' ')
    .replace(/([?!.,~])\1+/g, '$1')
    .trim()
    .slice(0, 110);
}

/** 모델이 대사 대신 설명·프롬프트를 내놓을 때를 걸러낸다. */
export function isValidLineText(text) {
  if (typeof text !== 'string' || text.length < 16 || text.length > 110) return false;
  if ((text.match(/[가-힣]/g)?.length ?? 0) < 6) return false;
  if ((text.match(/[A-Za-z]/g)?.length ?? 0) > 14) return false;
  if (/(user|assistant|system|thinking|sure,|here is|act as|prompt|프롬프트|대사만|JSON)/i.test(text)) return false;
  return true;
}

/** 화자 문자열을 16종 ID로 매핑한다. 알 수 없으면 null. */
export function mapSpeaker(raw) {
  const key = String(raw ?? '').trim().toLowerCase();
  return SPEAKER_ALIASES[key] ?? null;
}

function fallbackTopic(headline, keyword) {
  const base = String(headline || keyword || '요즘 화제')
    .replace(/\s+/g, ' ')
    .replace(/[.…]+$/g, '')
    .trim()
    .slice(0, 175);
  return (base.endsWith('?') ? base : `${base}. 이 얘기 어떻게 생각해?`).slice(0, 240);
}

function fallbackBackground(context, topic) {
  return context
    ? `${context}. 아래 보도 내용을 바탕으로 함께 이야기해보자.`.slice(0, 320)
    : `'${topic}'에 대해 아래 보도들을 바탕으로 이야기해보자.`.slice(0, 320);
}

function emptyBriefing(fallback) {
  return {
    background: '',
    facts: Array.isArray(fallback?.facts) ? fallback.facts.slice(0, 4) : [],
    questions: [],
    limitation: typeof fallback?.limitation === 'string' ? fallback.limitation.slice(0, 160) : '',
  };
}

/**
 * 모델 출력을 파싱해 완성 에피소드로 반환한다. 품질 기준 미달이면 null.
 *
 * @param {string} rawOutput 모델 원문 응답
 * @param {object} fallback RSS 수집 단계에서 결정론적으로 만든 값
 * @param {string} fallback.keyword 주제 키워드
 * @param {string} fallback.headline 대표 헤드라인 (TOPIC 누락 시 사용)
 * @param {string} fallback.context 화제 배경 (CONTEXT/BG 누락 시 사용)
 * @param {Array<{claim:string,source:string,url?:string}>} fallback.facts 결정론적 근거 헤드라인
 */
export function parseEpisode(rawOutput, fallback = {}) {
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
      if (!topic) topic = cleanLine(value).slice(0, 240);
    } else if (kind === 'CONTEXT') {
      if (!context) context = cleanLine(value).slice(0, 120);
    } else if (kind === 'BG') {
      if (!background) background = cleanLine(value).slice(0, 320);
    } else if (kind === 'Q') {
      const q = cleanLine(value).slice(0, 100);
      if (q.length >= 4 && questions.length < 3) questions.push(q);
    } else if (kind === 'SUMMARY') {
      if (!summaryLine) summaryLine = cleanLine(value).slice(0, 90);
    } else if (kind === 'LINE') {
      const inner = value.indexOf('|');
      if (inner < 0) continue; // 잘린 라인 (화자만 있고 대사 없음)은 버린다.
      const speaker = mapSpeaker(value.slice(0, inner));
      const dialogue = cleanLine(value.slice(inner + 1));
      if (!speaker || !isValidLineText(dialogue)) continue;
      if (!isSafeText(dialogue)) continue;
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
  const resolvedTopic = topic || fallbackTopic(fallback.headline, fallback.keyword);
  const briefing = emptyBriefing(fallback);
  briefing.background = background || fallbackBackground(resolvedContext, resolvedTopic);
  briefing.questions = questions.length > 0 ? questions : (Array.isArray(fallback.questions) ? fallback.questions.slice(0, 3) : []);

  if (!isSafeText(resolvedTopic) || !isSafeText(briefing.background)) return null;
  if (resolvedTopic.length < 4 || briefing.background.length < 8) return null;

  const last = entries[entries.length - 1];
  const resolvedSummary = summaryLine || `${last.text} 이걸로 오늘 수다 마치자.`.slice(0, 90);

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
export function isEpisodeSafe(episode) {
  if (!episode) return false;
  if (!isSafeText(episode.topic) || !isSafeText(episode.briefing?.background)) return false;
  return episode.lines.every((entry) => isSafeText(entry.text));
}
