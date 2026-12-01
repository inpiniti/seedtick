import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGrid, findPath, withAgentObstacles } from './navigationGrid.ts';
import {
  computeSeparation,
  createPenguin,
  reconcilePenguin,
  setDestination,
  setFocus,
  stepPenguin,
} from './penguinPhysics.ts';

const GRID = buildGrid(600, 400, []);

test('대본 재연 모드에서는 정체 복구가 자동 배회를 다시 켜지 않는다', () => {
  const now = 1000;
  const state = createPenguin(300, 300, now);
  state.nextWanderAt = Number.POSITIVE_INFINITY;
  setDestination(state, [{ x: 310, y: 300 }], { x: 310, y: 300 }, now);
  state.nextWanderAt = Number.POSITIVE_INFINITY;

  // 웨이포인트 접근이 3초 넘게 멈춘 상황을 강제한다.
  state.wanderDeadlineAt = now;
  state.wanderLastDist = 0;
  stepPenguin(state, 1 / 60, now + 16, GRID, 'waddle', { x: 0, y: 0 }, 1, false);

  assert.equal(state.waypoints.length, 0);
  assert.equal(state.target, null);
  assert.equal(state.isWandering, false);
  assert.equal(state.nextWanderAt, Number.POSITIVE_INFINITY);
});

test('자동 배회 모드에서는 정체 후 빠르게 다시 배회한다', () => {
  const now = 1000;
  const state = createPenguin(300, 300, now);
  state.nextWanderAt = Number.POSITIVE_INFINITY;
  setDestination(state, [{ x: 310, y: 300 }], { x: 310, y: 300 }, now);
  state.wanderDeadlineAt = now;
  state.wanderLastDist = 0;
  stepPenguin(state, 1 / 60, now + 16, GRID, 'waddle', { x: 0, y: 0 }, 1, true);

  assert.ok(state.nextWanderAt > now && state.nextWanderAt < now + 1400);
});

test('다른 배우를 임시 장애물로 두면 경로가 그 사람을 우회한다', () => {
  const grid = buildGrid(400, 200, []);
  const from = { x: 60, y: 100 };
  const goal = { x: 340, y: 100 };
  const originalBlocked = new Uint8Array(grid.blocked);

  const detourGrid = withAgentObstacles(grid, [{ x: 200, y: 100 }], 30);
  const path = findPath(detourGrid, from, goal);

  assert.ok(path.length > 0);
  assert.ok(
    path.every((point) => Math.hypot(point.x - 200, point.y - 100) > 25),
    '웨이포인트가 다른 배우 자리를 지나가면 안 된다'
  );
  assert.deepEqual(grid.blocked, originalBlocked, '원본 격자는 바뀌지 않는다');
});

test('이동 중인 배우는 쉬고 있는 배우를 밀지 않는다', () => {
  const idle = {
    id: 0,
    role: 'a',
    species: 'penguin',
    physics: createPenguin(300, 300, 0),
    isWandering: false,
    nextWanderAt: Number.POSITIVE_INFINITY,
    wanderGoal: null,
  };
  const moving = {
    id: 1,
    role: 'b',
    species: 'fox',
    physics: createPenguin(320, 300, 0),
    isWandering: false,
    nextWanderAt: Number.POSITIVE_INFINITY,
    wanderGoal: null,
  };
  moving.physics.waypoints = [{ x: 400, y: 300 }];
  const agents = [idle, moving];
  const idleBefore = { x: idle.physics.x, y: idle.physics.y };
  const movingBefore = { x: moving.physics.x, y: moving.physics.y };

  // 쉬고 있는 배우는 이동 중인 상대로부터 분리되지 않는다.
  assert.deepEqual(computeSeparation(idle, agents, 30, 60), { x: 0, y: 0 });
  // 순수 함수이므로 누구의 위치도 바뀌지 않는다.
  assert.deepEqual({ x: idle.physics.x, y: idle.physics.y }, idleBefore);
  assert.deepEqual({ x: moving.physics.x, y: moving.physics.y }, movingBefore);
});

test('이동 중인 배우끼리는 서로 밀지 않는다', () => {
  const a = {
    id: 0, role: 'a', species: 'penguin',
    physics: createPenguin(300, 300, 0),
    isWandering: false, nextWanderAt: Number.POSITIVE_INFINITY, wanderGoal: null,
  };
  const b = {
    id: 1, role: 'b', species: 'fox',
    physics: createPenguin(310, 300, 0),
    isWandering: false, nextWanderAt: Number.POSITIVE_INFINITY, wanderGoal: null,
  };
  a.physics.waypoints = [{ x: 400, y: 300 }];
  b.physics.waypoints = [{ x: 200, y: 300 }];
  assert.deepEqual(computeSeparation(a, [a, b], 30, 60), { x: 0, y: 0 });
  assert.deepEqual(computeSeparation(b, [a, b], 30, 60), { x: 0, y: 0 });
});

test('대화 상대를 지정하면 멈춘 뒤 상대를 바라본다', () => {
  let now = 1000;
  const state = createPenguin(300, 300, now);
  state.nextWanderAt = Number.POSITIVE_INFINITY;
  state.heading = Math.PI / 2;

  setFocus(state, { x: 400, y: 300 });
  for (let i = 0; i < 90; i += 1) {
    now += 1000 / 60;
    stepPenguin(state, 1 / 60, now, GRID, 'waddle', { x: 0, y: 0 }, 1, false);
  }
  assert.ok(Math.abs(state.heading) < 0.15, `상대 방향을 봐야 한다: ${state.heading}`);

  setFocus(state, null);
  for (let i = 0; i < 90; i += 1) {
    now += 1000 / 60;
    stepPenguin(state, 1 / 60, now, GRID, 'waddle', { x: 0, y: 0 }, 1, false);
  }
  assert.ok(
    Math.abs(state.heading - Math.PI / 2) < 0.15,
    `상대가 없으면 정면을 봐야 한다: ${state.heading}`
  );
});

test('새 장애물로 재경로하면 정체 감시가 초기화된다', () => {
  const now = 1000;
  const blockedGrid = buildGrid(600, 400, [{ left: 314, top: 290, right: 326, bottom: 310 }]);
  const state = createPenguin(300, 300, now);
  state.nextWanderAt = Number.POSITIVE_INFINITY;
  setDestination(state, [{ x: 320, y: 300 }], { x: 320, y: 300 }, now);
  state.wanderLastDist = 1;
  state.wanderDeadlineAt = now + 10;

  reconcilePenguin(state, blockedGrid, now + 500);

  assert.equal(state.wanderLastDist, Number.POSITIVE_INFINITY);
  assert.ok(state.wanderDeadlineAt > now + 500);
  assert.notDeepEqual(state.target, { x: 320, y: 300 });
});
