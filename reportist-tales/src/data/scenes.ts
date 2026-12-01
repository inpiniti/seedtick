import { parseSceneplay, type Sceneplay } from '@seedtick/dialogue-engine';

/**
 * 두 개의 장면만 우선 구현한다. LLM 호출도, 원문 자동 생성도 없다.
 * 원문에 없는 대사를 만들지 않기 위해, 대사는 기록된 구절의 번역만 사용하고
 * 나머지 행동은 BEAT(무대 지시)로 표현한다.
 */

const ANALECTS = `
TITLE|논어 · 학이편 — 배움의 기쁨
SCENE|학이편의 기록|봄날 오전
ROLE|penguin|공자
ROLE|fox|제자
BEAT|all|gather|공자와 제자가 자리를 잡고 앉는다
LINE|공자|학을 익히고 때마다 되새기면 어찌 기쁘지 않겠느냐
BEAT|공자|center|공자가 잠시 멈춰 서서 말을 이어간다
LINE|공자|벗이 먼 곳에서 찾아오면 어찌 즐겁지 않겠느냐
BEAT|all|spread|제자가 공자를 바라보며 자리를 둘러앉는다
LINE|공자|남이 나를 알아주지 않아도 서운하지 않으면 어찌 군자다우리요
SOURCE|논어 학이편 1 (논어 1.1)
SUMMARY|배움·벗·군자, 논어 첫 장의 세 가지 기쁨.
`;

const THREE_KINGDOMS = `
TITLE|삼국지 · 삼고초려 — 세 번째 찾아온 손님
SCENE|초당 앞 뜰 · 설원 무대 재연|늦은 봄 오후
ROLE|penguin|유비
ROLE|owl|제갈량
ROLE|cat|관우
ROLE|bear|장비
BEAT|all|spread|유비·관우·장비 세 사람이 초당 앞 뜰에 선다
TO|제갈량
LINE|유비|공명 선생을 뵙고 천하를 논하고 싶습니다
BEAT|유비|right|유비가 공명 쪽으로 한 걸음 나아간다
TO|유비
LINE|제갈량|먼저 형주를, 다음에 익주를 취하십시오
BEAT|all|gather|네 사람이 뜰 가운데로 모인다
TO|제갈량
LINE|유비|내가 공명을 얻음은 물고기가 물을 얻음과 같습니다
SOURCE|삼국지 제갈량전 · 삼국지연의 제38회 (번역·재구성)
SUMMARY|세 번의 방문, 그리고 물고기와 물 같은 만남.
`;

function parseOrThrow(raw: string): Sceneplay {
  const play = parseSceneplay(raw);
  if (!play) throw new Error('장면 대본 파싱 실패: 필수 항목(TITLE/ROLE/LINE/SOURCE)을 확인하세요.');
  return play;
}

export const SCENES: Sceneplay[] = [parseOrThrow(ANALECTS), parseOrThrow(THREE_KINGDOMS)];
