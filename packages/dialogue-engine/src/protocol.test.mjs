import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTranscript,
  parseSceneplay,
  resolveActors,
  resolveActorRoles,
  stepDurationMs,
} from './protocol.ts';

import {
  ANIMAL_SPECIES,
  getAnimalLabel,
  getSpeciesTheme,
} from './species.ts';

const SCRIPT = `
TITLE|논어 · 학이편
SCENE|큰 나무 아래|봄날 오전
LINE|공자|학이시습지 불역열호
ROLE|penguin|공자
ROLE|fox|자로
BEAT|all|gather|제자들이 모여 앉는다
LINE|공자|유붕자원방래 불역락호
LINE|자로|스승의 말씀을 듣고 고개를 끄덕인다
SOURCE|논어 학이편 1
SUMMARY|배움과 벗, 그리고 흔들리지 않는 마음.
`.trim();

test('역할이 뒤에 나와도 LINE 화자를 해석한다', () => {
  const play = parseSceneplay(SCRIPT);
  assert.ok(play);
  assert.equal(play.title, '논어 · 학이편');
  assert.equal(play.place, '큰 나무 아래');
  assert.equal(play.time, '봄날 오전');
  assert.deepEqual(play.roles, { 공자: 'penguin', 자로: 'fox' });
  assert.equal(play.steps.length, 4);
  assert.equal(play.steps[0].kind, 'line');
  assert.equal(play.steps[0].speaker, 'penguin');
  assert.equal(play.steps[1].kind, 'beat');
  assert.equal(play.steps[1].anchor, 'gather');
  assert.equal(play.steps[2].role, '공자');
  assert.equal(play.source, '논어 학이편 1');
  assert.ok(play.notice.includes('재구성'));
});

test('알 수 없는 화자의 LINE과 깨진 BEAT는 무시한다', () => {
  const play = parseSceneplay(`${SCRIPT}\nLINE|모르는이|지어낸 말\nBEAT|all|없는자리|이동`);
  assert.ok(play);
  assert.equal(play.steps.length, 5);
  assert.equal(play.steps[1].anchor, 'gather', '기존 BEAT는 그대로 유지된다');
});

test('잘못된 앵커는 center로 보정한다', () => {
  const play = parseSceneplay(`${SCRIPT}\nBEAT|모르는이|없는자리|이동`);
  assert.ok(play);
  assert.equal(play.steps.at(-1).anchor, 'center');
});

test('필수 항목이 없으면 null', () => {
  assert.equal(parseSceneplay(SCRIPT.replace(/^SOURCE\|.*$/m, '')), null);
  assert.equal(
    parseSceneplay('TITLE|제목\nROLE|penguin|공자\nROLE|fox|자로\nLINE|공자|한 줄\nSOURCE|출처'),
    null,
    '대사가 2줄 미만이면 거부'
  );
  assert.equal(
    parseSceneplay('TITLE|제목\nROLE|penguin|공자\nLINE|공자|한 줄\nLINE|공자|두 줄\nSOURCE|출처'),
    null,
    '역할이 2개 미만이면 거부'
  );
});

test('대사 tiempo과 출연자 해석', () => {
  const play = parseSceneplay(SCRIPT);
  assert.ok(play);
  assert.equal(stepDurationMs(play.steps[0]), 5000);
  assert.equal(stepDurationMs(play.steps[1]), 2200);
  assert.deepEqual(resolveActors(play, 'all'), ['penguin', 'fox']);
  assert.deepEqual(resolveActors(play, '자로'), ['fox']);
  assert.equal(buildTranscript(play).length, 3);
});

test('TO 태그는 바로 뒤 LINE의 수신자가 된다', () => {
  const play = parseSceneplay(`${SCRIPT}\nTO|자로\nLINE|공자|새 대사`);
  assert.ok(play);
  const last = play.steps.at(-1);
  assert.equal(last.kind, 'line');
  assert.equal(last.addressee, '자로');
  assert.equal(play.steps[0].addressee, undefined);
});

test('무대 지시는 역할별로 해석한다', () => {
  const play = parseSceneplay(`TITLE|역할 테스트
ROLE|fox|제자
ROLE|fox|다른제자
LINE|제자|첫 대사
LINE|다른제자|두 번째 대사
BEAT|제자|left|한 명만 이동
SOURCE|테스트`);
  assert.ok(play);
  assert.deepEqual(resolveActorRoles(play, 'all'), ['제자', '다른제자']);
  assert.deepEqual(resolveActorRoles(play, '제자'), ['제자']);
  assert.deepEqual(resolveActorRoles(play, '모르는이'), []);
  // 같은 동물 배우를 써도 역할 이름으로 지정하면 그 역할만 움직인다.
  assert.deepEqual(resolveActorRoles(play, 'fox'), ['제자', '다른제자']);
});

test('긴 대사는 짧은 대사보다 오래 화면에 남는다', () => {
  const shortLine = { kind: 'line', speaker: 'penguin', role: '공자', text: '짧은 말' };
  const longLine = {
    kind: 'line',
    speaker: 'penguin',
    role: '공자',
    text: '벗이 먼 곳에서 찾아오면 어찌 즐겁지 않겠느냐, 다른 사람이 나를 알아주지 않아도 서운하지 않으면 어찌 군자다우리요',
  };
  assert.equal(stepDurationMs(shortLine), 5000);
  assert.ok(stepDurationMs(longLine) > stepDurationMs(shortLine));
  assert.ok(stepDurationMs(longLine) <= 10000);
});

test('신규 3종(turtle, eagle, beaver)을 포함한 19종 동물 라벨·테마·대본 파싱이 동작한다', () => {
  assert.equal(ANIMAL_SPECIES.length, 19);
  for (const sp of ['turtle', 'eagle', 'beaver']) {
    assert.ok(ANIMAL_SPECIES.includes(sp));
    assert.ok(getAnimalLabel(sp, 'ko').length > 0);
    assert.ok(getAnimalLabel(sp, 'en').length > 0);
    assert.equal(getSpeciesTheme(sp, false).id, sp);
    assert.equal(getSpeciesTheme(sp, true).id, sp);
  }
  const swingPlay = parseSceneplay(`TITLE|스윙 위원회
ROLE|turtle|거북이
ROLE|eagle|독수리
ROLE|beaver|비버
LINE|거북이|해빙기 비중 30% 배분
TO|거북이
LINE|독수리|추격 매수 여부를 다시 점검하세요
LINE|비버|지난주 손익비 기록을 반영했어요
SOURCE|스윙 도구`);
  assert.ok(swingPlay);
  assert.deepEqual(swingPlay.roles, { 거북이: 'turtle', 독수리: 'eagle', 비버: 'beaver' });
});
