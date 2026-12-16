import { describe, expect, test } from 'bun:test';
import { normalizeGatewayModels } from '../src/domain/modelCatalog.ts';

describe('normalizeGatewayModels', () => {
  test('derives modalities and capabilities when explicit fields are missing', () => {
    const models = normalizeGatewayModels({
      object: 'list',
      data: [
        {
          id: 'a/b:free',
          name: 'B',
          modality: 'text+audio->text',
          supportedParameters: ['reasoning', 'tools', 'structured_outputs'],
          supportedEfforts: ['high', 'none'],
        },
        { name: 'no id' },
        'not-a-record',
      ],
    });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      id: 'a/b:free',
      name: 'B',
      inputModalities: ['text', 'audio'],
      outputModalities: ['text'],
      supportsTools: true,
      supportsReasoning: true,
      supportsStructuredOutput: true,
      supportedEfforts: ['high', 'none'],
    });
  });

  test('returns an empty list for unexpected shapes', () => {
    expect(normalizeGatewayModels(null)).toEqual([]);
    expect(normalizeGatewayModels({})).toEqual([]);
    expect(normalizeGatewayModels({ data: 'nope' })).toEqual([]);
  });
});
