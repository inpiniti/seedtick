import type { AnimalSpecies } from '../species.ts';
import type { BehaviorId, BehaviorSpec } from './behaviorTypes.ts';

/** P1(티어 A) + P2(얼음 낚시) 행동 정의 테이블. */
export const BEHAVIOR_CATALOG: ReadonlyArray<BehaviorSpec> = [
  // ── P1: 티어 A (소품 없음, 포즈 훅 기반) ────────────────────────────────
  {
    id: 'idle-yawn',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: false,
    weight: 1.2,
    minDurationMs: 2400,
    maxDurationMs: 2900,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-sneeze',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: false,
    weight: 1.0,
    minDurationMs: 1700,
    maxDurationMs: 2050,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-shiver',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: true,
    weight: 0.95,
    minDurationMs: 2100,
    maxDurationMs: 2700,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-shake',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: true,
    weight: 1.2,
    minDurationMs: 1550,
    maxDurationMs: 1950,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-sleep',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: false,
    preferredSpecies: ['koala', 'panda', 'cat', 'bear'],
    weight: 1.25,
    minDurationMs: 5200,
    maxDurationMs: 7400,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-giggle',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: true,
    weight: 1.25,
    minDurationMs: 2200,
    maxDurationMs: 2800,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-tailwag',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: true,
    species: ['dog', 'fox', 'squirrel', 'cat', 'raccoon'],
    preferredSpecies: ['dog', 'fox'],
    weight: 1.85,
    minDurationMs: 2300,
    maxDurationMs: 3100,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-earflick',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: true,
    species: ['rabbit', 'deer', 'cat', 'fox'],
    preferredSpecies: ['rabbit', 'deer'],
    weight: 1.6,
    minDurationMs: 1500,
    maxDurationMs: 2050,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'idle-sway',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: true,
    preferredSpecies: ['penguin', 'frog', 'owl'],
    weight: 1.1,
    minDurationMs: 2900,
    maxDurationMs: 3800,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'move-zoomies',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: false,
    preferredSpecies: ['dog', 'rabbit', 'squirrel', 'fox', 'frog'],
    weight: 0.9,
    minDurationMs: 520,
    maxDurationMs: 680,
    needsApproach: true,
    autoPickable: true,
  },
  {
    id: 'move-turn',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: true,
    preferredSpecies: ['owl', 'cat', 'deer', 'fox'],
    weight: 1.0,
    minDurationMs: 2000,
    maxDurationMs: 2550,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'snow-catch',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: false,
    preferredSpecies: ['dog', 'penguin', 'polar-bear', 'rabbit', 'frog'],
    weight: 1.2,
    minDurationMs: 2700,
    maxDurationMs: 3500,
    needsApproach: false,
    autoPickable: true,
  },
  {
    id: 'ping-react',
    tier: 'A',
    isPropAction: false,
    allowWhileSpeaking: false,
    weight: 0,
    minDurationMs: 1100,
    maxDurationMs: 1200,
    needsApproach: false,
    autoPickable: false,
  },

  // ── P2: 티어 B (얼음 낚시 ⭐) ───────────────────────────────────────────
  {
    id: 'fishing',
    tier: 'B',
    isPropAction: true,
    allowWhileSpeaking: false,
    preferredSpecies: ['penguin', 'polar-bear', 'bear', 'raccoon', 'frog'],
    weight: 3.4,
    minDurationMs: 11600,
    maxDurationMs: 11600,
    needsApproach: true,
    autoPickable: true,
  },
];

const SPEC_BY_ID = new Map<BehaviorId, BehaviorSpec>(
  BEHAVIOR_CATALOG.map((spec) => [spec.id, spec])
);

export function getBehaviorSpec(id: BehaviorId): BehaviorSpec {
  const spec = SPEC_BY_ID.get(id);
  if (!spec) {
    throw new Error(`Unknown behavior id: ${id}`);
  }
  return spec;
}

/** 특정 종과 상황에 대한 선택 가중치를 반환한다. 부적격이면 0. */
export function getBehaviorWeight(
  spec: BehaviorSpec,
  species: AnimalSpecies,
  isSpeaking: boolean,
  canStartPropAction: boolean,
  lastActionId?: BehaviorId
): number {
  if (!spec.autoPickable) return 0;
  if (spec.id === lastActionId) return 0;
  if (spec.isPropAction && !canStartPropAction) return 0;
  if (isSpeaking && !spec.allowWhileSpeaking) return 0;
  if (spec.species && !spec.species.includes(species)) return 0;

  const preferredBoost = spec.preferredSpecies?.includes(species) ? 2.4 : 1;
  return spec.weight * preferredBoost;
}
