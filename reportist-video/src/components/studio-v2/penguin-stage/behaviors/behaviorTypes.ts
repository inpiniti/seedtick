import type { AnimalSpecies } from '../species.ts';
import type { StageAgent, Vec2 } from '../types.ts';

/** 티어 A (P1) — 기존 상태와 포즈 훅만으로 표현하는 아이들·반응 행동. */
export type TierABehaviorId =
  | 'idle-yawn'
  | 'idle-sneeze'
  | 'idle-shiver'
  | 'idle-shake'
  | 'idle-sleep'
  | 'idle-giggle'
  | 'idle-tailwag'
  | 'idle-earflick'
  | 'idle-sway'
  | 'move-zoomies'
  | 'move-turn'
  | 'snow-catch'
  | 'ping-react';

/** 티어 B (P2) — 소품·장면 상호작용 행동. */
export type TierBBehaviorId = 'fishing';

export type BehaviorId = TierABehaviorId | TierBBehaviorId;

export type ActionPhase = 'approach' | 'perform' | 'recover';

export type EyePose = 'open' | 'closed' | 'happy' | 'wide';
export type MouthPose = 'none' | 'open' | 'o';

/** 캔버스 벡터 도형으로만 그리는 감정 기호(G8: 이모지·폰트 금지). */
export type EmoteIconId = 'bang' | 'question' | 'heart' | 'sleep-z' | 'sweat' | 'sparkle';

/** 얼음 낚시의 세부 연출 단계. */
export type FishingStage = 'drill' | 'wait' | 'bite' | 'catch' | 'miss' | 'pack';

/** 개체에 부착되는 진행 중 행동 상태. 물리(PenguinState)와 분리해 보관한다. */
export interface AgentAction {
  id: BehaviorId;
  phase: ActionPhase;
  /** 행동 전체가 시작된 시각(performance.now() ms). */
  startedAt: number;
  /** 현재 phase에 진입한 시각(ms). */
  phaseStartedAt: number;
  /** perform 단계의 지속 시간(ms). */
  durationMs: number;
  /** approach 단계에서 이동할 목표 접지점. */
  anchor?: Vec2;
  /** 낚시 구멍·연못 수면 찌 등 행동 대상 좌표. */
  targetPoint?: Vec2;
  /** 행동 방향: 오른쪽(+1) 또는 왼쪽(-1). */
  sideDir: 1 | -1;
  /** 중앙 해빙 연못(previewRect)을 쓰는지 여부. false면 눈밭에 얼음 구멍 생성. */
  usesPond?: boolean;
  /** 결정적 연출 분기(catch vs miss 등)에 쓰는 0~1 시드. */
  seed: number;
  /** approach 정체 시 포기하는 시각(ms). */
  approachDeadlineAt?: number;
  /** 일회성 눈 퍼프 방출 중복 방지 키. */
  lastBurstKey?: string;
  /** 이 행동이 생성한 바닥 소품(얼음 구멍)의 id. */
  groundPropId?: number;
  /** 낚시 결과(catch/miss) 콜백이 이미 호출되었는지 여부. */
  resultNotified?: boolean;
}

/** 낚시 결과 콜백. 화면에 잡았다/놓쳤다 말풍선을 띄우는 데 사용한다. */
export type FishingResultHandler = (agent: StageAgent, caught: boolean) => void;

/** 낚시 중 손 소품(낚싯대·찌·물고기) 렌더링에 전달하는 파생 상태. */
export interface FishingPoseState {
  stage: FishingStage;
  /** 현재 stage 내 0~1 진행도. */
  stageT: number;
  /** 찌가 떨어지는 수면 좌표(스테이지 로컬). */
  waterPoint: Vec2;
  /** 행동 방향(+1 오른쪽, -1 왼쪽). */
  sideDir: 1 | -1;
  /** 낚싯대 휨 정도(0~1). */
  rodBend: number;
  /** 찌 수직 흔들림(px). */
  bobberOffset: number;
  /** 물고기 포물선 점프 진행도(0~1). null이면 그리지 않는다. */
  fishArcT: number | null;
  /** 잡은 물고기를 들고 기뻐하는 구간 여부. */
  holdingFish: boolean;
  /** 중앙 해빙 연못 낚시 여부. */
  usesPond: boolean;
}

/**
 * 렌더러에 넘기는 유일한 행동 확장점.
 * NEUTRAL_POSE일 때는 모든 변형·override를 건너뛰어 기존 드로잉과 픽셀 동일성을 보장한다.
 */
export interface AgentPose {
  /** 몸 전체 수직 오프셋(px). 양수가 아래, 음수가 위(점프). */
  lift: number;
  /** 몸 전체 기울기 추가분(rad). */
  tilt: number;
  /** 스쿼시/스트레치 배수. */
  scaleX: number;
  scaleY: number;
  /** 추위 떨기·눈 털기 수평 진동(px). */
  shakeX: number;
  /** 앉기 자세 블렌드(0~1). */
  sit: number;
  /** 좌/우 팔·날개 각도 override(rad). undefined면 보행 기본값 유지. */
  armL?: number;
  armR?: number;
  /** 눈 표정 override. 'open'이면 기존 깜빡임 로직 그대로 사용. */
  eyes: EyePose;
  /** 입 표정 override. 'none'이면 기존 입·부리 그대로 사용. */
  mouth: MouthPose;
  /** 볼터치 추가 강도(0~1). */
  blushBoost: number;
  /** lookOffset에 더해지는 고개·시선 회전(rad). */
  headTurn: number;
  /** 꼬리 흔들림 배수(기본 1). */
  tailBoost: number;
  /** 귀 쫑긋 추가 각도(rad). */
  earPerk: number;
  /** 머리 위 벡터 감정 아이콘. */
  emote?: {
    id: EmoteIconId;
    /** 0~1 수명 진행도. */
    t: number;
    sideDir: 1 | -1;
  };
  /** 얼음 낚시 소품 상태. */
  fishing?: FishingPoseState;
}

export const NEUTRAL_POSE: AgentPose = Object.freeze({
  lift: 0,
  tilt: 0,
  scaleX: 1,
  scaleY: 1,
  shakeX: 0,
  sit: 0,
  eyes: 'open',
  mouth: 'none',
  blushBoost: 0,
  headTurn: 0,
  tailBoost: 1,
  earPerk: 0,
});

/** 바닥에 생성되는 행동 소품(현재 P2는 얼음 낚시 구멍). */
export interface IceHoleProp {
  id: number;
  kind: 'ice-hole';
  x: number;
  y: number;
  bornAt: number;
  /** 0이면 활성 상태, 양수면 해당 시각부터 3초간 서서히 사라진다. */
  fadeStartedAt: number;
  ownerId: number;
}

export type BehaviorGroundProp = IceHoleProp;

/** 행동에서 튀는 작은 눈 퍼프 파티클. 기존 110개 눈송이와 별도 풀(최대 24개). */
export interface SnowPuff {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  bornAt: number;
  durationMs: number;
}

/** 스테이지 전체의 행동 월드 상태(바닥 소품·눈 퍼프·스케줄 타이머). */
export interface BehaviorWorld {
  groundProps: BehaviorGroundProp[];
  puffs: SnowPuff[];
  nextPropId: number;
  nextGlobalPickAt: number;
  lastPingHandledAt: number;
  pausedAt: number | null;
}

/** 행동 정의 메타데이터. */
export interface BehaviorSpec {
  id: BehaviorId;
  tier: 'A' | 'B';
  /** 소품 행동 동시 상한(최대 2)에 포함되는지 여부. */
  isPropAction: boolean;
  /** 현재 화자(선택 개체)일 때도 새로 시작할 수 있는지 여부. */
  allowWhileSpeaking: boolean;
  /** 허용 종 목록. 생략 시 16종 전체. */
  species?: ReadonlyArray<AnimalSpecies>;
  /** 가중치 보너스를 받는 선호 종. */
  preferredSpecies?: ReadonlyArray<AnimalSpecies>;
  weight: number;
  minDurationMs: number;
  maxDurationMs: number;
  /** true면 먼저 목표 지점으로 걸어간 뒤 perform 시작. */
  needsApproach: boolean;
  /** false면 자동 선택하지 않고 이벤트(우클릭 파동 등)로만 트리거. */
  autoPickable: boolean;
}
