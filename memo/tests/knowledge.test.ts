import { beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import {
  breadcrumb,
  categoryPath,
  categoryTree,
  ensureCategory,
  inferCategories,
  mergeCategory,
  migrateGraph,
  nodesInCategory,
  suggestMergeTargets,
} from '../src/core/categories.ts';
import type { ChatOptions, GatewayClient } from '../src/core/gateway.ts';
import { buildCategoryPatch, buildMergePatch, commitPatch } from '../src/core/patcher.ts';
import { renderKnowledge } from '../src/core/renderer.ts';
import {
  createEmptyGraph,
  ensureStore,
  projectGraph,
  readGraph,
  replay,
  writeGraph,
} from '../src/core/store.ts';
import { commitDraft, startDraft } from '../src/core/workflow.ts';

let dataDir: string;
const NOW = '2026-12-07T11:00:00+09:00';
const FLUID_TEXT =
  '수액 성분 정리: 기본은 수분, 전해질(염화나트륨 등), 포도당. 기초 수액(생리식염수, 포도당 수액, 하트만 용액)과 영양 수액(아미노산, 지질, 비타민B·C). 당뇨·심부전 환자는 혈당 상승과 부종에 주의.';

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memo-knowledge-'));
  await ensureStore(dataDir);
});

const noAi: GatewayClient = {
  async chatJson<T>(_options: ChatOptions, _schema: z.ZodType<T>): Promise<T> {
    throw new Error('이 테스트에서는 LLM을 호출하면 안 돼요');
  },
  async chatText(): Promise<string> {
    throw new Error('이 테스트에서는 LLM을 호출하면 안 돼요');
  },
};

describe('내용 기반 카테고리 트리', () => {
  it('지식 내용에서 상위→하위 카테고리를 만들고 breadcrumb를 만든다', () => {
    const base = createEmptyGraph();
    const inferred = inferCategories(base, FLUID_TEXT, { now: NOW });
    expect(inferred.ids.length).toBeGreaterThanOrEqual(1);
    expect(inferred.created.length).toBeGreaterThan(0);
    const path = categoryPath(inferred.graph, inferred.ids.at(-1) as string);
    expect(path.length).toBeGreaterThanOrEqual(1);
    expect(breadcrumb(inferred.graph, inferred.ids.at(-1))).toContain(' > ');
  });

  it('같은 이름은 재사용하고 카테고리 트리는 건수를 집계한다', () => {
    let graph = createEmptyGraph();
    const first = ensureCategory(graph, '의학', { now: NOW });
    graph = first.graph;
    const second = ensureCategory(graph, ' 의학 ', { now: NOW });
    expect(second.created).toBe(false);
    expect(second.category.id).toBe(first.category.id);

    const child = ensureCategory(graph, '수액', { parentId: first.category.id, now: NOW });
    graph = projectGraph(
      child.graph,
      [
        {
          op: 'add',
          id: 'memo_1',
          node: {
            kind: 'note',
            status: 'open',
            deadline: null,
            sensitive: false,
            content: FLUID_TEXT,
            tags: ['의학'],
            categories: [child.category.id],
          },
        },
      ],
      { now: NOW }
    );
    const tree = categoryTree(graph);
    expect(tree[0].name).toBe('의학');
    expect(tree[0].total).toBe(1);
    expect(tree[0].children[0].name).toBe('수액');
    expect(nodesInCategory(graph, first.category.id).length).toBe(1);
  });

  it('카테고리를 병합하면 노드 경로와 자식이 함께 옮겨간다', () => {
    let graph = createEmptyGraph();
    const a = ensureCategory(graph, '수액', { now: NOW });
    graph = a.graph;
    const b = ensureCategory(graph, '수액정보', { now: NOW });
    graph = b.graph;
    const child = ensureCategory(graph, '성분', { parentId: a.category.id, now: NOW });
    graph = projectGraph(
      child.graph,
      [
        {
          op: 'add',
          id: 'memo_1',
          node: {
            kind: 'note',
            status: 'open',
            deadline: null,
            sensitive: false,
            content: FLUID_TEXT,
            tags: [],
            categories: [a.category.id],
          },
        },
      ],
      { now: NOW }
    );
    const merged = mergeCategory(graph, a.category.id, b.category.id);
    expect(merged.categories[a.category.id]).toBeUndefined();
    expect(merged.categories[child.category.id].parentId).toBe(b.category.id);
    expect(merged.nodes.memo_1.categoryIds).toEqual([b.category.id]);
  });

  it('v1 그래프를 지식베이스 v2로 마이그레이션한다(기존 노드 유지)', () => {
    const old = {
      schemaVersion: 1,
      graphRevision: 2,
      nextNodeSeq: 2,
      tags: {},
      nodes: {
        memo_1: {
          id: 'memo_1',
          kind: 'note',
          status: 'done',
          content: FLUID_TEXT,
          deadline: null,
          tags: [],
          sensitive: false,
          relations: [],
          sourceEventIds: ['evt_1'],
          revision: 2,
          createdAt: NOW,
          updatedAt: NOW,
        },
      },
    };
    const migrated = migrateGraph(old as never);
    expect(migrated.schemaVersion).toBe(2);
    expect(Object.keys(migrated.categories).length).toBeGreaterThan(0);
    expect(migrated.nodes.memo_1.title).toContain('수액');
    expect(migrated.nodes.memo_1.categoryIds.length).toBeGreaterThan(0);
    expect(migrated.nodes.memo_1.tags).toContain('미분류');
    expect(migrated.nodes.memo_1.content).toBe(FLUID_TEXT);
  });
});

describe('지식 병합', () => {
  it('기존 지식에 내용을 이어 붙이고 새 노드를 만들지 않는다', async () => {
    // 시드도 커밋 경로로 넣어야 patches.jsonl ↔ graph.json이 어긋나지 않는다.
    await commitPatch(
      {
        patchId: 'pat_seed',
        eventId: 'evt_seed',
        source: 'manual',
        idempotencyKey: 'idem_seed',
        baseGraphRevision: 0,
        resultingGraphRevision: 1,
        approvedNewTags: [],
        ops: [
          {
            op: 'add',
            id: 'memo_1',
            node: {
              kind: 'note',
              status: 'open',
              deadline: null,
              sensitive: false,
              title: '수액',
              content: FLUID_TEXT,
              tags: ['의학'],
              categories: ['cat_1'],
            },
          },
        ],
        revertedPatchId: null,
        appliedAt: NOW,
      },
      dataDir
    );
    const graph = await readGraph(dataDir);
    const patch = buildMergePatch(graph, 'memo_1', '추가: 수액 교환 시 혈당을 확인한다.', {
      eventId: 'evt_merge',
      now: NOW,
    });
    expect(patch.ops.some((op) => op.op === 'add')).toBe(false);
    await commitPatch(patch, dataDir);
    const current = await readGraph(dataDir);
    expect(current.nodes.memo_1.content).toContain('혈당을 확인한다');
    expect(Object.keys(current.nodes).length).toBe(1);
    expect((await replay(dataDir)).graph.nodes.memo_1.content).toBe(current.nodes.memo_1.content);
  });

  it('미리보기에서 병합 대상을 고르면 LLM 호출 없이 패치가 바뀐다', async () => {
    const deps = { dataDir, gateway: noAi, now: NOW };
    await commitPatch(
      {
        patchId: 'pat_seed',
        eventId: 'evt_seed',
        source: 'manual',
        idempotencyKey: 'idem_seed',
        baseGraphRevision: 0,
        resultingGraphRevision: 1,
        approvedNewTags: [],
        ops: [
          {
            op: 'add',
            id: 'memo_1',
            node: {
              kind: 'note',
              status: 'open',
              deadline: null,
              sensitive: false,
              title: '수액 성분',
              content: FLUID_TEXT,
              tags: ['의학'],
            },
          },
        ],
        revertedPatchId: null,
        appliedAt: NOW,
      },
      dataDir
    );
    const similar = suggestMergeTargets(await readGraph(dataDir), FLUID_TEXT, 3);
    expect(similar[0].id).toBe('memo_1');

    const merged = await startDraft(`${FLUID_TEXT} 추가 문장`, deps, {
      quick: true,
      mergeInto: 'memo_1',
    });
    expect(merged.status).toBe('ready');
    expect(merged.patch?.ops.some((op) => op.op === 'add')).toBe(false);
    await commitDraft(merged.draftId, deps);
    expect((await readGraph(dataDir)).nodes.memo_1.content).toContain('추가 문장');
    expect(Object.keys((await readGraph(dataDir)).nodes).length).toBe(1);
  });

  it('카테고리 추가/재분류도 패치 이력에 남는다', async () => {
    const graph = projectGraph(
      createEmptyGraph(),
      [
        {
          op: 'add',
          id: 'memo_1',
          node: {
            kind: 'note',
            status: 'open',
            deadline: null,
            sensitive: false,
            content: FLUID_TEXT,
            tags: [],
          },
        },
      ],
      { now: NOW }
    );
    await writeGraph(graph, dataDir);
    await commitPatch(
      buildCategoryPatch(graph, { type: 'add', name: '의학', parentId: null }, NOW),
      dataDir
    );
    const current = await readGraph(dataDir);
    const category = Object.values(current.categories).find((item) => item.name === '의학');
    expect(category).toBeDefined();
    const patch = buildCategoryPatch(
      current,
      {
        type: 'reclassify',
        id: 'memo_1',
        categoryIds: ['의학'],
      },
      NOW
    );
    await commitPatch(patch, dataDir);
    expect((await readGraph(dataDir)).nodes.memo_1.categoryIds).toEqual([category?.id as string]);
  });

  it('기본 뷰는 카테고리 경로와 제목·요약을 보여준다', () => {
    let graph = createEmptyGraph();
    const medical = ensureCategory(graph, '의학', { now: NOW });
    graph = medical.graph;
    const fluid = ensureCategory(graph, '수액', { parentId: medical.category.id, now: NOW });
    graph = projectGraph(
      fluid.graph,
      [
        {
          op: 'add',
          id: 'memo_1',
          node: {
            kind: 'note',
            status: 'open',
            deadline: null,
            sensitive: false,
            title: '수액 성분 정리',
            summary: '기초 수액과 영양 수액',
            content: FLUID_TEXT,
            tags: ['의학'],
            categories: [fluid.category.id],
          },
        },
      ],
      { now: NOW }
    );
    const markdown = renderKnowledge(graph);
    expect(markdown).toContain('의학 > 수액');
    expect(markdown).toContain('**수액 성분 정리**');
    expect(markdown).toContain('기초 수액과 영양 수액');
  });

  it('cleanup', async () => {
    await rm(dataDir, { recursive: true, force: true });
  });
});
