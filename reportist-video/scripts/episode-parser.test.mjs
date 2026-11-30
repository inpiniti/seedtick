// episode-parser.test.mjs — 파이프 포맷 파서 단위 테스트
// 실행: node --test reportist-video/scripts/episode-parser.test.mjs

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanLine,
  isEpisodeSafe,
  isSafeText,
  isValidLineText,
  mapSpeaker,
  normalizeTopicKey,
  parseEpisode,
} from './episode-parser.mjs';
import { LOCALES } from './episode-locales.mjs';

/** 검증을 통과하는 서로 다른 한국어 대사 20개. (접두사 중복 방지용) */
const TEXTS = [
  '오늘 날씨가 정말 좋아서 산책하고 싶어',
  '그 말 듣고 나서 완전 공감했어 진짜야',
  '처음엔 몰랐는데 곰곰이 생각해보니 맞더라',
  '나는 조금 다르게 보고 있어 들어볼래',
  '이번 주말에 한 번 직접 해보면 어떨까',
  '그건 좀 아닌 것 같아 왜 그렇게 봐',
  '다들 이야기해줘서 너무 좋다 고마워',
  '가성비도 따져보고 준비물도 챙기자',
  '천천히 하면 괜찮아 급하지 않아도 돼',
  '이거 저장해둘게 나중에 다시 보자',
  '한 가지 더 궁금한 게 생겼어 알려줘',
  '생각해보니 아까 말한 거랑 좀 다르네',
  '여기서 제일 중요한 건 뭐라고 생각해',
  '나도 같이 해보고 싶어 서로 도와주자',
  '의견이 갈리는 부분이 재밌는 거지',
  '조용히 듣고 있다가 한마디 보탤게',
  '마무리하자면 다들 수고했어 진짜야',
  '그 얘기 들으니까 나도 해보고 싶어',
  '큰 거 아니면 그냥 느낌으로 이야기해도 돼',
  '오늘 수다가 제일 재밌었어 또 하자',
];

const SPEAKERS = ['penguin', 'cat', 'dog', 'fox', 'owl', 'bear', 'rabbit', 'frog'];

function validRaw(count = 14, speakers = SPEAKERS) {
  const out = [
    'TOPIC|요즘 다들 붕어빵 지도 앱 쓰는데 팥이 최고야 슈크림이 최고야?',
    'CONTEXT|겨울 간식 지도 앱이 다시 인기래',
    'BG|날씨가 추워지면서 동네 노점 위치 공유가 활발해졌대. 취향 논쟁도 함께 이어지고 있어.',
    'Q|붕어빵은 팥이야 슈크림이야?',
    'Q|지도 앱이 없으면 어떻게 찾을까?',
  ];
  for (let i = 0; i < count; i += 1) {
    out.push(`LINE|${speakers[i % speakers.length]}|${TEXTS[i % TEXTS.length].trim()}`);
  }
  out.push('SUMMARY|다들 의견이 달라서 더 재밌었어. 오늘 이야기 좋았어.');
  return out.join('\n');
}

const FALLBACK = {
  keyword: '붕어빵 지도',
  headline: '겨울 간식 붕어빵 지도 앱 인기',
  context: '동네 노점 위치 공유가活跃해졌대'.replace('活跃', '활발'),
  facts: [{ claim: '붕어빵 지도 앱이 인기야', source: 'Google News 검색' }],
};

test('정상 파이프 출력의 TOPIC/CONTEXT/BG/Q/LINE/SUMMARY를 모두 읽는다', () => {
  const ep = parseEpisode(validRaw(), FALLBACK);
  assert.ok(ep, '에피소드가 거부되면 안 됨');
  assert.match(ep.topic, /붕어빵/);
  assert.equal(ep.context, '겨울 간식 지도 앱이 다시 인기래');
  assert.match(ep.briefing.background, /노점 위치/);
  assert.equal(ep.briefing.questions.length, 2);
  assert.equal(ep.briefing.facts.length, 1);
  assert.equal(ep.lines.length, 14);
  assert.equal(ep.summaryLine, '다들 의견이 달라서 더 재밌었어. 오늘 이야기 좋았어.');
  assert.ok(isEpisodeSafe(ep));
});

test('한글 화자명(북극곰·고슴도치)을 AnimalSpecies 로 매핑한다', () => {
  const raw = [
    ...Array.from({ length: 10 }, (_, i) => `LINE|${i % 2 === 0 ? '북극곰' : '고슴도치'}|${TEXTS[i]}`),
  ].join('\n');
  // 2종뿐이라 최소 화자 수 기준에는 걸리지만 매핑 자체는 확인한다.
  assert.equal(mapSpeaker('북극곰'), 'polar-bear');
  assert.equal(mapSpeaker('고슴도치'), 'hedgehog');
  assert.equal(mapSpeaker('POLAR-BEAR'), 'polar-bear');
  assert.equal(mapSpeaker('다람쥐'), 'squirrel');
  assert.equal(mapSpeaker('없는동물'), null);

  const withSix = Array.from({ length: 12 }, (_, i) => `LINE|${['북극곰', '고슴도치', '펭귄', '여우', '올빼미', '강아지'][i % 6]}|${TEXTS[i]}`).join('\n');
  const ep = parseEpisode(withSix, FALLBACK);
  assert.ok(ep);
  const speakers = new Set(ep.lines.map((entry) => entry.speaker));
  assert.ok(speakers.has('polar-bear'));
  assert.ok(speakers.has('hedgehog'));
});

test('토큰 잘림(마지막 LINE 미완성) 앞의 유효 라인을 복원한다', () => {
  const truncated = [
    'TOPIC|요즘 붕어빵 지도 앱이 화제인데 팥이 최고야?',
    ...Array.from({ length: 11 }, (_, i) => `LINE|${SPEAKERS[i % SPEAKERS.length]}|${TEXTS[i]}`),
    'LINE|cat', // 화자만 있고 대사 없이 잘림
    'SUMM', // 잘린 SUMMARY
  ].join('\n');
  const ep = parseEpisode(truncated, FALLBACK);
  assert.ok(ep);
  assert.equal(ep.lines.length, 11);
  assert.ok(ep.summaryLine.length >= 10);
});

test('연속 동일 화자·중복 대사·영어 과다·프롬프트 누수를 걸러낸다', () => {
  const raw = [
    'TOPIC|요즘 붕어빵 지도 앱이 화제인데 팥이 최고야?',
    `LINE|penguin|${TEXTS[0]}`,
    `LINE|penguin|${TEXTS[1]}`, // 연속 동일 화자 → 스킵
    `LINE|cat|${TEXTS[0]}`, // 앞 12자 중복 → 스킵
    'LINE|dog|This is a very long English line that should be rejected by validator',
    'LINE|fox|Sure, here is the line you asked for, please enjoy it',
    ...Array.from({ length: 12 }, (_, i) => `LINE|${['bear', 'owl', 'rabbit', 'frog', 'fox', 'cat'][i % 6]}|${TEXTS[(i + 2) % TEXTS.length]}`),
  ].join('\n');
  const ep = parseEpisode(raw, FALLBACK);
  assert.ok(ep);
  assert.ok(ep.lines.length >= 10);
  assert.ok(!ep.lines.some((entry) => /Sure, here is/i.test(entry.text)));
  assert.ok(!ep.lines.some((entry) => (entry.text.match(/[A-Za-z]/g)?.length ?? 0) > 14));
  for (let i = 1; i < ep.lines.length; i += 1) {
    assert.notEqual(ep.lines[i].speaker, ep.lines[i - 1].speaker);
  }
});

test('유효 라인 10개 미만이면 null', () => {
  const raw = Array.from({ length: 9 }, (_, i) => `LINE|${SPEAKERS[i % SPEAKERS.length]}|${TEXTS[i]}`).join('\n');
  assert.equal(parseEpisode(raw, FALLBACK), null);
});

test('고유 화자 6종 미만이면 null', () => {
  const raw = Array.from({ length: 14 }, (_, i) => `LINE|${['penguin', 'cat', 'dog', 'fox', 'owl'][i % 5]}|${TEXTS[i]}`).join('\n');
  assert.equal(parseEpisode(raw, FALLBACK), null);
});

test('BLOCKED_PATTERN 포함 에피소드는 거부한다', () => {
  const blocked = validRaw(14).replace(TEXTS[2], '어제 음주운전으로 크게 다쳤대 진짜 안타까워');
  const ep = parseEpisode(blocked, FALLBACK);
  assert.ok(ep, '화자 라인은 필터링되고 나머지로 에피소드가 만들어짐');
  assert.ok(isEpisodeSafe(ep));
  assert.ok(!ep.lines.some((entry) => entry.text.includes('음주운전')));

  const blockedTopic = validRaw(14).replace('TOPIC|요즘 다들 붕어빵 지도 앱 쓰는데 팥이 최고야 슈크림이 최고야?', 'TOPIC|오늘 음주운전 사건 어떻게 생각해?');
  assert.equal(parseEpisode(blockedTopic, FALLBACK), null);
});

test('TOPIC/BG 누락 시 RSS 헤드라인·context 기반 결정론적 값으로 채운다', () => {
  const raw = Array.from({ length: 12 }, (_, i) => `LINE|${SPEAKERS[i % SPEAKERS.length]}|${TEXTS[i]}`).join('\n');
  const ep = parseEpisode(raw, FALLBACK);
  assert.ok(ep);
  assert.match(ep.topic, /겨울 간식 붕어빵 지도 앱 인기/);
  assert.match(ep.topic, /$/);
  assert.match(ep.briefing.background, /동네 노점 위치 공유/);
});

test('cleanLine / normalizeTopicKey / isValidLineText 보조 함수', () => {
  assert.equal(cleanLine('  "안녕   해~"  '), '안녕 해~');
  assert.equal(cleanLine('"그래?? 정말?"'), '그래? 정말?');
  assert.equal(normalizeTopicKey('붕어빵, 지도!'), '붕어빵지도');
  assert.equal(isValidLineText('짧아'), false);
  assert.equal(isValidLineText(TEXTS[0]), true);
});

// ─── 다국어 (7개 로케일) ────────────────────────────────────────────────────

for (const locale of ['en', 'ja', 'zh', 'es', 'fr', 'de']) {
  test(`${locale} 정상 파싱 + 현지어 대사 길이 허용`, () => {
    const cfg = LOCALES[locale];
    const candidate = cfg.fallbackCandidates[0];
    const lines = Array.from({ length: 12 }, (_, i) =>
      `LINE|${SPEAKERS[i % SPEAKERS.length]}|${cfg.templates[i % cfg.templates.length](candidate.keyword)}`
    );
    const raw = [
      `TOPIC|${cfg.fallbackTopic(candidate.keyword, candidate.headline)}`,
      ...lines,
      `SUMMARY|${cfg.fallbackSummary(candidate.keyword)}`,
    ].join('\n');
    const ep = parseEpisode(
      raw,
      {
        keyword: candidate.keyword,
        headline: candidate.headline,
        context: candidate.context,
        facts: [{ claim: candidate.headline, source: cfg.sourceLabel }],
      },
      locale
    );
    assert.ok(ep, `${locale} 에피소드가 거부되면 안 됨`);
    assert.ok(ep.lines.length >= 10, `${locale} 유효 라인 10개 이상이어야 함`);
    assert.ok(new Set(ep.lines.map((e) => e.speaker)).size >= 6);
    assert.ok(isEpisodeSafe(ep, locale));
  });
}

test('현지어 화자 별칭을 AnimalSpecies 로 매핑한다', () => {
  assert.equal(mapSpeaker('ペンギン'), 'penguin');
  assert.equal(mapSpeaker('シロクマ'), 'polar-bear');
  assert.equal(mapSpeaker('企鹅'), 'penguin');
  assert.equal(mapSpeaker('北极熊'), 'polar-bear');
  assert.equal(mapSpeaker('Pingüino'), 'penguin');
  assert.equal(mapSpeaker('Oso polar'), 'polar-bear');
  assert.equal(mapSpeaker('Pingouin'), 'penguin');
  assert.equal(mapSpeaker('Pinguin'), 'penguin');
  assert.equal(mapSpeaker('Eisbär'), 'polar-bear');
});

test('타 언어 스크립트 혼입을 거부한다', () => {
  assert.equal(isValidLineText('그래, 같이 해보자! 진짜 재밌겠어', 'en'), false);
  assert.equal(isValidLineText('그래, 같이 해보자! 진짜 재밌겠어', 'ja'), false);
  assert.equal(isValidLineText('그래, 같이 해보자! 진짜 재밌겠어', 'zh'), false);
  assert.equal(isValidLineText('いっしょに雪を見に行こう', 'zh'), false);
  assert.equal(isValidLineText('我们一起去雪地玩吧', 'ja'), false);
  assert.equal(isValidLineText('Hey, let us go out together and have fun!', 'en'), true);
});

test('현지어 금칙어를 거부한다', () => {
  assert.equal(isSafeText('어제 음주운전으로 다쳤대', 'ko'), false);
  assert.equal(isSafeText('He was arrested by the police yesterday', 'en'), false);
  assert.equal(isSafeText('警察に逮捕されたニュース', 'ja'), false);
  assert.equal(isSafeText('警方昨天逮捕了他', 'zh'), false);
  assert.equal(isSafeText('Fue detenido por la policía ayer', 'es'), false);
  assert.equal(isSafeText('Il a été arrêté par la police hier', 'fr'), false);
  assert.equal(isSafeText('Er wurde gestern von der Polizei verhaftet', 'de'), false);
});
