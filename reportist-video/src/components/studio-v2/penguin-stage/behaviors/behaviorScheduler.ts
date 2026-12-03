import {
  EDGE_MARGIN,
  findNearestWalkable,
  findPath,
  isCellWalkable,
  isPointInObstacle,
  type NavGrid,
} from '../navigationGrid.ts';
import { setDestination } from '../penguinPhysics.ts';
import type { PondGeometry } from '../snowScenery.ts';
import type { AnimalSpecies } from '../species.ts';
import type { Ping, StageAgent, Vec2 } from '../types.ts';
import { BEHAVIOR_CATALOG, getBehaviorSpec, getBehaviorWeight } from './behaviorCatalog.ts';
import { spawnSnowPuffs, stepSnowPuffs } from './behaviorEffects.ts';
import { FISHING_TIMELINE } from './behaviorPose.ts';
import { ICE_HOLE_FADE_MS } from './behaviorProps.ts';
import type {
  AgentAction,
  BehaviorId,
  BehaviorWorld,
  FishingResultHandler,
} from './behaviorTypes.ts';

const RECOVER_DURATION_MS = 320;
const MIN_COOLDOWN_MS = 8000;
const COOLDOWN_JITTER_MS = 7000;
const GLOBAL_PICK_MIN_MS = 650;
const GLOBAL_PICK_JITTER_MS = 750;
const APPROACH_TIMEOUT_MS = 8500;
const PING_REACT_RADIUS = 115;
const MAX_PING_REACTORS = 4;
const ZOOMIES_SPEED_SCALE = 1.85;

export function createBehaviorWorld(): BehaviorWorld {
  return {
    groundProps: [],
    puffs: [],
    nextPropId: 1,
    nextGlobalPickAt: 0,
    lastPingHandledAt: -1,
    pausedAt: null,
  };
}

/** 동시 활성 행동 상한: ⌈N / 3⌉. */
export function getMaxConcurrentActions(agentCount: number): number {
  return Math.max(1, Math.ceil(agentCount / 3));
}

/** 동시 소품 행동(낚시 등) 상한: 최대 2마리. */
export function getMaxConcurrentPropActions(agentCount: number): number {
  return agentCount >= 6 ? 2 : 1;
}

/**
 * 영상 내보내기·탭 숨김으로 루프가 멈췄다가 재개될 때
 * 멈춘 시간만큼 모든 행동/소품/파티클 타임스탬프를 밀어 자연스럽게 이어간다.
 */
export function shiftBehaviorTimestamps(
  agents: ReadonlyArray<StageAgent>,
  world: BehaviorWorld,
  deltaMs: number
): void {
  if (deltaMs <= 0) return;
  for (const agent of agents) {
    if (agent.action) {
      agent.action.startedAt += deltaMs;
      agent.action.phaseStartedAt += deltaMs;
      if (agent.action.approachDeadlineAt !== undefined) {
        agent.action.approachDeadlineAt += deltaMs;
      }
    }
    if (agent.actionCooldownUntil !== undefined) {
      agent.actionCooldownUntil += deltaMs;
    }
  }
  for (const prop of world.groundProps) {
    prop.bornAt += deltaMs;
    if (prop.fadeStartedAt > 0) prop.fadeStartedAt += deltaMs;
  }
  for (const puff of world.puffs) {
    puff.bornAt += deltaMs;
  }
  if (world.nextGlobalPickAt > 0) world.nextGlobalPickAt += deltaMs;
}

/** 개체가 소유한 얼음 구멍을 서서히 사라지는(fade) 상태로 전환한다. */
function releaseOwnedGroundProp(
  agent: StageAgent,
  world: BehaviorWorld,
  now: number
): void {
  const propId = agent.action?.groundPropId;
  if (propId === undefined) return;
  const prop = world.groundProps.find((p) => p.id === propId);
  if (prop && prop.fadeStartedAt === 0) {
    prop.fadeStartedAt = now;
  }
}

/** 사용자 이동 명령 등으로 진행 중인 행동을 즉시 해제한다. */
export function cancelAgentAction(
  agent: StageAgent,
  world: BehaviorWorld,
  now: number,
  cooldownMs = 4500
): void {
  if (!agent.action) return;
  releaseOwnedGroundProp(agent, world, now);
  agent.lastActionId = agent.action.id;
  agent.action = undefined;
  agent.actionCooldownUntil = Math.max(agent.actionCooldownUntil ?? 0, now + cooldownMs);
}

/** move-zoomies 중에는 보행 속도를 높인다. */
export function getAgentSpeedScale(
  agent: StageAgent,
  isSelected: boolean,
  npcSpeedScale: number
): number {
  if (agent.action?.id === 'move-zoomies' && agent.action.phase === 'approach') {
    return ZOOMIES_SPEED_SCALE;
  }
  return isSelected ? 1 : npcSpeedScale;
}

function isPointInsidePond(pond: PondGeometry, x: number, y: number, margin = 0): boolean {
  const nx = Math.abs(x - pond.cx) / Math.max(1, pond.a + margin);
  const ny = Math.abs(y - pond.cy) / Math.max(1, pond.b + margin);
  return Math.pow(nx, 2.8) + Math.pow(ny, 2.8) < 1;
}

function isPointClearOfObstacles(grid: NavGrid, x: number, y: number, pad = 12): boolean {
  if (x < EDGE_MARGIN + pad || x > grid.width - EDGE_MARGIN - pad) return false;
  if (y < 48 || y > grid.height - EDGE_MARGIN - pad) return false;
  for (const o of grid.obstacles) {
    if (x > o.left - pad * 0.4 && x < o.right + pad * 0.4 && y > o.top - pad * 0.4 && y < o.bottom + pad * 0.4) {
      return false;
    }
  }
  return true;
}

function isFishingSpotFree(
  anchor: Vec2,
  waterPoint: Vec2,
  agent: StageAgent,
  agents: ReadonlyArray<StageAgent>,
  world: BehaviorWorld
): boolean {
  for (const prop of world.groundProps) {
    if (Math.hypot(prop.x - waterPoint.x, prop.y - waterPoint.y) < 42) return false;
    if (Math.hypot(prop.x - anchor.x, prop.y - anchor.y) < 28) return false;
  }
  for (const other of agents) {
    if (other.id === agent.id) continue;
    if (Math.hypot(other.physics.x - anchor.x, other.physics.y - anchor.y) < 32) return false;
    if (Math.hypot(other.physics.x - waterPoint.x, other.physics.y - waterPoint.y) < 24) return false;
    if (other.action?.anchor && Math.hypot(other.action.anchor.x - anchor.x, other.action.anchor.y - anchor.y) < 44) {
      return false;
    }
    if (
      other.action?.targetPoint &&
      Math.hypot(other.action.targetPoint.x - waterPoint.x, other.action.targetPoint.y - waterPoint.y) < 44
    ) {
      return false;
    }
  }
  return true;
}

export interface FishingSpot {
  anchor: Vec2;
  waterPoint: Vec2;
  sideDir: 1 | -1;
  usesPond: boolean;
}

/**
 * 낚시할 자리와 수면/얼음 구멍 좌표를 고른다.
 * 중앙 해빙 연못(pond)이 있으면 상단·좌우 물가를 우선 시도하고,
 * 없으면(또는 물가가 붐비면) 눈밭 빈 곳에 작은 얼음 구멍을 뚫을 자리를 찾는다.
 */
export function findFishingSpot(
  agent: StageAgent,
  agents: ReadonlyArray<StageAgent>,
  world: BehaviorWorld,
  grid: NavGrid,
  pond: PondGeometry | null,
  rng: () => number
): FishingSpot | null {
  if (grid.width < 200 || grid.height < 180) return null;

  // 1. 중앙 연못이 있으면 연못 좌·우·상단 물가(장애물 AABB 바깥쪽)를 우선 시도
  if (pond) {
    const shoreCandidates: Array<{ rawAnchor: Vec2; waterPoint: Vec2 }> = [
      // 왼쪽 물가 (상/중/하)
      {
        rawAnchor: { x: pond.cx - pond.a - 16, y: pond.cy - pond.b * 0.28 },
        waterPoint: { x: pond.cx - pond.a + 10, y: pond.cy - pond.b * 0.28 + 6 },
      },
      {
        rawAnchor: { x: pond.cx - pond.a - 16, y: pond.cy + pond.b * 0.12 },
        waterPoint: { x: pond.cx - pond.a + 10, y: pond.cy + pond.b * 0.12 + 6 },
      },
      // 오른쪽 물가 (상/중)
      {
        rawAnchor: { x: pond.cx + pond.a + 16, y: pond.cy - pond.b * 0.28 },
        waterPoint: { x: pond.cx + pond.a - 10, y: pond.cy - pond.b * 0.28 + 6 },
      },
      {
        rawAnchor: { x: pond.cx + pond.a + 16, y: pond.cy + pond.b * 0.12 },
        waterPoint: { x: pond.cx + pond.a - 10, y: pond.cy + pond.b * 0.12 + 6 },
      },
      // 상단 물가 (좌/우)
      {
        rawAnchor: { x: pond.cx - pond.a * 0.35, y: pond.cy - pond.b - 14 },
        waterPoint: { x: pond.cx - pond.a * 0.35 + 10, y: pond.cy - pond.b + 10 },
      },
      {
        rawAnchor: { x: pond.cx + pond.a * 0.35, y: pond.cy - pond.b - 14 },
        waterPoint: { x: pond.cx + pond.a * 0.35 - 10, y: pond.cy - pond.b + 10 },
      },
    ];
    const startIdx = Math.floor(rng() * shoreCandidates.length);
    for (let i = 0; i < shoreCandidates.length; i++) {
      const cand = shoreCandidates[(startIdx + i) % shoreCandidates.length]!;
      const anchor = findNearestWalkable(grid, cand.rawAnchor);
      if (Math.hypot(anchor.x - cand.rawAnchor.x, anchor.y - cand.rawAnchor.y) > 28) continue;
      if (Math.hypot(anchor.x - agent.physics.x, anchor.y - agent.physics.y) > 320) continue;

      const waterPoint = cand.waterPoint;
      if (!isPointInsidePond(pond, waterPoint.x, waterPoint.y, -2)) continue;
      const rodDist = Math.hypot(waterPoint.x - anchor.x, waterPoint.y - anchor.y);
      if (rodDist < 14 || rodDist > 46) continue;

      if (!isFishingSpotFree(anchor, waterPoint, agent, agents, world)) continue;
      const sideDir: 1 | -1 = waterPoint.x >= anchor.x ? 1 : -1;
      return { anchor, waterPoint, sideDir, usesPond: true };
    }
  }

  // 2. 연못이 없거나 자리가 없으면 눈밭에 얼음 구멍을 뚫는다.
  const firstDir: 1 | -1 = rng() < 0.5 ? 1 : -1;
  const tryAtAnchor = (anchor: Vec2): FishingSpot | null => {
    if (!isCellWalkable(grid, anchor) || isPointInObstacle(grid, anchor)) return null;
    for (const dir of [firstDir, (-firstDir as 1 | -1)] as const) {
      const waterPoint = { x: anchor.x + dir * 22, y: anchor.y + 8 };
      if (!isPointClearOfObstacles(grid, waterPoint.x, waterPoint.y, 12)) continue;
      if (pond && isPointInsidePond(pond, waterPoint.x, waterPoint.y, 8)) continue;
      if (!isFishingSpotFree(anchor, waterPoint, agent, agents, world)) continue;
      return { anchor, waterPoint, sideDir: dir, usesPond: false };
    }
    return null;
  };

  // 현재 위치에서 바로 낚시할 수 있으면 35% 확률로 제자리 낚시
  if (rng() < 0.35) {
    const here = tryAtAnchor({ x: agent.physics.x, y: agent.physics.y });
    if (here) return here;
  }

  for (let attempt = 0; attempt < 16; attempt++) {
    const angle = rng() * Math.PI * 2;
    const dist = 36 + rng() * 140;
    const raw = {
      x: Math.max(EDGE_MARGIN + 24, Math.min(grid.width - EDGE_MARGIN - 24, agent.physics.x + Math.cos(angle) * dist)),
      y: Math.max(58, Math.min(grid.height - EDGE_MARGIN - 24, agent.physics.y + Math.sin(angle) * dist)),
    };
    const anchor = findNearestWalkable(grid, raw);
    if (Math.hypot(anchor.x - raw.x, anchor.y - raw.y) > 26) continue;
    const spot = tryAtAnchor(anchor);
    if (spot) return spot;
  }

  return tryAtAnchor({ x: agent.physics.x, y: agent.physics.y });
}

function findZoomiesTarget(agent: StageAgent, grid: NavGrid, rng: () => number): Vec2 | null {
  for (let attempt = 0; attempt < 12; attempt++) {
    const angle = rng() * Math.PI * 2;
    const dist = 60 + rng() * 90;
    const raw = {
      x: Math.max(EDGE_MARGIN + 16, Math.min(grid.width - EDGE_MARGIN - 16, agent.physics.x + Math.cos(angle) * dist)),
      y: Math.max(52, Math.min(grid.height - EDGE_MARGIN - 16, agent.physics.y + Math.sin(angle) * dist)),
    };
    const goal = findNearestWalkable(grid, raw);
    const actualDist = Math.hypot(goal.x - agent.physics.x, goal.y - agent.physics.y);
    if (actualDist < 42) continue;
    if (Math.hypot(goal.x - raw.x, goal.y - raw.y) > 24) continue;
    return goal;
  }
  return null;
}

/** 우클릭 파동(Ping) 반경 내 아이들 개체가 깜짝 반응한다. */
export function triggerPingReaction(
  agents: ReadonlyArray<StageAgent>,
  world: BehaviorWorld,
  ping: Ping,
  selectedSpecies: AnimalSpecies,
  now: number,
  rng: () => number = Math.random
): number {
  const candidates = agents
    .filter((agent) => {
      if (agent.species === selectedSpecies) return false;
      if (agent.physics.waypoints.length > 0) return false;
      if (agent.action && agent.action.id === 'fishing') return false;
      const dist = Math.hypot(agent.physics.x - ping.x, agent.physics.y - ping.y);
      return dist <= PING_REACT_RADIUS;
    })
    .sort(
      (a, b) =>
        Math.hypot(a.physics.x - ping.x, a.physics.y - ping.y) -
        Math.hypot(b.physics.x - ping.x, b.physics.y - ping.y)
    )
    .slice(0, MAX_PING_REACTORS);

  const spec = getBehaviorSpec('ping-react');
  for (const agent of candidates) {
    if (agent.action) releaseOwnedGroundProp(agent, world, now);
    const sideDir: 1 | -1 = agent.physics.x >= ping.x ? 1 : -1;
    const durationMs = spec.minDurationMs + rng() * (spec.maxDurationMs - spec.minDurationMs);
    agent.action = {
      id: 'ping-react',
      phase: 'perform',
      startedAt: now,
      phaseStartedAt: now,
      durationMs,
      sideDir,
      seed: rng(),
    };
    agent.physics.squash = Math.min(1, agent.physics.squash + 0.45);
    agent.physics.nextWanderAt = Math.max(agent.physics.nextWanderAt, now + durationMs + 1400);
  }
  return candidates.length;
}

/** 개체 하나에 대해 다음 자동 행동을 가중치 기반으로 선택한다. */
export function pickBehaviorForAgent(
  agent: StageAgent,
  isSpeaking: boolean,
  canStartPropAction: boolean,
  rng: () => number = Math.random
): BehaviorId | null {
  const weighted: Array<{ id: BehaviorId; weight: number }> = [];
  let total = 0;
  for (const spec of BEHAVIOR_CATALOG) {
    const w = getBehaviorWeight(
      spec,
      agent.species,
      isSpeaking,
      canStartPropAction,
      agent.lastActionId
    );
    if (w > 0) {
      weighted.push({ id: spec.id, weight: w });
      total += w;
    }
  }
  if (total <= 0) return null;

  let roll = rng() * total;
  for (const item of weighted) {
    roll -= item.weight;
    if (roll <= 0) return item.id;
  }
  return weighted[weighted.length - 1]?.id ?? null;
}

function finishAction(
  agent: StageAgent,
  world: BehaviorWorld,
  now: number,
  rng: () => number
): void {
  const action = agent.action;
  if (!action) return;
  releaseOwnedGroundProp(agent, world, now);
  agent.lastActionId = action.id;
  agent.action = undefined;
  agent.actionCooldownUntil = now + MIN_COOLDOWN_MS + rng() * COOLDOWN_JITTER_MS;
}

function enterFishingPerform(
  agent: StageAgent,
  action: AgentAction,
  world: BehaviorWorld,
  now: number
): void {
  action.phase = 'perform';
  action.phaseStartedAt = now;
  action.approachDeadlineAt = undefined;
  agent.physics.waypoints.length = 0;
  agent.physics.target = null;
  agent.physics.isWandering = false;
  agent.physics.nextWanderAt = Math.max(agent.physics.nextWanderAt, now + action.durationMs + 2500);

  if (!action.usesPond && action.targetPoint) {
    const propId = world.nextPropId++;
    action.groundPropId = propId;
    world.groundProps.push({
      id: propId,
      kind: 'ice-hole',
      x: action.targetPoint.x,
      y: action.targetPoint.y,
      bornAt: now,
      fadeStartedAt: 0,
      ownerId: agent.id,
    });
  }
}

function startAction(
  agent: StageAgent,
  id: BehaviorId,
  agents: ReadonlyArray<StageAgent>,
  world: BehaviorWorld,
  grid: NavGrid,
  pond: PondGeometry | null,
  now: number,
  rng: () => number
): boolean {
  const spec = getBehaviorSpec(id);
  const durationMs = spec.minDurationMs + rng() * (spec.maxDurationMs - spec.minDurationMs);
  const seed = rng();

  if (id === 'fishing') {
    const spot = findFishingSpot(agent, agents, world, grid, pond, rng);
    if (!spot) return false;

    const action: AgentAction = {
      id: 'fishing',
      phase: 'approach',
      startedAt: now,
      phaseStartedAt: now,
      durationMs,
      anchor: spot.anchor,
      targetPoint: spot.waterPoint,
      sideDir: spot.sideDir,
      usesPond: spot.usesPond,
      seed,
      approachDeadlineAt: now + APPROACH_TIMEOUT_MS,
    };

    const dist = Math.hypot(spot.anchor.x - agent.physics.x, spot.anchor.y - agent.physics.y);
    if (dist <= 14) {
      agent.action = action;
      enterFishingPerform(agent, action, world, now);
      return true;
    }

    const path = findPath(grid, { x: agent.physics.x, y: agent.physics.y }, spot.anchor);
    if (path.length === 0) return false;
    setDestination(agent.physics, path, spot.anchor, now);
    agent.isWandering = false;
    agent.wanderGoal = spot.anchor;
    agent.action = action;
    return true;
  }

  if (id === 'move-zoomies') {
    const goal = findZoomiesTarget(agent, grid, rng);
    if (!goal) return false;
    const path = findPath(grid, { x: agent.physics.x, y: agent.physics.y }, goal);
    if (path.length === 0) return false;
    setDestination(agent.physics, path, goal, now);
    agent.isWandering = false;
    agent.wanderGoal = goal;
    agent.action = {
      id: 'move-zoomies',
      phase: 'approach',
      startedAt: now,
      phaseStartedAt: now,
      durationMs,
      anchor: goal,
      sideDir: goal.x >= agent.physics.x ? 1 : -1,
      seed,
      approachDeadlineAt: now + 3800,
    };
    return true;
  }

  agent.action = {
    id,
    phase: 'perform',
    startedAt: now,
    phaseStartedAt: now,
    durationMs,
    sideDir: rng() < 0.5 ? 1 : -1,
    seed,
  };
  agent.physics.nextWanderAt = Math.max(agent.physics.nextWanderAt, now + durationMs + 1800);
  return true;
}

function emitActionPuffs(
  agent: StageAgent,
  action: AgentAction,
  world: BehaviorWorld,
  now: number,
  reducedMotion: boolean,
  rng: () => number
): void {
  if (reducedMotion) return;
  const elapsed = now - action.phaseStartedAt;
  const t = action.durationMs > 0 ? elapsed / action.durationMs : 1;

  if (action.id === 'move-zoomies' && action.phase === 'approach') {
    const bucket = Math.floor(elapsed / 180);
    const key = `zoom:${bucket}`;
    if (action.lastBurstKey !== key && Math.hypot(agent.physics.vx, agent.physics.vy) > 20) {
      action.lastBurstKey = key;
      spawnSnowPuffs(world.puffs, agent.physics.x, agent.physics.y - 1, 2, now, rng, 18, -16);
    }
    return;
  }

  if (action.phase !== 'perform') return;

  if (action.id === 'idle-sneeze' && t >= 0.36 && action.lastBurstKey !== 'sneeze') {
    action.lastBurstKey = 'sneeze';
    spawnSnowPuffs(
      world.puffs,
      agent.physics.x + action.sideDir * 7,
      agent.physics.y - 18,
      4,
      now,
      rng,
      26,
      -20
    );
  } else if (action.id === 'idle-shake') {
    const bucket = t >= 0.52 ? 'shake2' : t >= 0.22 ? 'shake1' : '';
    if (bucket && action.lastBurstKey !== bucket) {
      action.lastBurstKey = bucket;
      spawnSnowPuffs(world.puffs, agent.physics.x, agent.physics.y - 16, 3, now, rng, 34, -22);
    }
  } else if (action.id === 'fishing') {
    const water = action.targetPoint;
    if (!water) return;
    if (!action.usesPond && elapsed >= 150 && elapsed < FISHING_TIMELINE.DRILL_END) {
      const bucket = elapsed >= 420 ? 'drill2' : 'drill1';
      if (action.lastBurstKey !== bucket) {
        action.lastBurstKey = bucket;
        spawnSnowPuffs(world.puffs, water.x, water.y - 2, 3, now, rng, 20, -24);
      }
    } else if (
      action.seed < 0.75 &&
      elapsed >= FISHING_TIMELINE.BITE_END &&
      action.lastBurstKey !== 'splash'
    ) {
      action.lastBurstKey = 'splash';
      spawnSnowPuffs(world.puffs, water.x, water.y - 2, 4, now, rng, 22, -32);
    }
  }
}

export interface StepBehaviorsParams {
  agents: StageAgent[];
  world: BehaviorWorld;
  grid: NavGrid;
  pond: PondGeometry | null;
  selectedSpecies: AnimalSpecies;
  ping: Ping | null;
  dt: number;
  now: number;
  reducedMotion: boolean;
  rng?: () => number;
  /** 낚시 입질 결과가 확정되는 순간 호출된다(말풍선 등 화면 반응용). */
  onFishingResult?: FishingResultHandler;
}

/**
 * 한 프레임의 행동 스케줄링·진행·파티클·바닥 소품 정리를 수행한다.
 * 순수 로직 + 주입 RNG로 테스트 가능하게 설계한다.
 */
export function stepBehaviors(params: StepBehaviorsParams): void {
  const {
    agents,
    world,
    grid,
    pond,
    selectedSpecies,
    ping,
    dt,
    now,
    reducedMotion,
    rng = Math.random,
    onFishingResult,
  } = params;

  // 1. 눈 퍼프 & 만료된 얼음 구멍 정리
  stepSnowPuffs(world.puffs, dt, now, reducedMotion);
  for (let i = world.groundProps.length - 1; i >= 0; i--) {
    const prop = world.groundProps[i]!;
    if (prop.fadeStartedAt > 0 && now - prop.fadeStartedAt >= ICE_HOLE_FADE_MS) {
      world.groundProps.splice(i, 1);
    }
  }

  // 2. 초기 쿨다운 분산 배치(첫 실행 시 한꺼번에 몰리지 않도록)
  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i]!;
    if (agent.actionCooldownUntil === undefined) {
      agent.actionCooldownUntil = now + 1200 + ((i * 530) % 5500) + rng() * 1600;
    }
  }

  // 3. 새 우클릭 파동 반응
  if (ping && ping.bornAt !== world.lastPingHandledAt) {
    world.lastPingHandledAt = ping.bornAt;
    triggerPingReaction(agents, world, ping, selectedSpecies, now, rng);
  }

  // 4. 진행 중 행동 스텝
  for (const agent of agents) {
    const action = agent.action;
    if (!action) continue;

    emitActionPuffs(agent, action, world, now, reducedMotion, rng);

    if (action.phase === 'approach') {
      agent.physics.nextWanderAt = Math.max(agent.physics.nextWanderAt, now + 2400);
      const arrived = agent.physics.waypoints.length === 0;
      const timedOut =
        action.approachDeadlineAt !== undefined && now >= action.approachDeadlineAt;

      if (action.id === 'move-zoomies') {
        if (arrived || timedOut) {
          agent.physics.waypoints.length = 0;
          agent.physics.target = null;
          action.phase = 'perform';
          action.phaseStartedAt = now;
        }
        continue;
      }

      if (action.id === 'fishing') {
        const dist = action.anchor
          ? Math.hypot(action.anchor.x - agent.physics.x, action.anchor.y - agent.physics.y)
          : Infinity;
        if (arrived && dist <= 22) {
          enterFishingPerform(agent, action, world, now);
        } else if (arrived || timedOut) {
          cancelAgentAction(agent, world, now, 3500);
        }
        continue;
      }
    }

    if (action.phase === 'perform') {
      agent.physics.nextWanderAt = Math.max(agent.physics.nextWanderAt, now + 2200);
      agent.physics.nextIdleAt = Math.max(agent.physics.nextIdleAt, now + 2000);

      // 입질이 끝나 잡았다/놓쳤다가 확정되는 순간 한 번만 알린다.
      // 화면에서는 이 콜백으로 짧은 말풍선을 띄워 낚시를 한눈에 알아볼 수 있게 한다.
      if (
        action.id === 'fishing' &&
        !action.resultNotified &&
        now - action.phaseStartedAt >= FISHING_TIMELINE.BITE_END
      ) {
        action.resultNotified = true;
        onFishingResult?.(agent, action.seed < 0.75);
      }

      if (now - action.phaseStartedAt >= action.durationMs) {
        if (action.id === 'fishing') {
          releaseOwnedGroundProp(agent, world, now);
        }
        action.phase = 'recover';
        action.phaseStartedAt = now;
      }
      continue;
    }

    if (action.phase === 'recover') {
      if (now - action.phaseStartedAt >= RECOVER_DURATION_MS) {
        finishAction(agent, world, now, rng);
      }
    }
  }

  // 5. 신규 행동 선택 (1프레임 최대 1개, 전역 동시성·소품 상한 준수)
  if (now < world.nextGlobalPickAt) return;

  let activeCount = 0;
  let propActionCount = 0;
  for (const agent of agents) {
    if (!agent.action) continue;
    activeCount++;
    if (getBehaviorSpec(agent.action.id).isPropAction) propActionCount++;
  }

  const maxActive = getMaxConcurrentActions(agents.length);
  const maxProp = getMaxConcurrentPropActions(agents.length);
  if (activeCount >= maxActive) {
    world.nextGlobalPickAt = now + GLOBAL_PICK_MIN_MS;
    return;
  }

  const idleCandidates = agents.filter(
    (agent) =>
      !agent.action &&
      agent.physics.waypoints.length === 0 &&
      agent.physics.moveBlend < 0.18 &&
      now >= (agent.actionCooldownUntil ?? 0)
  );
  if (idleCandidates.length === 0) return;

  const chosen = idleCandidates[Math.floor(rng() * idleCandidates.length)]!;
  const isSpeaking = chosen.species === selectedSpecies;
  const canStartProp = propActionCount < maxProp;
  const behaviorId = pickBehaviorForAgent(chosen, isSpeaking, canStartProp, rng);
  if (!behaviorId) return;

  const started = startAction(chosen, behaviorId, agents, world, grid, pond, now, rng);
  if (started) {
    world.nextGlobalPickAt = now + GLOBAL_PICK_MIN_MS + rng() * GLOBAL_PICK_JITTER_MS;
  } else {
    // 낚시 자리 탐색 실패 등일 때 좁은 화면에서도 티어 A로 자연스럽게 폴백
    const fallbackId = pickBehaviorForAgent(chosen, isSpeaking, false, rng);
    if (fallbackId) {
      startAction(chosen, fallbackId, agents, world, grid, pond, now, rng);
    }
    world.nextGlobalPickAt = now + GLOBAL_PICK_MIN_MS;
  }
}
