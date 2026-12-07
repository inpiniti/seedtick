// 저장소 — JSONL append, atomic write, lockfile, 결정적 리플레이, Undo
// 설계 근거: docs/data-model.md, docs/architecture.md 5절.

import { appendFile, mkdir, open, readFile, rename, stat, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { z } from 'zod';
import { migrateGraph } from './categories.ts';
import { ConcurrencyError } from './errors.ts';
import {
  type ConfirmedPatch,
  type MemoGraph,
  type PatchOpResolved,
  type RawEvent,
  type RenderCache,
  type ResolvedNodeInput,
  type SecretVault,
  type TagDef,
  confirmedPatchSchema,
  graphSchema,
  rawEventSchema,
  renderCacheSchema,
  vaultSchema,
} from './schemas.ts';

export interface StorePaths {
  dataDir: string;
  raw: string;
  patches: string;
  graph: string;
  vault: string;
  renderCache: string;
  lock: string;
}

export interface ProjectContext {
  now?: string;
  eventId?: string;
  /** true이면 expectRevision 검사. 리플레이는 과거 상태를 재현하므로 false. */
  strictRevisions?: boolean;
}

const DEFAULT_TAGS: Record<string, TagDef> = {
  '남은 할일': { aliases: ['할일', 'todo', '남은할일'], description: '미완료 작업' },
  급한일: { aliases: ['urgent', '긴급'], description: '기한이 임박한 작업' },
  계정정보: { aliases: ['계정', '권한'], description: '계정/권한 관련. 민감' },
};

export function resolveDataDir(baseDir = process.cwd()): string {
  const override = process.env.MEMO_DATA_DIR;
  return override?.trim() ? resolve(override) : join(baseDir, 'data');
}

export function storePaths(dataDir = resolveDataDir()): StorePaths {
  return {
    dataDir,
    raw: join(dataDir, 'raw.jsonl'),
    patches: join(dataDir, 'patches.jsonl'),
    graph: join(dataDir, 'graph.json'),
    vault: join(dataDir, 'vault.json'),
    renderCache: join(dataDir, 'render-cache.json'),
    lock: join(dataDir, '.write.lock'),
  };
}

export function createEmptyGraph(): MemoGraph {
  return {
    schemaVersion: 2,
    graphRevision: 0,
    nextNodeSeq: 1,
    nextCategorySeq: 1,
    tags: structuredClone(DEFAULT_TAGS),
    categories: {},
    nodes: {},
  };
}

export function createEmptyVault(): SecretVault {
  return { schemaVersion: 1, nextSecretSeq: 1, secrets: {} };
}

function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function isAlreadyExists(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST';
}

async function readTextIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/** tmp → fsync → rename. graph/vault/render-cache 모두 이 경로만 쓴다. */
export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}`;
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, path);
}

/** CLI/웹 API 동시 쓰기를 직렬화한다. 30초 지난 락은 stale로 간주해 회수. */
export async function withLock<T>(dataDir: string, task: () => Promise<T>): Promise<T> {
  const paths = storePaths(dataDir);
  await mkdir(dataDir, { recursive: true });
  const deadline = Date.now() + 5_000;
  let acquired = false;
  while (!acquired) {
    try {
      const handle = await open(paths.lock, 'wx');
      try {
        await handle.writeFile(
          JSON.stringify({ pid: process.pid, at: new Date().toISOString() }),
          'utf8'
        );
        await handle.sync();
      } finally {
        await handle.close();
      }
      acquired = true;
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
      const info = await stat(paths.lock).catch(() => null);
      if (info && Date.now() - info.mtimeMs > 30_000) {
        await unlink(paths.lock).catch(() => undefined);
      } else if (Date.now() >= deadline) {
        throw new Error('다른 메모 작업이 아직 끝나지 않았어요. 잠시 뒤에 다시 시도해 주세요.');
      } else {
        await Bun.sleep(25);
      }
    }
  }
  try {
    return await task();
  } finally {
    await unlink(paths.lock).catch(() => undefined);
  }
}

export async function readJsonl<T>(path: string, schema: z.ZodType<T>): Promise<T[]> {
  const text = await readTextIfExists(path);
  if (!text) return [];
  const result: T[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    try {
      result.push(schema.parse(JSON.parse(line)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${path}:${i + 1} 줄을 읽을 수 없어요 — ${message}`);
    }
  }
  return result;
}

export async function appendJsonl(path: string, records: unknown[]): Promise<void> {
  if (records.length === 0) return;
  await mkdir(dirname(path), { recursive: true });
  const body = `${records.map((r) => JSON.stringify(r)).join('\n')}\n`;
  await appendFile(path, body, 'utf8');
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    return isNotFound(error);
  }
}

/** 없는 파일만 만든다 — 기존 지식·볼트·이력을 절대 덮어쓰지 않는다. */
export async function ensureStore(dataDir = resolveDataDir()): Promise<StorePaths> {
  const paths = storePaths(dataDir);
  await mkdir(dataDir, { recursive: true });
  if (!(await exists(paths.raw))) await appendJsonl(paths.raw, []);
  if (!(await exists(paths.patches))) await appendJsonl(paths.patches, []);
  if (!(await exists(paths.graph))) await writeJsonAtomic(paths.graph, createEmptyGraph());
  if (!(await exists(paths.vault))) await writeJsonAtomic(paths.vault, createEmptyVault());
  if (!(await exists(paths.renderCache))) await writeJsonAtomic(paths.renderCache, {});
  return paths;
}

/** 파일이 없으면 빈 기본값을 반환한다(읽기 전용 안전성). */
export async function readGraph(dataDir = resolveDataDir()): Promise<MemoGraph> {
  const paths = storePaths(dataDir);
  const text = await readTextIfExists(paths.graph);
  if (!text) return createEmptyGraph();
  try {
    const parsed = graphSchema.safeParse(JSON.parse(text));
    if (parsed.success) return migrateGraph(parsed.data);
  } catch {
    // 손상된 JSON도 아래 결정적 복원 경로로 처리한다.
  }
  // 손상된 graph.json은 patches.jsonl로 복원한다(LLM 호출 0회).
  const patches = await readConfirmedPatches(dataDir);
  return rebuildGraph(patches);
}

/** 기존 v1 그래프를 v2 지식베이스로 영구 변환(최초 1회만 기록). */
export async function ensureMigrated(dataDir = resolveDataDir()): Promise<MemoGraph> {
  return withLock(dataDir, async () => {
    const raw = await readTextIfExists(storePaths(dataDir).graph);
    let current = createEmptyGraph();
    if (raw) {
      try {
        const parsed = graphSchema.safeParse(JSON.parse(raw));
        if (parsed.success) current = parsed.data;
      } catch {
        current = rebuildGraph(await readConfirmedPatches(dataDir));
      }
    }
    const migrated = migrateGraph(current);
    if (JSON.stringify(migrated) !== JSON.stringify(current)) await writeGraph(migrated, dataDir);
    return migrated;
  });
}

export async function writeGraph(graph: MemoGraph, dataDir = resolveDataDir()): Promise<void> {
  await writeJsonAtomic(storePaths(dataDir).graph, graph);
}

export async function readVault(dataDir = resolveDataDir()): Promise<SecretVault> {
  const paths = storePaths(dataDir);
  const text = await readTextIfExists(paths.vault);
  if (!text) return createEmptyVault();
  return vaultSchema.parse(JSON.parse(text));
}

export async function writeVault(vault: SecretVault, dataDir = resolveDataDir()): Promise<void> {
  await writeJsonAtomic(storePaths(dataDir).vault, vault);
}

export async function readRawEvents(dataDir = resolveDataDir()): Promise<RawEvent[]> {
  return readJsonl(storePaths(dataDir).raw, rawEventSchema);
}

export async function appendRawEvents(
  events: RawEvent[],
  dataDir = resolveDataDir()
): Promise<void> {
  await appendJsonl(storePaths(dataDir).raw, events);
}

export async function readConfirmedPatches(dataDir = resolveDataDir()): Promise<ConfirmedPatch[]> {
  return readJsonl(storePaths(dataDir).patches, confirmedPatchSchema);
}

export async function appendConfirmedPatches(
  patches: ConfirmedPatch[],
  dataDir = resolveDataDir()
): Promise<void> {
  await appendJsonl(storePaths(dataDir).patches, patches);
}

export async function readRenderCache(dataDir = resolveDataDir()): Promise<RenderCache> {
  const paths = storePaths(dataDir);
  const text = await readTextIfExists(paths.renderCache);
  if (!text) return {};
  return renderCacheSchema.parse(JSON.parse(text));
}

export async function writeRenderCache(
  cache: RenderCache,
  dataDir = resolveDataDir()
): Promise<void> {
  await writeJsonAtomic(storePaths(dataDir).renderCache, cache);
}

export function findPatchByIdempotencyKey(
  patches: ConfirmedPatch[],
  key: string
): ConfirmedPatch | undefined {
  return patches.find((patch) => patch.idempotencyKey === key);
}

function nodeSeq(id: string): number {
  const match = /^memo_(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

function withNode(
  graph: MemoGraph,
  id: string,
  context: ProjectContext,
  mutate: (node: MemoGraph['nodes'][string]) => void,
  bumped: Set<string>
): void {
  const node = graph.nodes[id];
  if (!node) throw new Error(`노드 ${id}를 찾을 수 없어요.`);
  mutate(node);
  if (!bumped.has(id)) {
    bumped.add(id);
    node.revision += 1;
    node.updatedAt = context.now ?? new Date().toISOString();
  }
}

/** 순수 프로젝션 — 검증된 확정 패치를 그래프에 적용한다. */
export function projectGraph(
  base: MemoGraph,
  ops: PatchOpResolved[],
  context: ProjectContext = {}
): MemoGraph {
  const graph = structuredClone(base);
  const now = context.now ?? new Date().toISOString();
  const ctx: ProjectContext = { ...context, now };
  const bumped = new Set<string>();

  // 같은 노드에 update+tag가 함께 있어도 적용 '전' revision을 기준으로 한 번만 검사한다.
  if (ctx.strictRevisions) {
    for (const op of ops) {
      if (op.op !== 'update' && op.op !== 'tag') continue;
      const node = base.nodes[op.id];
      if (!node) throw new Error(`노드 ${op.id}를 찾을 수 없어요.`);
      if (op.expectRevision !== node.revision) {
        throw new ConcurrencyError(`${op.id}의 revision이 달라졌어요. 최신 내용을 확인해 주세요.`);
      }
    }
  }

  for (const op of ops) {
    switch (op.op) {
      case 'add': {
        if (graph.nodes[op.id]) throw new Error(`이미 있는 ID예요: ${op.id}`);
        const { categories, ...nodeFields } = structuredClone(op.node);
        graph.nodes[op.id] = {
          id: op.id,
          ...nodeFields,
          title: nodeFields.title ?? '',
          summary: nodeFields.summary ?? '',
          categoryIds: categories ?? [],
          relations: [],
          sourceEventIds: ctx.eventId ? [ctx.eventId] : [],
          revision: 1,
          createdAt: now,
          updatedAt: now,
        };
        graph.nextNodeSeq = Math.max(graph.nextNodeSeq, nodeSeq(op.id) + 1);
        break;
      }
      case 'update': {
        withNode(
          graph,
          op.id,
          ctx,
          (node) => {
            Object.assign(node, structuredClone(op.set));
          },
          bumped
        );
        break;
      }
      case 'tag': {
        withNode(
          graph,
          op.id,
          ctx,
          (node) => {
            // revision 검사는 위의 사전 검사에서 적용 전 값으로 한 번만 한다.
            // 여기서 다시 검사하면 같은 노드의 update가 올린 revision 때문에 오탐이 난다.
            const removed = new Set(op.remove);
            const next = node.tags.filter((tag) => !removed.has(tag));
            for (const tag of op.add) if (!next.includes(tag)) next.push(tag);
            node.tags = next;
          },
          bumped
        );
        break;
      }
      case 'link': {
        if (op.from === op.to) throw new Error('자기 자신을 참조할 수 없어요.');
        if (!graph.nodes[op.from] || !graph.nodes[op.to]) {
          throw new Error(`관계를 연결할 노드를 찾을 수 없어요: ${op.from} → ${op.to}`);
        }
        withNode(
          graph,
          op.from,
          ctx,
          (node) => {
            const exists = node.relations.some(
              (rel) => rel.target === op.to && rel.type === op.type
            );
            if (!exists) node.relations.push({ target: op.to, type: op.type });
          },
          bumped
        );
        break;
      }
      case 'unlink': {
        withNode(
          graph,
          op.from,
          ctx,
          (node) => {
            node.relations = node.relations.filter(
              (rel) => !(rel.target === op.to && (!op.type || rel.type === op.type))
            );
          },
          bumped
        );
        break;
      }
      case 'remove': {
        if (!graph.nodes[op.id]) throw new Error(`노드 ${op.id}를 찾을 수 없어요.`);
        delete graph.nodes[op.id];
        for (const node of Object.values(graph.nodes)) {
          node.relations = node.relations.filter((rel) => rel.target !== op.id);
        }
        break;
      }
      case 'setTagDef': {
        if (op.def) graph.tags[op.name] = structuredClone(op.def);
        else delete graph.tags[op.name];
        break;
      }
      case 'setCategory': {
        if (op.category) graph.categories[op.id] = structuredClone(op.category);
        else delete graph.categories[op.id];
        break;
      }
    }
  }

  graph.graphRevision = base.graphRevision + 1;
  return graph;
}

/** patches.jsonl만으로 graph.json을 100% 동일하게 재구축(LLM 호출 0회). */
export function rebuildGraph(patches: ConfirmedPatch[]): MemoGraph {
  let graph = createEmptyGraph();
  for (const patch of patches) {
    graph = projectGraph(graph, patch.ops, {
      now: patch.appliedAt,
      eventId: patch.eventId,
      strictRevisions: false,
    });
    graph.graphRevision = patch.resultingGraphRevision;
    graph.nextNodeSeq = Math.max(graph.nextNodeSeq, nextSeqFromPatch(patch));
  }
  return graph;
}

function nextSeqFromPatch(patch: ConfirmedPatch): number {
  let seq = 0;
  for (const op of patch.ops) {
    if (op.op === 'add') seq = Math.max(seq, nodeSeq(op.id) + 1);
  }
  return seq;
}

export async function replay(
  dataDir = resolveDataDir()
): Promise<{ patches: number; graph: MemoGraph }> {
  const patches = await readConfirmedPatches(dataDir);
  const graph = migrateGraph(rebuildGraph(patches));
  await writeGraph(graph, dataDir);
  await writeRenderCache({}, dataDir);
  return { patches: patches.length, graph };
}

function nodeToInput(node: MemoGraph['nodes'][string]): ResolvedNodeInput {
  return {
    kind: node.kind,
    status: node.status,
    title: node.title,
    summary: node.summary,
    content: node.content,
    deadline: node.deadline,
    tags: [...node.tags],
    categories: [...node.categoryIds],
    sensitive: node.sensitive,
  };
}

/** 직전 패치의 역연산 패치를 만든다. remove/unlink는 undo 전용 내부 op. */
export function buildUndoPatch(
  patches: ConfirmedPatch[],
  graph: MemoGraph,
  now = new Date().toISOString()
): ConfirmedPatch | null {
  const last = patches.at(-1);
  if (!last) return null;

  // 직전 패치 적용 직전 상태를 결정적으로 재구성한다.
  const before = rebuildGraph(patches.slice(0, -1));
  const inverse: PatchOpResolved[] = [];
  for (const op of [...last.ops].reverse()) {
    switch (op.op) {
      case 'add':
        inverse.push({ op: 'remove', id: op.id });
        break;
      case 'remove': {
        const node = before.nodes[op.id];
        if (node) inverse.push({ op: 'add', id: op.id, node: nodeToInput(node) });
        break;
      }
      case 'update': {
        const old = before.nodes[op.id];
        if (old) {
          const set: Record<string, unknown> = {};
          for (const key of Object.keys(op.set)) {
            const value = old[key as keyof typeof old];
            if (value !== undefined) set[key] = structuredClone(value);
          }
          inverse.push({
            op: 'update',
            id: op.id,
            set: set as typeof op.set,
            expectRevision: old.revision,
          });
        }
        break;
      }
      case 'tag': {
        const old = before.nodes[op.id];
        if (old) {
          const oldTags = new Set(old.tags);
          const newTags = new Set(graph.nodes[op.id]?.tags ?? []);
          inverse.push({
            op: 'tag',
            id: op.id,
            add: [...oldTags].filter((tag) => !newTags.has(tag)),
            remove: [...newTags].filter((tag) => !oldTags.has(tag)),
            expectRevision: old.revision,
          });
        }
        break;
      }
      case 'link':
        inverse.push({ op: 'unlink', from: op.from, to: op.to, type: op.type });
        break;
      case 'unlink':
        inverse.push({ op: 'link', from: op.from, to: op.to, type: op.type ?? 'references' });
        break;
      case 'setTagDef': {
        const old = before.tags[op.name] ?? null;
        inverse.push({ op: 'setTagDef', name: op.name, def: old ? structuredClone(old) : null });
        break;
      }
      case 'setCategory': {
        const old = before.categories[op.id] ?? null;
        inverse.push({
          op: 'setCategory',
          id: op.id,
          category: old ? structuredClone(old) : null,
        });
        break;
      }
    }
  }

  return {
    patchId: `pat_undo_${last.patchId}`,
    eventId: last.eventId,
    source: 'undo',
    idempotencyKey: `undo:${last.patchId}`,
    baseGraphRevision: graph.graphRevision,
    resultingGraphRevision: graph.graphRevision + 1,
    approvedNewTags: [],
    ops: inverse,
    revertedPatchId: last.patchId,
    appliedAt: now,
  };
}
