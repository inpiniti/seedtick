import type { SceneStep, Sceneplay } from './protocol.ts';

/**
 * 장면 재연의 커서 상태. UI 프레임루프와 분리되어 있어
 * 파서 테스트와 동일한 방식으로 단독 검증할 수 있다.
 */
export interface PlaybackState {
  cursor: number;
  ended: boolean;
  paused: boolean;
}

export function createPlayback(): PlaybackState {
  return { cursor: 0, ended: false, paused: false };
}

export function resetPlayback(): PlaybackState {
  return createPlayback();
}

export function currentStep(play: Sceneplay, state: PlaybackState): SceneStep | null {
  return play.steps[state.cursor] ?? null;
}

/** 다음 칸으로 넘긴다. 마지막 칸을 지나면 ended로 전환한다. */
export function advancePlayback(play: Sceneplay, state: PlaybackState): PlaybackState {
  if (state.ended) return state;
  const next = state.cursor + 1;
  if (next >= play.steps.length) return { ...state, cursor: play.steps.length, ended: true };
  return { ...state, cursor: next };
}

export function togglePause(state: PlaybackState): PlaybackState {
  return { ...state, paused: !state.paused };
}
