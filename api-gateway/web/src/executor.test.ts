import { describe, expect, test } from 'bun:test';
import { resolvePath, runGraph, type RunContext } from './executor';
import type { JobCatalogEntry, WorkflowGraph } from './types';

function entry(id: string, props: Record<string, { type?: string }>): JobCatalogEntry {
  return {
    id,
    name: id,
    description: '',
    version: 1,
    inputSchema: { type: 'object', properties: props },
    outputSchema: {},
  };
}

const catalog = new Map([
  ['a.first', entry('a.first', { prompt: { type: 'string' } })],
  ['a.second', entry('a.second', { prompt: { type: 'string' }, count: { type: 'integer' } })],
]);

function makeCtx(
  saved: RunContext['saved'],
  executeAtomic: RunContext['executeAtomic'],
  models?: RunContext['models']
): RunContext {
  return { catalog, saved, models, executeAtomic, onStatus: () => undefined };
}

describe('resolvePath', () => {
  test('resolves $, $.field and nested paths', () => {
    const value = { text: 'hi', nested: { n: 3 } };
    expect(resolvePath(value, '$')).toEqual(value);
    expect(resolvePath(value, '$.text')).toBe('hi');
    expect(resolvePath(value, 'nested.n')).toBe(3);
    expect(resolvePath(value, undefined)).toEqual(value);
  });
});

describe('runGraph', () => {
  test('maps predecessor output field into target field and coerces config', async () => {
    const seen: Array<{ jobId: string; input: Record<string, unknown> }> = [];
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'n1', kind: 'job', jobId: 'a.first', title: 'First', config: { prompt: 'hello' }, position: { x: 0, y: 0 } },
        {
          id: 'n2',
          kind: 'job',
          jobId: 'a.second',
          title: 'Second',
          config: { count: '42' },
          position: { x: 200, y: 0 },
        },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', sourceField: 'text', targetField: 'prompt' },
      ],
    };
    const ctx = makeCtx(new Map(), async (jobId, input) => {
      seen.push({ jobId, input });
      return jobId === 'a.first' ? { text: 'from-first' } : { done: true };
    });

    const result = await runGraph(graph, {}, ctx);
    expect(seen[0]?.input).toEqual({ prompt: 'hello' });
    expect(seen[1]?.input).toEqual({ prompt: 'from-first', count: 42 });
    expect(result.primaryOutput).toEqual({ done: true });
  });

  test('runs a saved workflow as a group node recursively', async () => {
    const inner: WorkflowGraph = {
      nodes: [
        { id: 'inner-1', kind: 'job', jobId: 'a.first', title: 'Inner', config: {}, position: { x: 0, y: 0 } },
      ],
      edges: [],
    };
    const saved = new Map([
      ['wf-1', { id: 'wf-1', name: 'Inner WF', updatedAt: '', graph: inner }],
    ]);
    const outer: WorkflowGraph = {
      nodes: [
        { id: 'g1', kind: 'group', workflowId: 'wf-1', title: 'Inner WF', config: {}, position: { x: 0, y: 0 } },
      ],
      edges: [],
    };
    const ctx = makeCtx(saved, async () => ({ text: 'inner-out' }));
    const result = await runGraph(outer, { prompt: 'seed' }, ctx);
    expect(result.primaryOutput).toEqual({ text: 'inner-out' });
  });

  test('external input node feeds a job by field name, external output wraps the result', async () => {
    const seen: Array<{ jobId: string; input: Record<string, unknown> }> = [];
    const graph: WorkflowGraph = {
      nodes: [
        {
          id: 'in1',
          kind: 'input',
          title: '외부 입력',
          config: { fieldName: 'question', dataType: 'text', value: '기본 질문' },
          position: { x: 0, y: 0 },
        },
        { id: 'n1', kind: 'job', jobId: 'a.first', title: 'First', config: {}, position: { x: 200, y: 0 } },
        {
          id: 'out1',
          kind: 'output',
          title: '외부 출력',
          config: { fieldName: 'answer', dataType: 'text' },
          position: { x: 400, y: 0 },
        },
      ],
      edges: [
        { id: 'e1', source: 'in1', target: 'n1', sourceField: 'question', targetField: 'prompt' },
        { id: 'e2', source: 'n1', target: 'out1', sourceField: 'text' },
      ],
    };
    const ctx = makeCtx(new Map(), async (jobId, input) => {
      seen.push({ jobId, input });
      return { text: `echo:${String(input.prompt)}` };
    });

    // 실행 입력에 같은 필드명이 있으면 그 값을 쓰고
    const withInput = await runGraph(graph, { question: '실행 입력 질문' }, ctx);
    expect(seen[0]?.input.prompt).toBe('실행 입력 질문');
    expect(withInput.primaryOutput).toEqual({ answer: 'echo:실행 입력 질문' });

    // 없으면 노드의 기본값을 쓴다
    seen.length = 0;
    const withDefault = await runGraph(graph, {}, ctx);
    expect(seen[0]?.input.prompt).toBe('기본 질문');
    expect(withDefault.primaryOutput).toEqual({ answer: 'echo:기본 질문' });
  });

  test('multiple external input passes image URLs as an array to the target field', async () => {
    const seen: Array<{ jobId: string; input: Record<string, unknown> }> = [];
    const graph: WorkflowGraph = {
      nodes: [
        {
          id: 'in1',
          kind: 'input',
          title: '외부 입력',
          config: {
            fieldName: 'images',
            dataType: 'image',
            multiple: true,
            value: 'https://example.com/a.png\nhttps://example.com/b.png',
          },
          position: { x: 0, y: 0 },
        },
        { id: 'n1', kind: 'job', jobId: 'a.first', title: 'First', config: {}, position: { x: 200, y: 0 } },
      ],
      edges: [
        { id: 'e1', source: 'in1', target: 'n1', sourceField: 'values', targetField: 'prompt' },
      ],
    };
    const ctx = makeCtx(new Map(), async (jobId, input) => {
      seen.push({ jobId, input });
      return { text: 'ok' };
    });

    const result = await runGraph(graph, {}, ctx);
    expect(seen[0]?.input.prompt).toEqual([
      'https://example.com/a.png',
      'https://example.com/b.png',
    ]);
    expect(result.outputs.in1).toMatchObject({
      images: ['https://example.com/a.png', 'https://example.com/b.png'],
      values: ['https://example.com/a.png', 'https://example.com/b.png'],
      multiple: true,
    });

    // 실행 입력에 배열이 있으면 노드 기본값 대신 그 배열을 쓴다
    seen.length = 0;
    await runGraph(graph, { images: ['https://example.com/c.png'] }, ctx);
    expect(seen[0]?.input.prompt).toEqual(['https://example.com/c.png']);
  });

  test('strips fields the selected model does not support from job input', async () => {
    const seen: Array<{ jobId: string; input: Record<string, unknown> }> = [];
    const graph: WorkflowGraph = {
      nodes: [
        {
          id: 'n1',
          kind: 'job',
          jobId: 'a.first',
          title: 'First',
          config: {
            prompt: 'hi',
            model: 'vendor/text-only',
            tools: [{ type: 'function' }],
            imageUrl: 'https://example.com/a.png',
            reasoningEffort: 'xhigh',
          },
          position: { x: 0, y: 0 },
        },
      ],
      edges: [],
    };
    const ctx = makeCtx(
      new Map(),
      async (jobId, input) => {
        seen.push({ jobId, input });
        return { text: 'ok' };
      },
      [
        {
          id: 'vendor/text-only',
          name: 'Text Only',
          inputModalities: ['text'],
          outputModalities: ['text'],
          supportedEfforts: ['low', 'high'],
          defaultEffort: 'low',
          supportsTools: false,
        },
      ]
    );
    await runGraph(graph, { imageBase64: 'abc' }, ctx);
    const input = seen[0]?.input ?? {};
    expect(input.prompt).toBe('hi');
    expect('tools' in input).toBe(false);
    expect('imageUrl' in input).toBe(false);
    expect('imageBase64' in input).toBe(false);
    expect(input.reasoningEffort).toBe('low');
  });

  test('cycle in edges throws a clear error', async () => {
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'n1', kind: 'job', jobId: 'a.first', title: 'A', config: {}, position: { x: 0, y: 0 } },
        { id: 'n2', kind: 'job', jobId: 'a.second', title: 'B', config: {}, position: { x: 0, y: 0 } },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2' },
        { id: 'e2', source: 'n2', target: 'n1' },
      ],
    };
    const ctx = makeCtx(new Map(), async () => ({}));
    expect(runGraph(graph, {}, ctx)).rejects.toThrow('순환');
  });
});
