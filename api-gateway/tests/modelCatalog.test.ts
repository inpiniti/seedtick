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

  test('normalizes OrcaRouter/OpenRouter shaped models and stamps the provider', () => {
    const models = normalizeGatewayModels(
      {
        object: 'list',
        data: [
          {
            id: 'openai/gpt-5',
            name: 'OpenAI: GPT-5',
            context_length: 400000,
            architecture: {
              modality: 'text+image->text',
              input_modalities: ['text', 'image'],
              output_modalities: ['text'],
            },
            supported_parameters: ['tools', 'reasoning', 'structured_outputs'],
          },
          {
            id: 'vendor/img',
            architecture: { modality: 'text->image', input_modalities: ['text'], output_modalities: ['image'] },
            supported_parameters: [],
          },
        ],
      },
      'orcarouter'
    );
    expect(models).toHaveLength(2);
    expect(models[0]).toMatchObject({
      id: 'openai/gpt-5',
      provider: 'orcarouter',
      providerName: 'OrcaRouter',
      inputModalities: ['text', 'image'],
      outputModalities: ['text'],
      supportsTools: true,
      supportsReasoning: true,
      supportsStructuredOutput: true,
      contextLength: 400000,
    });
    expect(models[1]).toMatchObject({
      provider: 'orcarouter',
      isImageGenerationModel: true,
      supportsTools: false,
    });
  });

  test('returns an empty list for unexpected shapes', () => {
    expect(normalizeGatewayModels(null)).toEqual([]);
    expect(normalizeGatewayModels({})).toEqual([]);
    expect(normalizeGatewayModels({ data: 'nope' })).toEqual([]);
  });
});
