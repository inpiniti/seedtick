# reportist-tales — 고전 이야기 무대

기록된 장면을 **동물 배우가 재연**하는 정적 무대 앱입니다. LLM 호출은 없고,
대본을 파이프 프로토콜로 작성해 두면 엔진이 순차 재생합니다.

```bash
npm install
npm run dev      # http://localhost:5178
npm run typecheck
npm test
npm run build
```

> `node_modules`가 링크된 워크트리에서는 별도 설치 없이 바로 실행됩니다.

## 왜 "이야기"인가

서비스 이름은 `tales`(이야기)지만, 내부 단위는 `Sceneplay`(장면 재연)라고 부릅니다.
이유는 창작 이야기가 아니라 **기록된 한 장면을 무대에 옮기는 것**이 핵심이기 때문입니다.
화면에는 항상 `SOURCE`(근거 구절)와 "재구성된 가상 대화" 라벨이 붙습니다.

## 구조

```
packages/dialogue-engine/     # reportist-video에서 분리한 엔진 (순수 TS, React 비의존)
  src/protocol.ts             # TITLE/SCENE/ROLE/BEAT/LINE/SOURCE/SUMMARY 파서
  src/playback.ts             # 커서 상태 머신
  src/penguinRenderer.ts      # 16종 동물 + 설원 소품 캔버스 렌더러
  src/penguinPhysics.ts       # 걷기·발자국·교착 방지
  src/navigationGrid.ts       # DOM/소품 장애물 기반 A* 길찾기
  src/snowScenery.ts          # 기존 설원 소품 (웅덩이·빙산·바위·텐트·깃발)
reportist-tales/
  src/data/scenes.ts          # 논어 1편, 삼국지 삼고초려 2개 장면
  src/DialogueStage.tsx       # React 호스트: BEAT→이동, LINE→말풍선, SOURCE 노출
```

## 대본 형식

```
TITLE|논어 · 학이편 — 배움의 기쁨
SCENE|나무 그늘 아래|봄날 오전
ROLE|penguin|공자
ROLE|fox|제자
BEAT|all|gather|제자들이 모여 앉는다
LINE|공자|학을 익히고 때마다 되새기면 어찌 기쁘지 않겠느냐
SOURCE|논어 학이편 1 (논어 1.1)
SUMMARY|배움·벗·군자, 논어 첫 장의 세 가지 기쁨.
```

- `ROLE`은 대본 어디에 있어도 먼저 수집되어 `LINE` 화자를 해석합니다. **역할마다 배우를 하나 두므로** 같은 동물을 여러 역할에 써도 대사·이동이 섞이지 않습니다.
- `BEAT|<역할|all>|<앵커>|<지시>` — 앵커: `center·left·right·front·back·spread·gather`
- `TO|<역할>` — 바로 뒤 `LINE`의 수신자. 화자가 이 역할을 바라봅니다. 없으면 가장 가까운 청자.
- 경로는 **다른 배우의 현재 위치를 임시 장애물로 피해** 찾습니다. 배우를 뚫고 지나가지 않고, 목적지가 붙어 있으면(상대에게 다가가는 경우)만 직통으로 접근합니다.
- `SOURCE`와 `LINE` 2개 이상, `ROLE` 2개 이상이 아니면 파서가 거부합니다.
- 원문에 없는 대사를 만들지 않기 위해, 행동은 `BEAT`로만 표현합니다. 무대 지시 후에는 **배우가 도착할 때까지** 다음 대사를 잠시 미룹니다(최대 5초).
- 대사 지속 시간은 길이와 문장부호로 계산하고, **새 발언마다 이전 말풍선을 지웁니다.** 지난 대사는 '대화 기록' 패널에서 볼 수 있습니다.
- 재연 모드에서는 자동 배회가 꺼져 있습니다. 다크모드 전환은 팔레트만 바꾸고 장면을 처음부터 다시 시작하지 않습니다.

새 장면은 `src/data/scenes.ts`의 `SCENES` 배열에 문자열을 추가하면 됩니다.
새 동물 스프라이트나 새 소품은 만들지 않고 **기존 오브젝트와 동물만** 사용합니다.
