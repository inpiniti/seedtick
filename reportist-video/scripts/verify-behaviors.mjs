// 펭귄 스테이지 동물 행동(P0~P2) 회귀·그림체 가드레일 검증.
// TypeScript 모듈을 메모리에서 트랜스파일해 순수 Node 환경에서 실행한다.
//
//   npm run verify:behaviors

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stageDir = path.join(root, 'src', 'components', 'studio-v2', 'penguin-stage');

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  :: ${detail}` : ''}`);
  if (!ok) failures++;
};

// ---------------------------------------------------------------------------
// TypeScript 모듈 로더 (로컬 .ts 임포트 재귀 해결)
// ---------------------------------------------------------------------------
const moduleCache = new Map();

function loadTsModule(filePath) {
  const abs = path.resolve(filePath);
  if (moduleCache.has(abs)) return moduleCache.get(abs).exports;

  const source = fs.readFileSync(abs, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
    fileName: abs,
  });

  const mod = { exports: {} };
  moduleCache.set(abs, mod);

  const localRequire = (specifier) => {
    if (specifier.startsWith('.')) {
      const target = path.resolve(path.dirname(abs), specifier);
      return loadTsModule(target);
    }
    throw new Error(`Unexpected external import '${specifier}' in ${abs}`);
  };

  const sandbox = {
    module: mod,
    exports: mod.exports,
    require: localRequire,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    Uint8Array,
    Error,
    console,
    performance: { now: () => 0 },
    localStorage: { getItem: () => null, setItem: () => undefined },
  };
  vm.runInNewContext(outputText, sandbox, { filename: abs });
  return mod.exports;
}

const navGrid = loadTsModule(path.join(stageDir, 'navigationGrid.ts'));
const physics = loadTsModule(path.join(stageDir, 'penguinPhysics.ts'));
const speciesMod = loadTsModule(path.join(stageDir, 'species.ts'));
const scenery = loadTsModule(path.join(stageDir, 'snowScenery.ts'));
const renderer = loadTsModule(path.join(stageDir, 'penguinRenderer.ts'));
const behaviorTypes = loadTsModule(path.join(stageDir, 'behaviors', 'behaviorTypes.ts'));
const behaviorCatalog = loadTsModule(path.join(stageDir, 'behaviors', 'behaviorCatalog.ts'));
const behaviorPose = loadTsModule(path.join(stageDir, 'behaviors', 'behaviorPose.ts'));
const behaviorEffects = loadTsModule(path.join(stageDir, 'behaviors', 'behaviorEffects.ts'));
const behaviorProps = loadTsModule(path.join(stageDir, 'behaviors', 'behaviorProps.ts'));
const behaviorScheduler = loadTsModule(path.join(stageDir, 'behaviors', 'behaviorScheduler.ts'));

// 결정적 시드 PRNG (Mulberry32)
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Canvas2D 기록·가드레일 검증 스텁
// ---------------------------------------------------------------------------
function createRecordingContext() {
  const calls = [];
  const forbidden = [];
  let nonFiniteCount = 0;
  let saveDepth = 0;
  let minDepth = 0;
  let shadowBlurUsed = false;

  const checkArgs = (method, args) => {
    for (const arg of args) {
      if (typeof arg === 'number' && !Number.isFinite(arg)) {
        nonFiniteCount++;
      }
    }
    calls.push([method, ...args.map((a) => (typeof a === 'number' ? Number(a.toFixed(3)) : a))]);
  };

  const state = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '',
    textBaseline: 'alphabetic',
    _shadowBlur: 0,
  };

  const ctx = {
    get fillStyle() { return state.fillStyle; },
    set fillStyle(v) { state.fillStyle = v; },
    get strokeStyle() { return state.strokeStyle; },
    set strokeStyle(v) { state.strokeStyle = v; },
    get lineWidth() { return state.lineWidth; },
    set lineWidth(v) { state.lineWidth = v; },
    get lineCap() { return state.lineCap; },
    set lineCap(v) { state.lineCap = v; },
    get lineJoin() { return state.lineJoin; },
    set lineJoin(v) { state.lineJoin = v; },
    get globalAlpha() { return state.globalAlpha; },
    set globalAlpha(v) { state.globalAlpha = v; },
    get font() { return state.font; },
    set font(v) { state.font = v; },
    get textBaseline() { return state.textBaseline; },
    set textBaseline(v) { state.textBaseline = v; },
    get shadowBlur() { return state._shadowBlur; },
    set shadowBlur(v) {
      state._shadowBlur = v;
      if (v > 0) shadowBlurUsed = true;
    },
    save() { saveDepth++; calls.push(['save']); },
    restore() { saveDepth--; if (saveDepth < minDepth) minDepth = saveDepth; calls.push(['restore']); },
    clearRect(...a) { checkArgs('clearRect', a); },
    fillRect(...a) { checkArgs('fillRect', a); },
    beginPath() { calls.push(['beginPath']); },
    closePath() { calls.push(['closePath']); },
    moveTo(...a) { checkArgs('moveTo', a); },
    lineTo(...a) { checkArgs('lineTo', a); },
    quadraticCurveTo(...a) { checkArgs('quadraticCurveTo', a); },
    bezierCurveTo(...a) { checkArgs('bezierCurveTo', a); },
    arc(...a) { checkArgs('arc', a); },
    arcTo(...a) { checkArgs('arcTo', a); },
    ellipse(...a) { checkArgs('ellipse', a); },
    roundRect(...a) { checkArgs('roundRect', a); },
    fill(...a) { checkArgs('fill', [state.fillStyle, ...a]); },
    stroke() { checkArgs('stroke', [state.strokeStyle, state.lineWidth]); },
    clip(...a) { checkArgs('clip', a); },
    translate(...a) { checkArgs('translate', a); },
    rotate(...a) { checkArgs('rotate', a); },
    scale(...a) { checkArgs('scale', a); },
    setLineDash(arr) { calls.push(['setLineDash', ...arr]); },
    measureText(text) { return { width: text.length * 7 }; },
    createLinearGradient() { forbidden.push('createLinearGradient'); return { addColorStop() {} }; },
    createRadialGradient() { forbidden.push('createRadialGradient'); return { addColorStop() {} }; },
    fillText() { forbidden.push('fillText'); },
    strokeText() { forbidden.push('strokeText'); },
    drawImage() { forbidden.push('drawImage'); },
  };

  return {
    ctx,
    get calls() { return calls; },
    get forbidden() { return forbidden; },
    get nonFiniteCount() { return nonFiniteCount; },
    get saveDepth() { return saveDepth; },
    get minDepth() { return minDepth; },
    get shadowBlurUsed() { return shadowBlurUsed; },
  };
}

function createStageAgents(grid, now) {
  return speciesMod.ANIMAL_SPECIES.map((sp, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const pt = navGrid.findNearestWalkable(grid, {
      x: 110 + col * 180,
      y: 110 + row * 120,
    });
    const st = physics.createPenguin(pt.x, pt.y, now);
    st.nextWanderAt = now + 999999; // 테스트 중 랜덤 배회 억제
    return {
      id: i,
      species: sp,
      physics: st,
      isWandering: false,
      nextWanderAt: st.nextWanderAt,
      wanderGoal: null,
    };
  });
}

// ---------------------------------------------------------------------------
// 1. 스케줄러 동시성 상한 · 쿨다운 · 화자 보호 · 연속 중복 방지
// ---------------------------------------------------------------------------
{
  const rng = makeRng(42);
  const grid = navGrid.buildGrid(900, 620, []);
  const agents = createStageAgents(grid, 0);
  const world = behaviorScheduler.createBehaviorWorld();
  const maxAllowed = behaviorScheduler.getMaxConcurrentActions(agents.length);
  const maxPropAllowed = behaviorScheduler.getMaxConcurrentPropActions(agents.length);

  let maxObserved = 0;
  let maxPropObserved = 0;
  let speakerStartedProp = false;
  let repeatedSameAction = false;
  let catchCalls = 0;
  let missCalls = 0;
  const seenIds = new Set();
  const prevActionById = new Map();

  let now = 0;
  const dt = 0.05;
  for (let step = 0; step < 900; step++) {
    now += dt * 1000;
    behaviorScheduler.stepBehaviors({
      agents,
      world,
      grid,
      pond: null,
      selectedSpecies: 'penguin',
      ping: null,
      dt,
      now,
      reducedMotion: false,
      rng,
      onFishingResult: (_agent, caught) => {
        if (caught) catchCalls++;
        else missCalls++;
      },
    });

    let active = 0;
    let propActive = 0;
    for (const agent of agents) {
      if (agent.action) {
        active++;
        seenIds.add(agent.action.id);
        const spec = behaviorCatalog.getBehaviorSpec(agent.action.id);
        if (spec.isPropAction) {
          propActive++;
          if (agent.species === 'penguin' && agent.action.startedAt === now) {
            speakerStartedProp = true;
          }
        }
        if (agent.action.startedAt === now) {
          const prev = prevActionById.get(agent.id);
          if (prev === agent.action.id) repeatedSameAction = true;
          prevActionById.set(agent.id, agent.action.id);
        }
      }
      physics.stepPenguin(
        agent.physics,
        dt,
        now,
        grid,
        speciesMod.getSpeciesGait(agent.species),
        { x: 0, y: 0 },
        behaviorScheduler.getAgentSpeedScale(agent, agent.species === 'penguin', 0.72)
      );
    }
    if (active > maxObserved) maxObserved = active;
    if (propActive > maxPropObserved) maxPropObserved = propActive;
  }

  check(
    '동시 활성 행동 상한 준수 (≤ ⌈N/3⌉)',
    maxObserved > 0 && maxObserved <= maxAllowed,
    `observed=${maxObserved}, max=${maxAllowed}`
  );
  check(
    '동시 소품 행동 상한 준수 (≤ 2)',
    maxPropObserved > 0 && maxPropObserved <= maxPropAllowed,
    `observed=${maxPropObserved}, max=${maxPropAllowed}`
  );
  check('화자(선택 개체)는 새 소품 행동을 자동 시작하지 않음', !speakerStartedProp);
  check('같은 개체가 동일 행동을 연속 반복하지 않음', !repeatedSameAction);
  check(
    '티어 A 및 얼음 낚시 행동이 실제로 스케줄됨',
    seenIds.has('fishing') && seenIds.size >= 5,
    `seen=${Array.from(seenIds).join(',')}`
  );
  check(
    '낚시 결과 콜백이 호출됨',
    catchCalls + missCalls > 0,
    `catch=${catchCalls}, miss=${missCalls}`
  );

  // seed 0.9(꽝) 낚시를 직접 넣고 BITE_END를 지나게해 miss 콜백을 확정 검증한다.
  {
    const missRng = makeRng(5);
    const missGrid = navGrid.buildGrid(900, 620, []);
    const missAgents = createStageAgents(missGrid, 0);
    const missWorld = behaviorScheduler.createBehaviorWorld();
    const agent = missAgents[0];
    agent.action = {
      id: 'fishing',
      phase: 'perform',
      startedAt: 0,
      phaseStartedAt: 0,
      durationMs: 11600,
      targetPoint: { x: agent.physics.x + 22, y: agent.physics.y + 8 },
      sideDir: 1,
      usesPond: false,
      seed: 0.9,
    };
    let missOnly = 0;
    behaviorScheduler.stepBehaviors({
      agents: missAgents,
      world: missWorld,
      grid: missGrid,
      pond: null,
      selectedSpecies: 'penguin',
      ping: null,
      dt: 0.05,
      now: 7600,
      reducedMotion: false,
      rng: missRng,
      onFishingResult: (_a, caught) => {
        if (!caught) missOnly++;
      },
    });
    check('꽝(seed≥0.75) 낚시도 결과 콜백을 호출', missOnly === 1, `miss=${missOnly}`);
  }
}

// ---------------------------------------------------------------------------
// 1-2. 실제 프레임 루프(stepBehaviors + stepPenguin)에서도 낚시 perform 도달
// ---------------------------------------------------------------------------
{
  const rng = makeRng(42);
  const width = 1000;
  const height = 620;
  const preview = { left: 280, top: 110, right: 720, bottom: 430 };
  const obstacles = scenery.collectSceneryObstacles(width, height, preview, []);
  const grid = navGrid.buildGrid(width, height, obstacles);
  const pond = scenery.getPondGeometry(preview, width, height);
  const agents = createStageAgents(grid, 0);
  const world = behaviorScheduler.createBehaviorWorld();
  let reachedPerform = 0;
  const prevPhase = new Map();

  let now = 0;
  const dt = 1 / 60;
  for (let step = 0; step < 60 / dt; step++) {
    now += dt * 1000;
    behaviorScheduler.stepBehaviors({
      agents,
      world,
      grid,
      pond,
      selectedSpecies: 'penguin',
      ping: null,
      dt,
      now,
      reducedMotion: false,
      rng,
    });
    for (const agent of agents) {
      if (
        agent.action?.id === 'fishing' &&
        agent.action.phase === 'perform' &&
        prevPhase.get(agent.id) !== 'perform'
      ) {
        reachedPerform++;
      }
      prevPhase.set(agent.id, agent.action?.phase);
    }
    for (const agent of agents) {
      physics.stepPenguin(
        agent.physics,
        dt,
        now,
        grid,
        speciesMod.getSpeciesGait(agent.species),
        { x: 0, y: 0 },
        behaviorScheduler.getAgentSpeedScale(agent, agent.species === 'penguin', 0.72)
      );
    }
  }
  check(
    '실제 물리 루프에서도 낚시 perform 단계에 도달',
    reachedPerform >= 2,
    `reachedPerform=${reachedPerform}`
  );
}

// ---------------------------------------------------------------------------
// 2. 사용자 이동 지시 취소 및 얼음 구멍 3초 페이드 제거
// ---------------------------------------------------------------------------
{
  const rng = makeRng(7);
  const grid = navGrid.buildGrid(800, 560, []);
  const agents = createStageAgents(grid, 1000);
  const world = behaviorScheduler.createBehaviorWorld();
  const fisher = agents[1];
  const spot = behaviorScheduler.findFishingSpot(fisher, agents, world, grid, null, rng);
  check('눈밭 낚시 자리 탐색 성공 (연못 없음)', spot !== null && spot.usesPond === false);

  const holeId = world.nextPropId++;
  world.groundProps.push({
    id: holeId,
    kind: 'ice-hole',
    x: spot.waterPoint.x,
    y: spot.waterPoint.y,
    bornAt: 1000,
    fadeStartedAt: 0,
    ownerId: fisher.id,
  });
  fisher.action = {
    id: 'fishing',
    phase: 'perform',
    startedAt: 1000,
    phaseStartedAt: 1000,
    durationMs: 11600,
    anchor: spot.anchor,
    targetPoint: spot.waterPoint,
    sideDir: spot.sideDir,
    usesPond: false,
    seed: 0.2,
    groundPropId: holeId,
  };

  behaviorScheduler.cancelAgentAction(fisher, world, 2500);
  const holeAfterCancel = world.groundProps.find((p) => p.id === holeId);
  check(
    '이동 지시로 낚시 즉시 취소 및 얼음 구멍 fade 시작',
    fisher.action === undefined && holeAfterCancel?.fadeStartedAt === 2500
  );

  // 3초 후 구멍 정리 확인
  behaviorScheduler.stepBehaviors({
    agents,
    world,
    grid,
    pond: null,
    selectedSpecies: 'penguin',
    ping: null,
    dt: 0.05,
    now: 2500 + behaviorProps.ICE_HOLE_FADE_MS + 10,
    reducedMotion: false,
    rng,
  });
  check('얼음 구멍이 3초 페이드 후 정리됨', world.groundProps.length === 0);
}

// ---------------------------------------------------------------------------
// 3. 연못(previewRect)이 있을 때 연못가 낚시 탐색
// ---------------------------------------------------------------------------
{
  const rng = makeRng(19);
  const preview = { left: 260, top: 140, right: 640, bottom: 420 };
  const pond = scenery.getPondGeometry(preview, 900, 620);
  const obstacles = scenery.collectSceneryObstacles(900, 620, preview, []);
  const grid = navGrid.buildGrid(900, 620, obstacles);
  const agents = createStageAgents(grid, 0);
  // 곰을 연못 상단 근처로 배치
  const nearPond = navGrid.findNearestWalkable(grid, { x: pond.cx - pond.a - 24, y: pond.cy - 40 });
  agents[4].physics.x = nearPond.x;
  agents[4].physics.y = nearPond.y;

  const spot = behaviorScheduler.findFishingSpot(
    agents[4],
    agents,
    behaviorScheduler.createBehaviorWorld(),
    grid,
    pond,
    rng
  );
  check(
    '미리보기 연못 존재 시 연못가 낚시 좌표 선택',
    spot !== null && spot.usesPond === true,
    spot ? `usesPond=${spot.usesPond}` : 'null'
  );
}

// ---------------------------------------------------------------------------
// 4. 내보내기·탭 숨김 일시정지 타임스탬프 보정
// ---------------------------------------------------------------------------
{
  const grid = navGrid.buildGrid(800, 560, []);
  const agents = createStageAgents(grid, 1000);
  const world = behaviorScheduler.createBehaviorWorld();
  const agent = agents[2];
  agent.action = {
    id: 'fishing',
    phase: 'perform',
    startedAt: 1000,
    phaseStartedAt: 1000,
    durationMs: 11600,
    targetPoint: { x: agent.physics.x + 22, y: agent.physics.y + 8 },
    sideDir: 1,
    usesPond: false,
    seed: 0.3,
  };
  const before = behaviorPose.getAgentPose(agent, 4200, false);
  behaviorScheduler.shiftBehaviorTimestamps(agents, world, 15000);
  const after = behaviorPose.getAgentPose(agent, 19200, false);
  check(
    '일시정지(15s) 재개 후 포즈·낚시 단계 연속 유지',
    before.fishing?.stage === after.fishing?.stage &&
      Math.abs((before.fishing?.stageT ?? 0) - (after.fishing?.stageT ?? 0)) < 1e-6 &&
      Math.abs(before.sit - after.sit) < 1e-6
  );
}

// ---------------------------------------------------------------------------
// 5. reducedMotion 정지 키 포즈 (G10) & 눈 퍼프 상한(≤ 24)
// ---------------------------------------------------------------------------
{
  const grid = navGrid.buildGrid(800, 560, []);
  const agents = createStageAgents(grid, 0);
  const agent = agents[0];
  let reducedViolations = [];

  for (const spec of behaviorCatalog.BEHAVIOR_CATALOG) {
    agent.action = {
      id: spec.id,
      phase: 'perform',
      startedAt: 0,
      phaseStartedAt: 0,
      durationMs: spec.minDurationMs,
      targetPoint: { x: agent.physics.x + 22, y: agent.physics.y + 8 },
      sideDir: 1,
      usesPond: false,
      seed: 0.25,
    };
    const p1 = behaviorPose.getAgentPose(agent, spec.minDurationMs * 0.35, true);
    const p2 = behaviorPose.getAgentPose(agent, spec.minDurationMs * 0.45, true);
    if (p1.shakeX !== 0 || p2.shakeX !== 0 || p1.lift !== 0 || p2.lift !== 0) {
      reducedViolations.push(`${spec.id}:shake/lift`);
    }
    if (spec.id !== 'fishing' && (p1.tilt !== p2.tilt || p1.scaleX !== p2.scaleX)) {
      reducedViolations.push(`${spec.id}:drift`);
    }
  }
  check(
    'reducedMotion에서 모든 행동이 진동 없는 정지 키 포즈 반환 (G10)',
    reducedViolations.length === 0,
    reducedViolations.join(', ')
  );

  const puffs = [];
  behaviorEffects.spawnSnowPuffs(puffs, 100, 100, 60, 1000, makeRng(11));
  check(
    '눈 퍼프 풀 상한 엄수 (≤ 24)',
    puffs.length === behaviorEffects.MAX_SNOW_PUFFS && puffs.length <= 24,
    `count=${puffs.length}`
  );
}

// ---------------------------------------------------------------------------
// 6. 우클릭 파동 반응 (ping-react)
// ---------------------------------------------------------------------------
{
  const grid = navGrid.buildGrid(800, 560, []);
  const agents = createStageAgents(grid, 0);
  agents[0].physics.x = 200; agents[0].physics.y = 200; // penguin (selected)
  agents[1].physics.x = 240; agents[1].physics.y = 210; // near
  agents[2].physics.x = 260; agents[2].physics.y = 220; // near
  agents[3].physics.x = 700; agents[3].physics.y = 500; // far

  const world = behaviorScheduler.createBehaviorWorld();
  const reacted = behaviorScheduler.triggerPingReaction(
    agents,
    world,
    { x: 220, y: 205, bornAt: 500 },
    'penguin',
    500,
    makeRng(3)
  );
  check(
    '우클릭 파동 반경 내 비선택 아이들 개체만 깜짝 반응',
    reacted >= 2 &&
      agents[0].action === undefined &&
      agents[1].action?.id === 'ping-react' &&
      agents[2].action?.id === 'ping-react' &&
      agents[3].action === undefined,
    `reacted=${reacted}`
  );
}

// ---------------------------------------------------------------------------
// 7. NEUTRAL_POSE 무회귀 + 16종 × 전 행동 × 라이트/다크 캔버스 가드레일 (G1~G11)
// ---------------------------------------------------------------------------
{
  const grid = navGrid.buildGrid(800, 560, []);
  const agents = createStageAgents(grid, 0);
  const particles = renderer.createParticles(800, 560);
  const palLight = renderer.resolvePalette(false);
  const palDark = renderer.resolvePalette(true);

  // NEUTRAL 비교: behaviorWorld 없음 vs 빈 behaviorWorld
  const recA = createRecordingContext();
  renderer.renderScene(recA.ctx, {
    width: 800,
    height: 560,
    now: 1234,
    agents,
    footprints: [],
    particles,
    ping: null,
    palette: palLight,
    reducedMotion: false,
    selectedSpecies: 'penguin',
    obstacles: [],
    previewRect: null,
  });

  const recB = createRecordingContext();
  renderer.renderScene(recB.ctx, {
    width: 800,
    height: 560,
    now: 1234,
    agents,
    footprints: [],
    particles,
    ping: null,
    palette: palLight,
    reducedMotion: false,
    selectedSpecies: 'penguin',
    obstacles: [],
    previewRect: null,
    behaviorWorld: behaviorScheduler.createBehaviorWorld(),
  });

  check(
    'NEUTRAL_POSE 상태에서 빈 behaviorWorld가 기존 드로잉 호출과 100% 일치',
    JSON.stringify(recA.calls) === JSON.stringify(recB.calls) && recA.saveDepth === 0,
    `calls=${recA.calls.length}`
  );

  // 모든 16종 × 모든 행동 × 라이트/다크 × reducedMotion 렌더 검증
  const world = behaviorScheduler.createBehaviorWorld();
  const sampleTimes = [400, 2000, 6800, 7900, 9200, 11200];
  let renderIssues = [];

  for (const dark of [false, true]) {
    const palette = dark ? palDark : palLight;
    for (const reducedMotion of [false, true]) {
      for (const spec of behaviorCatalog.BEHAVIOR_CATALOG) {
        const testAgents = createStageAgents(grid, 0);
        world.groundProps = [];
        world.puffs = [];
        behaviorEffects.spawnSnowPuffs(world.puffs, 200, 200, 4, 300, makeRng(5));

        for (const a of testAgents) {
          const waterPoint = { x: a.physics.x + 22, y: a.physics.y + 8 };
          a.action = {
            id: spec.id,
            phase: 'perform',
            startedAt: 0,
            phaseStartedAt: 0,
            durationMs: spec.minDurationMs,
            targetPoint: waterPoint,
            sideDir: a.id % 2 === 0 ? 1 : -1,
            usesPond: false,
            seed: a.id % 2 === 0 ? 0.2 : 0.9, // catch & miss 모두 커버
          };
          if (spec.id === 'fishing') {
            world.groundProps.push({
              id: a.id + 1,
              kind: 'ice-hole',
              x: waterPoint.x,
              y: waterPoint.y,
              bornAt: 0,
              fadeStartedAt: 0,
              ownerId: a.id,
            });
          }
        }

        const timesToTest = spec.id === 'fishing' ? sampleTimes : [spec.minDurationMs * 0.45];
        for (const tNow of timesToTest) {
          const rec = createRecordingContext();
          renderer.renderScene(rec.ctx, {
            width: 800,
            height: 560,
            now: tNow,
            agents: testAgents,
            footprints: [],
            particles,
            ping: null,
            palette,
            reducedMotion,
            selectedSpecies: testAgents[0].species,
            obstacles: [],
            previewRect: null,
            behaviorWorld: world,
          });
          if (rec.nonFiniteCount > 0) {
            renderIssues.push(`${spec.id}(dark=${dark}):NaN`);
          }
          if (rec.saveDepth !== 0 || rec.minDepth < 0) {
            renderIssues.push(`${spec.id}(dark=${dark}):saveDepth=${rec.saveDepth}`);
          }
          if (rec.forbidden.length > 0 || rec.shadowBlurUsed) {
            renderIssues.push(`${spec.id}(dark=${dark}):forbidden=${rec.forbidden.join('+')}`);
          }
        }
      }
    }
  }

  check(
    '16종 × 전 행동 × 라이트/다크 × reducedMotion 캔버스 가드레일(G3·G8·G11·NaN 0·스택 균형)',
    renderIssues.length === 0,
    renderIssues.slice(0, 5).join(', ')
  );
}

// ---------------------------------------------------------------------------
// 8. 낚시 결과 말풍선 7개 로케일 번역 키 존재
// ---------------------------------------------------------------------------
{
  const uiDir = path.join(root, 'src', 'i18n', 'ui');
  const keys = ['낚시', '물고기 잡았다!', '아, 놓쳤다...'];
  const missing = [];
  for (const locale of ['en', 'ja', 'zh', 'es', 'fr', 'de']) {
    const source = fs.readFileSync(path.join(uiDir, `${locale}.ts`), 'utf8');
    for (const key of keys) {
      if (!source.includes(`'${key}'`)) missing.push(`${locale}:${key}`);
    }
  }
  check('낚시 결과 말풍선이 6개 번역 파일에 모두 존재', missing.length === 0, missing.join(', '));
}

if (failures > 0) {
  console.error(`\nFAILED: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log('\nALL BEHAVIOR VERIFICATION CHECKS PASSED.');
