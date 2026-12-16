import { describe, expect, test } from 'bun:test';
import {
  matchesInputType,
  modelEfforts,
  modelInputTypeOptions,
  modelsForJob,
  normalizeEffort,
  patchForModelChange,
} from './modelLogic';
import type { GatewayModel } from './types';

function model(partial: Partial<GatewayModel> & { id: string }): GatewayModel {
  return {
    name: partial.id,
    inputModalities: ['text'],
    outputModalities: ['text'],
    ...partial,
  };
}

const textOnly = model({ id: 'a/text-only', supportedEfforts: ['low', 'high'], defaultEffort: 'low' });
const vision = model({
  id: 'a/vision',
  inputModalities: ['text', 'image'],
  supportedEfforts: ['none', 'medium', 'high', 'xhigh'],
  supportsTools: false,
});
const imageGen = model({
  id: 'a/img',
  outputModalities: ['image'],
  isImageGenerationModel: true,
});
const speech = model({
  id: 'a/tts',
  outputModalities: ['speech'],
  isSpeechGenerationModel: true,
});
const mandatory = model({
  id: 'a/mandatory',
  reasoningMandatory: true,
  supportedEfforts: ['none', 'low', 'high'],
});

describe('normalizeEffort', () => {
  test('maps Korean aliases and case to canonical keys', () => {
    expect(normalizeEffort('높음')).toBe('high');
    expect(normalizeEffort(' HIGH ')).toBe('high');
    expect(normalizeEffort('')).toBeUndefined();
    expect(normalizeEffort(3)).toBeUndefined();
  });
});

describe('modelEfforts', () => {
  test('uses the model supported list and drops none when reasoning is mandatory', () => {
    expect(modelEfforts(vision)).toEqual(['none', 'medium', 'high', 'xhigh']);
    expect(modelEfforts(mandatory)).toEqual(['low', 'high']);
  });

  test('falls back to defaults without metadata', () => {
    expect(modelEfforts(model({ id: 'a/plain' }))).toEqual(['none', 'low', 'medium', 'high']);
    expect(modelEfforts(model({ id: 'a/plain2', reasoningMandatory: true }))).toEqual([
      'low',
      'medium',
      'high',
    ]);
  });
});

describe('modelsForJob and input type filter', () => {
  const all = [textOnly, vision, imageGen, speech];

  test('filters by the output the job produces', () => {
    expect(modelsForJob('llm.chatCompletions', all).map((m) => m.id)).toEqual([
      'a/text-only',
      'a/vision',
    ]);
    expect(modelsForJob('llm.imageGenerations', all).map((m) => m.id)).toEqual(['a/img']);
    expect(modelsForJob('llm.speech', all).map((m) => m.id)).toEqual(['a/tts']);
    expect(modelsForJob('llm.speechModels', all).map((m) => m.id)).toEqual(['a/tts']);
  });

  test('builds input-type options with counts and matches them', () => {
    const options = modelInputTypeOptions(all);
    expect(options).toContainEqual({ value: 'all', label: '전체 유형', count: 4 });
    expect(options).toContainEqual({ value: 'text', label: '텍스트 전용', count: 3 });
    expect(options).toContainEqual({ value: 'image', label: '이미지 입력', count: 1 });
    expect(matchesInputType(textOnly, 'text')).toBe(true);
    expect(matchesInputType(vision, 'text')).toBe(false);
    expect(matchesInputType(vision, 'image')).toBe(true);
  });
});

describe('patchForModelChange', () => {
  test('clears tools and image fields a text-only no-tools model cannot use', () => {
    const patch = patchForModelChange(
      {
        tools: [{ type: 'function' }],
        toolChoice: 'auto',
        imageUrl: 'https://example.com/a.png',
        reasoningEffort: 'xhigh',
      },
      // effort 목록이 없는 텍스트 전용 모델: tools/image만 정리하고 effort는 건드리지 않는다
      model({ id: 'a/plain', supportsTools: false })
    );
    expect(patch.tools).toBeUndefined();
    expect('tools' in patch).toBe(true);
    expect(patch.toolChoice).toBeUndefined();
    expect(patch.imageUrl).toBeUndefined();
    expect('reasoningEffort' in patch).toBe(false);
  });

  test('remaps an unsupported effort to the model default', () => {
    const patch = patchForModelChange({ reasoningEffort: 'xhigh' }, textOnly);
    expect(patch.reasoningEffort).toBe('low');
  });

  test('keeps a supported effort untouched', () => {
    const patch = patchForModelChange({ reasoningEffort: 'high' }, vision);
    expect('reasoningEffort' in patch).toBe(false);
  });
});
