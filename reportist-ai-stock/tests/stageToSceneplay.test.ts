// stageToSceneplay.test.ts - 19동물 무대 대본이 dialogue-engine 파서를 통과하는지 검증

import { describe, expect, it } from 'bun:test';
import { swingStepsToSceneplay } from '../src/stageToSceneplay.ts';
import type { SwingStepEvent } from '../src/types.ts';

function step(order: number, species: string, animal: string): SwingStepEvent {
  return {
    type: 'step',
    order,
    desk: 'market',
    deskLabel: 'A. 시장 국면',
    animal,
    species,
    role: '지수 추세 판정관',
    book: '미너비니',
    tool: 'get_index_stage',
    line: 'SPY 2단계 상승 추세를 확인했어요.',
    anchor: 'left',
    addressee: '판다',
    handoffNote: 'SPY Stage 2',
    verdict: '우호',
    confidence: 0.8,
    evidence: ['SPY Stage 2'],
    result: {},
    model: 'auto',
    elapsedMs: 1200,
  };
}

describe('swingStepsToSceneplay', () => {
  it('심의 스텝을 파서가 읽을 수 있는 대본으로 변환한다', () => {
    const play = swingStepsToSceneplay(
      [step(1, 'owl', '올빼미'), step(2, 'polar-bear', '북극곰')],
      'NVDA',
      '해빙기'
    );

    expect(play).not.toBeNull();
    expect(Object.keys(play?.roles ?? {})).toHaveLength(19);
    expect(play?.roles.올빼미).toBe('owl');
    expect(play?.source).toContain('SPY Stage 2');
    expect(play?.summary).toContain('SPY 2단계');
    expect(play?.steps.filter((s) => s.kind === 'line')).toHaveLength(2);
    expect(play?.steps.find((s) => s.kind === 'line')).toMatchObject({
      kind: 'line',
      speaker: 'owl',
      role: '올빼미',
      text: 'SPY 2단계 상승 추세를 확인했어요.',
    });
  });

  it('빈 스텝은 무대를 만들지 않는다', () => {
    expect(swingStepsToSceneplay([], 'NVDA')).toBeNull();
  });
});
