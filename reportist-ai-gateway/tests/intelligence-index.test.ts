// tests/intelligence-index.test.ts - AA 지표 순수 모델명 매칭 검증
import { describe, expect, test } from 'bun:test';
import {
  benchmarkFromPayload,
  buildIntelligenceIndex,
  lookupIntelligence,
  modelIdCore,
  modelNameCore,
} from '../src/domain/models/IntelligenceIndex.ts';

describe('IntelligenceIndex - 코어 정규화', () => {
  test('id에서 제공사 접두사와 free 변형 접미사를 제거한다', () => {
    expect(modelIdCore('upstage/solar-mini-4-5-free')).toBe('solar-mini-4-5');
    expect(modelIdCore('nvidia/nemotron-3.5-lightning:free')).toBe('nemotron-3-5-lightning');
    expect(modelIdCore('opencode/muse-ember-1.1-free')).toBe('muse-ember-1-1');
    expect(modelIdCore('~z-ai/glm-latest:free')).toBe('glm-latest');
    expect(modelIdCore('gemini-3.5-flash-lite')).toBe('gemini-3-5-flash-lite');
  });

  test('표시명에서 제조사 접두사와 (free)를 제거한다', () => {
    expect(modelNameCore('Upstage: Solar Mini 4.5 (free)')).toBe('solar-mini-4-5');
    expect(modelNameCore('Z.ai: GLM 5.3 (free)')).toBe('glm-5-3');
    expect(modelNameCore('Muse Ember 1.1 Free')).toBe('muse-ember-1-1');
    expect(modelNameCore('NVIDIA: Nemotron 3.5 Lightning (free)')).toBe('nemotron-3-5-lightning');
  });
});

describe('IntelligenceIndex - 벤치마크 인덱싱과 조회', () => {
  const index = buildIntelligenceIndex([
    {
      id: 'upstage/solar-mini-4-5',
      name: 'Upstage: Solar Mini 4.5',
      intelligenceIndex: 24,
      codingIndex: null,
      agenticIndex: null,
    },
    {
      id: 'z-ai/glm-5.3',
      name: 'Z.ai: GLM 5.3',
      intelligenceIndex: 32,
      codingIndex: 40,
      agenticIndex: 20,
    },
    {
      id: 'meta/muse-ember-1.1',
      name: 'Meta: Muse Ember 1.1',
      intelligenceIndex: 41,
      codingIndex: 50,
      agenticIndex: 30,
    },
    // 지표가 없는 엔트리는 인덱싱하지 않는다.
    { id: 'scaledown/toolcall:free', name: 'ScaleDown: Toolcall (free)', intelligenceIndex: null },
  ]);

  test('Kilo 전용 -free id가 유료 쌍둥이 행의 지표를 찾는다', () => {
    const hit = lookupIntelligence(
      index,
      'upstage/solar-mini-4-5-free',
      'Upstage: Solar Mini 4.5 (free)'
    );
    expect(hit?.intelligenceIndex).toBe(24);
  });

  test('free 행에 지표가 없어도 이름 코어로 유료 행을 찾는다', () => {
    const hit = lookupIntelligence(index, 'z-ai/glm-5.3:free', 'Z.ai: GLM 5.3 (free)');
    expect(hit).toEqual({ intelligenceIndex: 32, codingIndex: 40, agenticIndex: 20 });
  });

  test('OpenCode 전용 id도 이름/ID 코어로 찾는다', () => {
    expect(
      lookupIntelligence(index, 'opencode/muse-ember-1.1-free', 'OpenCode: Muse Ember 1.1 Free')
        ?.intelligenceIndex
    ).toBe(41);
  });

  test('다른 버전 모델에는 잘못 매칭하지 않는다', () => {
    expect(lookupIntelligence(index, 'z-ai/glm-5.4:free', 'Z.ai: GLM 5.4 (free)')).toBeNull();
    expect(
      lookupIntelligence(index, 'upstage/solar-pro4:free', 'Upstage: Solar Pro 4 (free)')
    ).toBeNull();
  });

  test('지표가 없는 모델은 null을 반환한다', () => {
    expect(
      lookupIntelligence(index, 'scaledown/toolcall:free', 'ScaleDown: Toolcall (free)')
    ).toBeNull();
    expect(lookupIntelligence(index, 'stealth/glyph-cluster', 'Glyph Cluster')).toBeNull();
  });
});

describe('IntelligenceIndex - OpenRouter benchmarks 페이로드', () => {
  test('artificial_analysis 객체를 지표로 변환한다', () => {
    expect(
      benchmarkFromPayload({
        artificial_analysis: { intelligence_index: 24, coding_index: null, agentic_index: 12 },
      })
    ).toEqual({ intelligenceIndex: 24, codingIndex: null, agenticIndex: 12 });
  });

  test('지표가 없으면 null을 반환한다', () => {
    expect(benchmarkFromPayload(null)).toBeNull();
    expect(benchmarkFromPayload({ artificial_analysis: { intelligence_index: null } })).toBeNull();
    expect(benchmarkFromPayload({ design_arena: [] })).toBeNull();
  });
});
