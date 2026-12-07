import { beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ConcurrencyError,
  PatchRejectedError,
  buildStatusPatch,
  buildTagPatch,
  buildVocabPatch,
  commitPatch,
  normalizeTag,
  suggestTagMerges,
  validatePatch,
} from '../src/core/patcher.ts';
import {
  createEmptyGraph,
  ensureStore,
  projectGraph,
  readConfirmedPatches,
  readGraph,
} from '../src/core/store.ts';

let dataDir: string;
const NOW = '2026-12-07T10:00:00+09:00';

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memo-patcher-'));
  await ensureStore(dataDir);
});

const baseNode = {
  kind: 'task' as const,
  status: 'open' as const,
  content: '기존 메모 @secret_001',
  deadline: null,
  tags: ['남은 할일'],
  sensitive: true,
};

describe('태그 정규화', () => {
  it('별칭·해시·공백 변형을 공식명으로 바꾼다', () => {
    const graph = createEmptyGraph();
    expect(normalizeTag('할일', graph)).toBe('남은 할일');
    expect(normalizeTag('urgent', graph)).toBe('급한일');
    expect(normalizeTag(' #남은  할일 ', graph)).toBe('남은 할일');
    expect(normalizeTag('없는태그', graph)).toBeNull();
  });

  it('유사 별칭 병합을 제안한다', () => {
    const graph = createEmptyGraph();
    graph.tags.할일 = { aliases: ['todo'], description: '' };
    expect(suggestTagMerges(graph).some((item) => item.into === '남은 할일')).toBe(true);
  });
});

describe('패치 검증', () => {
  it('tempId를 실제 ID로 해석하고 link를 함께 확정한다', () => {
    const graph = createEmptyGraph();
    const result = validatePatch({
      request: {
        status: 'ok',
        patches: [
          {
            op: 'add',
            tempId: '$new_1',
            node: { ...baseNode, content: '새 메모 @secret_001', tags: ['할일'] },
          },
          { op: 'link', from: '$new_1', to: 'memo_1', type: 'references' },
        ],
        newTagSuggestions: [],
      },
      graph: projectGraph(
        graph,
        [{ op: 'add', id: 'memo_1', node: { ...baseNode, content: '기존 @secret_001' } }],
        { now: NOW }
      ),
      eventId: 'evt_1',
      secretRefs: ['secret_001'],
      secretValues: ['very-secret-value'],
      idempotencyKey: 'idem_1',
      now: NOW,
    });
    expect(result.status).toBe('ready');
    expect(result.patch?.ops[0]).toMatchObject({ op: 'add', id: 'memo_2' });
    expect(result.patch?.ops[1]).toMatchObject({ op: 'link', from: 'memo_2', to: 'memo_1' });
    expect(result.warnings).toEqual([]);
  });

  it('사전에 없는 태그는 newTagSuggestions일 때만 승인한다', () => {
    const graph = createEmptyGraph();
    const request = {
      status: 'ok',
      patches: [{ op: 'add', tempId: '$new_1', node: { ...baseNode, tags: ['권한이관'] } }],
      newTagSuggestions: [],
    };
    expect(() =>
      validatePatch({
        request,
        graph,
        eventId: 'evt',
        secretRefs: [],
        secretValues: [],
        idempotencyKey: 'idem',
        now: NOW,
      })
    ).toThrow(PatchRejectedError);

    const approved = validatePatch({
      request: { ...request, newTagSuggestions: ['권한이관'] },
      graph,
      eventId: 'evt',
      secretRefs: [],
      secretValues: [],
      idempotencyKey: 'idem',
      now: NOW,
    });
    expect(approved.patch?.approvedNewTags).toEqual(['권한이관']);
    expect(approved.patch?.ops.some((op) => op.op === 'setTagDef')).toBe(true);
  });

  it('revision 불일치와 자기 참조를 거부한다', () => {
    const graph = createEmptyGraph();
    const withNode = projectGraph(graph, [{ op: 'add', id: 'memo_1', node: baseNode }], {
      now: NOW,
    });
    expect(() =>
      validatePatch({
        request: {
          status: 'ok',
          patches: [{ op: 'update', id: 'memo_1', set: { status: 'done' }, expectRevision: 9 }],
          newTagSuggestions: [],
        },
        graph: withNode,
        eventId: 'evt',
        secretRefs: [],
        secretValues: [],
        idempotencyKey: 'idem',
        now: NOW,
      })
    ).toThrow(ConcurrencyError);
    expect(() =>
      validatePatch({
        request: {
          status: 'ok',
          patches: [{ op: 'link', from: 'memo_1', to: 'memo_1', type: 'references' }],
          newTagSuggestions: [],
        },
        graph: withNode,
        eventId: 'evt',
        secretRefs: [],
        secretValues: [],
        idempotencyKey: 'idem',
        now: NOW,
      })
    ).toThrow(PatchRejectedError);
  });

  it('평문 비밀값이 섞인 패치를 거부한다', () => {
    const graph = createEmptyGraph();
    expect(() =>
      validatePatch({
        request: {
          status: 'ok',
          patches: [
            {
              op: 'add',
              tempId: '$new_1',
              node: { ...baseNode, content: '암호 very-secret-value' },
            },
          ],
          newTagSuggestions: [],
        },
        graph,
        eventId: 'evt',
        secretRefs: ['secret_001'],
        secretValues: ['very-secret-value'],
        idempotencyKey: 'idem',
        now: NOW,
      })
    ).toThrow(PatchRejectedError);
  });
});

describe('트랜잭션', () => {
  it('배치 중 하나라도 실패하면 아무 파일도 바꾸지 않는다', async () => {
    const patch = {
      patchId: 'pat_1',
      eventId: 'evt_1',
      source: 'ai' as const,
      idempotencyKey: 'idem_fail',
      baseGraphRevision: 0,
      resultingGraphRevision: 1,
      approvedNewTags: [],
      revertedPatchId: null,
      appliedAt: NOW,
      ops: [
        { op: 'add' as const, id: 'memo_1', node: baseNode },
        {
          op: 'update' as const,
          id: 'memo_999',
          set: { status: 'done' as const },
          expectRevision: 1,
        },
      ],
    };
    await expect(commitPatch(patch, dataDir)).rejects.toThrow();
    expect(await readConfirmedPatches(dataDir)).toEqual([]);
    expect((await readGraph(dataDir)).nodes).toEqual({});
  });

  it('수동 패치가 같은 revision을 두 번 검사한다', async () => {
    const graph = createEmptyGraph();
    const withNode = projectGraph(graph, [{ op: 'add', id: 'memo_1', node: baseNode }], {
      now: NOW,
    });
    await commitPatch(
      {
        patchId: 'pat_init',
        eventId: 'evt_init',
        source: 'ai',
        idempotencyKey: 'idem_init',
        baseGraphRevision: 0,
        resultingGraphRevision: 1,
        approvedNewTags: [],
        revertedPatchId: null,
        appliedAt: NOW,
        ops: [{ op: 'add', id: 'memo_1', node: baseNode }],
      },
      dataDir
    );
    const stale = buildStatusPatch(withNode, 'memo_1', 'done', NOW);
    const op = stale.ops[0];
    if (op.op === 'update') stale.ops[0] = { ...op, expectRevision: 9 };
    await expect(commitPatch(stale, dataDir)).rejects.toThrow(ConcurrencyError);
    const fresh = buildStatusPatch(await readGraph(dataDir), 'memo_1', 'done', NOW);
    await commitPatch(fresh, dataDir);
    expect((await readGraph(dataDir)).nodes.memo_1.status).toBe('done');
  });

  it('동일 idempotencyKey는 중복 적용하지 않는다', async () => {
    const patch = {
      patchId: 'pat_1',
      eventId: 'evt_1',
      source: 'manual' as const,
      idempotencyKey: 'idem_dup',
      baseGraphRevision: 0,
      resultingGraphRevision: 1,
      approvedNewTags: [],
      revertedPatchId: null,
      appliedAt: NOW,
      ops: [{ op: 'add' as const, id: 'memo_1', node: baseNode }],
    };
    await commitPatch(patch, dataDir);
    await expect(commitPatch({ ...patch, patchId: 'pat_2' }, dataDir)).rejects.toThrow(
      PatchRejectedError
    );
    expect((await readConfirmedPatches(dataDir)).length).toBe(1);
  });

  it('태그 사전 변경도 패치 이력에 남는다', async () => {
    const patch = buildVocabPatch(
      createEmptyGraph(),
      { type: 'add', name: '투자', aliases: ['invest'] },
      NOW
    );
    await commitPatch(patch, dataDir);
    expect((await readGraph(dataDir)).tags.투자.aliases).toEqual(['invest']);
    await commitPatch(
      {
        patchId: 'pat_node',
        eventId: 'evt_node',
        source: 'ai',
        idempotencyKey: 'idem_node',
        baseGraphRevision: 1,
        resultingGraphRevision: 2,
        approvedNewTags: [],
        revertedPatchId: null,
        appliedAt: NOW,
        ops: [{ op: 'add', id: 'memo_1', node: baseNode }],
      },
      dataDir
    );
    expect(buildTagPatch(await readGraph(dataDir), 'memo_1', ['invest'], []).ops[0]).toMatchObject({
      op: 'tag',
    });
  });

  it('cleanup', async () => {
    await rm(dataDir, { recursive: true, force: true });
  });
});
