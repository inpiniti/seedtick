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
  executeAtomic: RunContext['executeAtomic']
): RunContext {
  return { catalog, saved, executeAtomic, onStatus: () => undefined };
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
