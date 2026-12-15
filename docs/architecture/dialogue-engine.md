# 대화 엔진 분리와 `reportist-tales`

## 결정

- `reportist-video`에 있던 펭귄 스테이지 캔버스 엔진을
  `packages/dialogue-engine/`로 분리했다. React에 의존하지 않는 순수 TS이며,
  호스트 앱의 i18n 대신 `Locale` 타입만 자체 정의한다.
- 새 서비스 `reportist-tales/`는 이 패키지를 별칭으로 import 한다.
  `reportist-video`의 동물 스테이지와 동물 에피소드 기능은 이후 전면 제거했고,
  이 패키지가 `reportist-tales`의 단독 엔진으로 남았다.
- 서비스명은 "이야기(tales)", 내부 재생 단위는 "장면(Sceneplay)"이다.
  창작이 아니라 **기록 재연**이므로 `SOURCE`를 필수로 검증한다.

## 재사용한 것 / 바꾼 것

| 구분 | 내용 |
| --- | --- |
| 그대로 | 동물 16종 렌더러, 물리, 발자국, 눈 파티클, 말풍선 배치, A* 길찾기, 설원 소품 10종 |
| 변경 | `OBSTACLE_SELECTORS`를 `.sv2-*`에서 `.dt-*`로 교체, `species.ts`의 i18n 타입 의존 제거 |
| 추가 | `protocol.ts`(SCENE/BEAT/LINE/SOURCE 파서), `playback.ts`(커서), React 호스트 |

## 프로토콜 차이 (뉴스 vs 장면)

| 뉴스 에피소드 | 장면 재연 |
| --- | --- |
| `TOPIC/CONTEXT/BG/Q/LINE/SUMMARY` | `TITLE/SCENE/ROLE/BEAT/LINE/SOURCE/SUMMARY` |
| 화자 = 동물 id | 화자 = `ROLE`에 등록한 역할 이름 (동물은 배우) |
| 근거 = RSS `facts` | 근거 = `SOURCE` 구절 (필수) |
| LLM 1회 생성 | 대본 정적 작성 (브라우저 LLM 0회) |

## 무대 지시(BEAT) 처리

`BEAT|actor|anchor|text`가 나오면 `resolveActors()`로 배우를 고르고,
`anchorPosition()`이 앵커를 스테이지 로컬 좌표로 바꾼 뒤
`findNearestWalkable()` → `findPath()` → `setDestination()`으로 걷게 한다.
자동 배회(`nextWanderAt`)는 무한대로 설정해 대본의 블로킹이 흐트러지지 않게 한다.

## 정확도 원칙

- 대사는 원문 구절의 번역만 사용하고, 지어낸 발화는 넣지 않는다.
- 행동은 `BEAT`(무대 지시)로 표현한다.
- 화면에 `근거: <구절>`과 "재구성된 가상 대화"를 항상 노출한다.

## 현재 장면 2개

1. 논어 학이편 1 — 공자와 제자 (펭귄·여우)
2. 삼국지 삼고초려 — 유비·제갈량·관우·장비 (펭귄·올빼미·고양이·곰)

둘 다 기존 설원 소품(해빙 웅덩이·빙산·바위·텐트)과 기존 동물만 사용한다.
장소 이름(`나무 그늘 아래`, `초당 앞 뜰`)은 `SCENE` 캡션으로만 전달하고
새 배경 오브젝트는 만들지 않는다.
