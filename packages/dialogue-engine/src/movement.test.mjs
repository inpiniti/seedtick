import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGrid } from './navigationGrid.ts';
import {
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

  assert.ok(state.nextWanderAt > now && state.nextWanderAt < now + 1300);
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
