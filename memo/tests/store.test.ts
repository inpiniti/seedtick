import { beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readdir, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConfirmedPatch, MemoGraph } from '../src/core/schemas.ts';
import {
  appendConfirmedPatches,
  buildUndoPatch,
  createEmptyGraph,
  ensureStore,
  projectGraph,
  readConfirmedPatches,
  readGraph,
  readRawEvents,
  replay,
  storePaths,
  withLock,
  writeGraph,
} from '../src/core/store.ts';

let dataDir: string;
const NOW = '2026-12-07T10:00:00+09:00';

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memo-store-'));
  await ensureStore(dataDir);
});

function patchFor(graph: MemoGraph, ops: ConfirmedPatch['ops'], key: string): ConfirmedPatch {
  return {
    patchId: `pat_${key}`,
    eventId: `evt_${key}`,
    source: 'ai',
    idempotencyKey: key,
    baseGraphRevision: graph.graphRevision,
    resultingGraphRevision: graph.graphRevision + 1,
    approvedNewTags: [],
    ops,
    revertedPatchId: null,
    appliedAt: NOW,
  };
}

describe('저장소', () => {
  it('graph.json을 atomic write하고 tmp 파일을 남기지 않는다', async () => {
    const graph = createEmptyGraph();
    await writeGraph(graph, dataDir);
    const files = await readdir(dataDir);
    expect(files).toContain('graph.json');
    expect(files.some((file) => file.includes('.tmp.'))).toBe(false);
  });

  it('lockfile이 동시 쓰기를 직렬화한다', async () => {
    let active = 0;
    let overlapped = false;
    const work = async (delay: number): Promise<void> => {
      await withLock(dataDir, async () => {
        active += 1;
        if (active > 1) overlapped = true;
        await Bun.sleep(delay);
        active -= 1;
      });
    };
    await Promise.all([work(15), work(1), work(1)]);
    expect(overlapped).toBe(false);
    expect(await readdir(dataDir)).not.toContain('.write.lock');
  });

  it('graph.json 삭제 후 replay가 LLM 0회로 동일 상태를 복원한다', async () => {
    const empty = createEmptyGraph();
    const graph = projectGraph(
      empty,
      [
        {
          op: 'add',
          id: 'memo_1',
          node: {
            kind: 'task',
            status: 'open',
            content: '할일 하나',
            deadline: null,
            tags: ['남은 할일'],
            sensitive: false,
          },
        },
      ],
      { now: NOW, eventId: 'evt_idem_1' }
    );
    const patch = patchFor(
      empty,
      [
        {
          op: 'add',
          id: 'memo_1',
          node: {
            kind: 'task',
            status: 'open',
            content: '할일 하나',
            deadline: null,
            tags: ['남은 할일'],
            sensitive: false,
          },
        },
      ],
      'idem_1'
    );
    await appendConfirmedPatches([patch], dataDir);
    await writeGraph(graph, dataDir);

    await unlink(storePaths(dataDir).graph);
    const result = await replay(dataDir);
    expect(result.graph.nodes.memo_1.content).toBe('할일 하나');
    expect(result.graph.nodes.memo_1.revision).toBe(1);
    expect(result.graph.graphRevision).toBe(1);
    expect(result.graph).toEqual(graph);
  });

  it('undo는 역연산 패치를 남기고 이력만으로 같은 상태가 재현된다', async () => {
    const empty = createEmptyGraph();
    const addOps: ConfirmedPatch['ops'] = [
      {
        op: 'add',
        id: 'memo_1',
        node: {
          kind: 'task',
          status: 'open',
          content: '할일',
          deadline: null,
          tags: ['남은 할일'],
          sensitive: false,
        },
      },
      { op: 'tag', id: 'memo_1', add: ['급한일'], remove: [], expectRevision: 1 },
    ];
    const patch = patchFor(empty, addOps, 'idem_undo');
    await appendConfirmedPatches([patch], dataDir);
    const after = projectGraph(empty, addOps, { now: NOW, eventId: 'evt_undo' });
    await writeGraph(after, dataDir);

    const undo = buildUndoPatch(await readConfirmedPatches(dataDir), after, NOW);
    expect(undo).not.toBeNull();
    await appendConfirmedPatches([undo as ConfirmedPatch], dataDir);
    const undone = projectGraph(after, (undo as ConfirmedPatch).ops, { now: NOW });
    expect(undone.nodes.memo_1).toBeUndefined();

    const replayed = (await replay(dataDir)).graph;
    expect(replayed.nodes).toEqual(undone.nodes);
    expect(await readRawEvents(dataDir)).toEqual([]);
  });

  it('여러 패치가 있어도 순서대로 결정적으로 재생된다', async () => {
    const empty = createEmptyGraph();
    const first = patchFor(
      empty,
      [
        {
          op: 'add',
          id: 'memo_1',
          node: {
            kind: 'note',
            status: 'open',
            content: '기록',
            deadline: null,
            tags: [],
            sensitive: false,
          },
        },
      ],
      'idem_a'
    );
    const second = patchFor(
      { ...empty, graphRevision: 1 },
      [{ op: 'update', id: 'memo_1', set: { status: 'done' }, expectRevision: 1 }],
      'idem_b'
    );
    second.resultingGraphRevision = 2;
    await appendConfirmedPatches([first, second], dataDir);
    const graph = (await replay(dataDir)).graph;
    expect(graph.nodes.memo_1.status).toBe('done');
    expect(graph.graphRevision).toBe(2);
    expect((await readGraph(dataDir)).graphRevision).toBe(2);
  });

  it('cleanup', async () => {
    await rm(dataDir, { recursive: true, force: true });
  });
});
