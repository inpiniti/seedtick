# 스테이지 동물 행동 후보 리스트 (Behavior Catalog)

> **목적**: [`StudioPenguinStage.tsx`](../src/components/studio-v2/penguin-stage/StudioPenguinStage.tsx) 설원 스테이지의 16종 동물에게 말풍선 토론 외에 추가로 시킬 수 있는 행동을 모아 정리한 아이디어 목록이다. 아직 **구현 사양이 아니라 후보 풀**이며, 구현 시 이 문서에서 원하는 항목을 골라 이슈/작업으로 쪼개면 된다.
>
> **기준 코드**
> - 상태/물리: [`types.ts`](../src/components/studio-v2/penguin-stage/types.ts)의 `PenguinState` + `StageAgent.action` (`behaviors/` 모듈)
> - 렌더: [`penguinRenderer.ts`](../src/components/studio-v2/penguin-stage/penguinRenderer.ts) (`drawAgent(…, pose)`, `drawPenguin`, `drawChibiMammal`, `drawBubbles`, `drawFootprints`, `drawPing`)
> - 배경 소품: [`snowScenery.ts`](../src/components/studio-v2/penguin-stage/snowScenery.ts) (`tabular` 얼음 블록, `rock` 바위, `tent` 텐트, `pole` 극점 표식, `signpost` 표지판, `flag` 깃발 — `width < 460 || height < 340`이면 생략. 중앙 해빙 연못 `PondGeometry`는 영상 미리보기(`previewRect`)가 있을 때만 표시됨. **나무 없음**)
> - 성향/종: [`species.ts`](../src/components/studio-v2/penguin-stage/species.ts) (`ANIMAL_PERSONAS`, `ANIMAL_MBTI`, `getSpeciesGait` → `waddle | trot | hop`)
>
> **구현 현황**: P0(기반·포즈 훅) + P1(티어 A 아이들·반응 13종) + P2(얼음 낚시 ⭐) 구현 완료 (`src/components/studio-v2/penguin-stage/behaviors/`, `npm run verify:behaviors`). P3~P6은 후보 풀로 유지.
>
> **전제/가드레일**: 브라우저 LLM 호출 0회 유지 · 7개 로케일 UI 문자열은 `src/i18n/ui/*`에 번역 추가 · `reducedMotion` 존중 · 영상 내보내기(`isExporting`) 중 타이머 일시정지 로직 재사용 · `isProcessing`(영상 분석 중)에도 행동이 멈추지 않게 유지.

---

## 1. 난이도 티어

| 티어 | 의미 | 예시 |
| :--- | :--- | :--- |
| **A** | 기존 `PenguinState` 필드만으로 가능. 새 상태/소품 거의 없음 | 두리번, 눈 깜빡, 날갯짓, 스쿼시 점프, 시선 추적 |
| **B** | 새 행동 상태 + 소품 그리기 1~2종 추가 | 낚시, 먹기, 컵 마시기, 눈뭉치 |
| **C** | **여러 개체 간 타이밍 조율** 필요 | 하이파이브, 눈싸움, 달리기 시합, 숨바꼭질 |
| **D** | 에피소드 대본/메타데이터와 연동 | 감정 태그 기반 제스처, 발언권 손들기 |

> 낚시는 **티어 B**다. 얼음 구멍이 이미 그려져 있고, 낚싯대(선 + 막대)와 물고기 튀어오름만 추가하면 된다.

---

## 2. 행동 리스트

### 2.1 기본·정적 행동 (Idle / Emotion) — 티어 A

| ID | 행동 | 설명 | 활용할 기존 상태 |
| :--- | :--- | :--- | :--- |
| `idle-look` | 두리번거리기 | 정지 시 좌우로 시선을 돌림 | `lookOffset`, `lookTarget`, `nextIdleAt`, `idleUntil` |
| `idle-blink` | 눈 깜빡임 | 간헐적으로 눈 감았다 뜸 | `nextBlinkAt`, `blinkUntil` |
| `idle-flap` | 날갯짓 / 팔 휘두르기 | 펭귄은 날개, 포유류는 앞발 살짝 | `flapUntil`, `drawCozyFlipper`, `drawMammalArms` |
| `idle-squash` | 통통 튀기 | 착지 순간 스쿼시&스트레치 | `squash` |
| `idle-yawn` | 하품 | 입 벌림 + 눈 감음 + 몸 뒤로 젖힘 | `blinkUntil` 확장 |
| `idle-sneeze` | 재채기 | 몸 앞으로 휘청 + 작은 눈 파티클 | `squash` 확장 |
| `idle-shiver` | 추위에 떨기 | 미세 진동 + 몸 움츠림 | `moveBlend` 변형 |
| `idle-shake` | 눈 털기 | 몸 좌우 흔들어 눈송이 튀김 | `stepParticles` 연동 |
| `idle-sleep` | 졸음 / 선잠 | 눈 감고 고개 끄덕, Z 파티클 | `blinkUntil`, `idleUntil` |
| `idle-giggle` | 웃음 | 볼터치(`blush`) 진하게 + 몸 통통 | `blush` 컬러 |
| `idle-scratch` | 긁기 | 뒷발로 귀/옆구리 긁음 | `walkCycle` 변형 |
| `idle-tailwag` | 꼬리 흔들기 | 강아지·여우·다람쥐 꼬리 shake | `drawSpeciesTail` |
| `idle-earflick` | 귀 쫑긋 | 사슴·토끼·고양이 귀 반응 | `traceCatHeadWithEars` 등 |
| `idle-sway` | 몸 흔들기(춤) | 좌우 리듬 스웨이 | `walkCycle` |

### 2.2 이동·탐색 (Locomotion) — 티어 A

| ID | 행동 | 설명 | 활용할 기존 상태 |
| :--- | :--- | :--- | :--- |
| `move-wander` | 자동 배회 | 이미 구현된 랜덤 배회 | `isWandering`, `wanderGoal`, `nextWanderAt` |
| `move-to-target` | 목표 지점 걸어가기 | 클릭/우클릭 지점으로 웨이포인트 이동 | `waypoints`, `target` |
| `move-gait` | 종별 걸음걸이 | waddle(펭귄·곰) / trot(고양이·여우) / hop(토끼·개구리) | `getSpeciesGait()` |
| `move-zoomies` | 갑자기 뛰어놀기 | 짧은 고속 질주 후 급정지 | `moveBlend`, `squash` |
| `move-backstep` | 뒤로 물러나기 | 반박할 때 살짝 뒤로 | `heading` 반전 |
| `move-turn` | 뒤돌아보기 | 몸은 유지, 머리만 180° | `heading` + `lookOffset` |
| `move-follow` | 화자 따라가기 | 발언 동물 주변으로 살짝 이동 | `waypoints` (티어 C) |
| `move-lineup` | 일렬/원형 정렬 | 토론 시작 시 원형으로 착석 | `navigationGrid.ts` (티어 C) |

### 2.3 소품·장면 상호작용 (Prop-based) — 티어 B ⭐

| ID | 행동 | 설명 | 필요한 것 |
| :--- | :--- | :--- | :--- |
| **`fishing`** | **얼음 낚시** ⭐ (구현됨) | 연못이 있으면 물가에서, 없으면 눈밭에 작은 얼음 구멍을 뚫고 앉아 낚싯대 드리움 → 입질(`!`) → 물고기 튀어오름(`♥`/`✦`) 또는 꽝(`💧`) | `getPondGeometry()`(선택), 얼음 구멍(`drawIceHole`), 낚싯대·찌·물고기(`drawFishingProp`) |
| `skating` | 얼음 스케이트 | 연못(`previewRect`)이 있을 때 물가·수면 위 활주 | 연못 영역 판정, 스케이트 날 그리기 |
| `belly-slide` | 배로 미끄러지기 | 펭귄 시그니처. 눈 위에서 배로 활주 | `drawPenguin` 자세 변형 |
| `snowball` | 눈뭉치 만들기 | 앞발로 눈을 뭉쳐 공 생성 | 눈 퍼프, 눈뭉치 객체 |
| `snow-fight` | 눈싸움 | 눈뭉치 던지기 + 맞은 동물 놀람 | 눈 퍼프, 개체 간 이벤트 (티어 C) |
| `snowman` | 눈사람 만들기 | 눈뭉치 2단 쌓고 돌 눈 + 목도리 | 바닥 소품 (화면당 1개 제한) |
| `flag-wave` | 깃대 흔들기 (나무 흔들기 대체) | `flag`/`pole` 옆에서 깃대를 잡고 흔들기 | `getSceneryProps()` 깃발 좌표 |
| `block-sit` | 얼음 블록 올라앉기 (나무 오르기 대체) | 코알라·다람쥐·고양이가 `tabular` 얼음 블록 위에 올라앉기 | `tabular` 좌표 + y 정렬 |
| `sign-read` | 표지판 읽기 | `signpost` 앞에서 고개 갸웃 + `?` | `signpost` 좌표 |
| `lantern-warm` | 텐트 앞 랜턴 손 쬐기 (모닥불 대체) | 텐트 입구 앞에 앉아 휴대용 랜턴에 손을 데움 | 플랫 랜턴 소품, 텐트 좌표 |
| `drink` | 코코아/차 마시기 | 컵을 들고 한 모금, 김(스팀) 연출 | 컵 소품, 스팀 파티클 |
| `eat` | 먹기 | 곰=꿀, 판다=대나무, 다람쥐=견과, 토끼=당근 | 먹이 소품, 입 모션 |
| `berry-pick` | 열매 따기 | 나무/관목에서 열매를 따서 볼에 넣기 | 나무 좌표 |
| `sit` | 앉기 | 낚시·먹기·대화의 기본 자세 | `squash` 변형 |
| `lie-down` | 눕기 | 판다·고양이가 옆으로 누움 | 자세 전환 |
| `costume` | 착장 | 모자·스카프·안대 등 코스메틱 | `getAgentTheme` 확장 |

### 2.4 사회적 상호작용 (Social) — 티어 C

| ID | 행동 | 설명 |
| :--- | :--- | :--- |
| `greet` | 인사하기 | 머리 끄덕 / 꼬리 흔들 / 앞발 들기 |
| `highfive` | 하이파이브 | 두 개체가 손을 맞대고 통통 튀기 |
| `pat` | 쓰다듬기 | 클릭한 동물을 다른 동물이 쓰다듬음 |
| `mirror` | 따라하기 | 옆 동물의 동작을 0.5초 뒤 흉내 |
| `push` | 장난으로 밀기 | 살짝 밀고 받은 쪽이 비틀거림 |
| `race` | 달리기 시합 | 2~3마리가 목표 지점까지 경주 |
| `gift` | 선물 주기 | 눈뭉치/열매를 건네고 받은 쪽이 기뻐함 |
| `gaze-at-speaker` | 화자 바라보기 | 발언 중일 때 다른 동물들이 화자 쪽으로 시선 전환 |
| `nod` / `shake-head` | 고개 끄덕 / 젓기 | 동의 / 반박 제스처 |
| `circle-up` | 원형 모이기 | 에피소드 시작 시 토론 원형으로 모임 |
| `cheer` | 박수 / 환호 | 정리 멘트 후 다 같이 통통 튀기 |

### 2.5 대화 연동 제스처 (Talk-linked) — 티어 D

| ID | 행동 | 설명 |
| :--- | :--- | :--- |
| `speak-pose` | 발언 자세 | 말하는 동물이 살짝 앞으로 나오고 앞발을 내밀며 강조 |
| `think` | 생각 중 | 말풍선에 `…` / `?`, 고개 갸웃 |
| `surprise` | 놀람 | 눈 커짐 + 뒤로 튀기 + `!` 파티클 |
| `emote-particle` | 감정 이펙트 | 하트·별·물음표·느낌표가 말풍선 옆에 떠오름 |
| `hand-raise` | 손들기 | 발언권 요청 제스처 (여러 마리가 동시에 손듦) |
| `summary-pose` | 정리 포즈 | `mbti: '정리'` 말풍선과 함께 박수/고개 끄덕 |
| `reaction-chain` | 리액션 연쇄 | 한 마리 발언 → 옆 동물이 0.3초 뒤 리액션 |

> **권장 구현 방식**: LLM 호출을 늘리지 않기 위해 감정/제스처는 **에피소드 대본 라인에 메타 필드로 미리 생성**한다. 예: `{ speaker, text, emotion: 'surprise', gesture: 'jump' }`. 배치 스크립트(`generate-animal-episodes.mjs`)의 파이프 포맷에 `EMO|` 라인을 추가하면 프론트는 추가 네트워크 없이 제스처를 재생할 수 있다.

### 2.6 환경·날씨 반응 (Weather) — 티어 A~B

| ID | 행동 | 설명 |
| :--- | :--- | :--- |
| `snow-catch` | 눈 받아먹기 | 혀를 내밀어 눈송이를 받음 |
| `snow-cover` | 눈 뒤집어쓰기 | 나무 눈사태(2.3)와 연동 |
| `wind-blow` | 바람에 날리기 | 털/귀가 바람 방향으로 눌림 |
| `footprint` | 발자국 남기기 | 이미 구현 (`drawFootprints`) |
| `ping-react` | 파동에 놀람 | 우클릭 `Ping`이 가까워지면 깜짝 + 뒤로 점프 |
| `shadow` | 그림자 길이 변화 | 시간대/광원에 따른 그림자 (티어 B) |

### 2.7 Species 시그니처 (종별 특화) — 티어 A~B

| 동물 | 시그니처 행동 |
| :--- | :--- |
| 펭귄 | 배 미끄러지기, 날갯짓 댄스, 얼음 낚시의 주인공 |
| 고양이 | 상자/둔덕에 앉기, 꼬리 감기, 반짝이는 것 쫓기 |
| 강아지 | 꼬리 세게 흔들기, 공 물어오기, 앞발 흔들기 |
| 토끼 | 폴짝폴짝, 귀 쫑긋, 당근 먹기 |
| 곰 | 꿀 먹기, 나무 기어오르기, 겨울잠 |
| 여우 | 살짝 숨기, 꼬리로 얼굴 가리기, 장난기 반박 |
| 판다 | 누워서 대나무 씹기, 나무 매달리기 |
| 코알라 | 나무에 매달려 잠, 느리게 깜빡 |
| 다람쥐 | 볼에 견과 가득, 폴짝 이동, 나무 위 저장 |
| 너구리 | 물건 뒤적이기, 손 씻기(눈으로 비비기) |
| 북극곰 | 얼음 위 굴러가기, 연못가 낚시 |
| 올빼미 | 머리 크게 돌리기, 눈 반짝, 밤에 깨어있기 |
| 사슴 | 귀 쫑긋, 뿔로 눈 털기, 조용히 두리번 |
| 코끼리 | 코로 물/눈 뿌리기, 코 흔들며 인사 |
| 고슴도치 | 가시 움츠리기, 등에 열매 싣기 |
| 개구리 | 폴짝, 혀 내밀기, 연못가에 앉아 노래 |

---

## 3. 추천 우선 구현 세트 (낚시 포함)

| 순위 | 행동 | 이유 |
| :---: | :--- | :--- |
| 1 | **`fishing` (얼음 낚시)** | 얼음 구멍이 이미 있어 추가 드로잉이 작고, "동물이 뭔가 한다"는 요구에 가장 직관적. 말풍선과도 잘 어울림 |
| 2 | `gaze-at-speaker` + `nod`/`shake-head` | 토론 몰입도가 가장 크게 오르는 티어 A 변경 |
| 3 | `idle-shake` / `snow-catch` | 눈 파티클 재사용으로 저비용 |
| 4 | `eat` (종별 먹이) | MBTI·페르소나와 조합해 개성 강조 |
| 5 | `ping-react` | 우클릭 존재감 강화 (기존 `Ping` 활용) |
| 6 | `skating` / `belly-slide` | 연못을 더 자주 쓰게 만들어 장면이 살아남 |
| 7 | `emote-particle` + 대본 `EMO|` 메타 | 티어 D 기반 마련, LLM 호출 0회 유지 |
| 8 | `highfive` / `cheer` | 에피소드 마무리 연출 |

---

## 4. 구현 시 주의점

1. **상태 위치**: 새 행동 상태는 `PenguinState`에 추가하지 말고 `StageAgent`에 `action?: { type: BehaviorId; startedAt: number; durationMs: number; target?: Vec2 }` 형태로 두는 편이 낫다. 물리(이동)와 표현(행동)을 분리하면 기존 `stepPhysics`를 건드리지 않는다.
2. **렌더 순서**: 소품은 `getSceneryProps()`의 `SceneryDrawable[]`에 넣어 `y` 정렬을 타도록 한다. 낚싯대/물고기도 동물과 같은 레이어에 넣어 앞뒤 가림이 자연스럽게 한다.
3. **말풍선 충돌**: `bubblePlacement.ts`의 배치 로직이 동물 위치를 기준으로 하므로, 낚시처럼 오래 앉아있는 행동은 말풍선이 얼음 구멍을 가리지 않게 오프셋 조정이 필요할 수 있다.
4. **다국어**: 새 말풍선/버튼/파티클 라벨은 `src/i18n/ui/{en,ja,zh,es,fr,de}.ts`에 7개 언어 키를 함께 추가한다. 한국어 하드코딩 금지.
5. **내보내기/일시정지**: `document.hidden`, `isExporting` 시 애니메이션 타이머를 멈추는 기존 분기를 모든 새 행동도 따라야 한다. 낚시처럼 `now - startedAt`으로 진행도를 계산하면 복귀 시 자연스럽게 이어진다.
6. **쿼터**: 행동을 위해 브라우저에서 LLM을 호출하지 않는다. 감정/제스처 정보는 사전 생성 에피소드의 대본 메타로 처리한다 (2.5 참고).
7. **성능**: 파티클 수는 기존 `PARTICLE_COUNT = 110`을 넘지 않게 하고, 개체 수(기본 12~16마리)에 비례한 추가 드로잉은 1프레임당 상수 시간으로 유지한다.
