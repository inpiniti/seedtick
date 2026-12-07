// (B) 패치 생성·검증·미리보기·트랜잭션 적용 + 직접 조작 패치 빌더
// 설계 근거: docs/data-model.md 6~7절, docs/architecture.md 5절.

import { randomUUID } from 'node:crypto';
import {
  deriveSummary,
  deriveTitle,
  ensureCategory,
  extractTopics,
  findCategoryByName,
  inferCategories,
  mergeCategory,
  moveCategory,
} from './categories.ts';
import { ConcurrencyError, PatchRejectedError } from './errors.ts';
import { containsSecretPattern, missingSecretRefs } from './masker.ts';
import {
  type Category,
  type ConfirmedPatch,
  type MemoGraph,
  type PatchOpResolved,
  type PatchResponse,
  type PatchSource,
  type RawEvent,
  type RelationType,
  type TagDef,
  type UpdateSet,
  patchResponseSchema,
} from './schemas.ts';
import {
  appendConfirmedPatches,
  appendRawEvents,
  findPatchByIdempotencyKey,
  projectGraph,
  readConfirmedPatches,
  readGraph,
  withLock,
  writeGraph,
} from './store.ts';

export { ConcurrencyError, PatchRejectedError } from './errors.ts';

export function cleanTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, '');
}

/** 사전의 공식명/별칭/공백·해시 변형을 공식명으로 정규화. 없으면 null. */
export function normalizeTag(raw: string, graph: MemoGraph): string | null {
  const cleaned = cleanTag(raw);
  if (!cleaned) return null;
  const needle = cleaned.toLowerCase();
  for (const [official, def] of Object.entries(graph.tags)) {
    if (cleanTag(official).toLowerCase() === needle) return official;
    if (def.aliases.some((alias) => cleanTag(alias).toLowerCase() === needle)) return official;
  }
  return null;
}

export function tagDictionaryLines(graph: MemoGraph): string[] {
  return Object.entries(graph.tags).map(
    ([official, def]) => `${official} | ${def.aliases.join(', ') || '(별칭 없음)'}`
  );
}

export interface ValidationInput {
  request: unknown;
  graph: MemoGraph;
  eventId: string;
  secretRefs: string[];
  secretValues: string[];
  idempotencyKey: string;
  now?: string;
}

export interface ValidationResult {
  status: 'ready' | 'need_clarification';
  patch: ConfirmedPatch | null;
  reason?: string;
  warnings: string[];
}

/** AI 출력 → 도메인 불변성 검증 → 확정 패치. 하나라도 실패하면 배치 전체 거부. */
export function validatePatch(input: ValidationInput): ValidationResult {
  const parsed: PatchResponse = patchResponseSchema.parse(input.request);
  if (parsed.status === 'need_clarification') {
    return {
      status: 'need_clarification',
      patch: null,
      reason: parsed.reason ?? '대상이 명확하지 않아요. 조금 더 구체적으로 적어 주세요.',
      warnings: [],
    };
  }
  const ops = parsed.patches;
  if (ops.length === 0) throw new PatchRejectedError('적용할 변경이 없어요.');

  const graph = input.graph;
  const now = input.now ?? new Date().toISOString();
  let workingGraph = graph;
  const newCategories: Category[] = [];
  const approved = new Map<string, string>();

  // LLM이 태그를 비워도 내용에서 최소 1개는 자동으로 붙인다(빈 태그 노드 방지).
  const inferTagNames = (text: string): string[] => {
    const found = new Set<string>();
    const lower = text.toLowerCase();
    for (const [official, def] of Object.entries(graph.tags)) {
      if ([official, ...def.aliases].some((name) => lower.includes(name.toLowerCase()))) {
        found.add(official);
      }
    }
    if (found.size === 0) {
      for (const topic of extractTopics(text).slice(0, 2)) found.add(topic);
    }
    if (found.size === 0) found.add('미분류');
    return [...found].slice(0, 4);
  };

  const ensureCat = (name: string, parentId: string | null = null): string => {
    const result = ensureCategory(workingGraph, name, { parentId, now });
    workingGraph = result.graph;
    if (result.created) newCategories.push(result.category);
    return result.category.id;
  };
  const resolveCategory = (raw: string): string => {
    const found = findCategoryByName(workingGraph, raw);
    return found ? found.id : ensureCat(raw);
  };

  for (const suggestion of parsed.newTagSuggestions) {
    const cleaned = cleanTag(suggestion);
    if (!cleaned) continue;
    const official = normalizeTag(cleaned, graph);
    if (official) approved.set(cleaned, official);
    else approved.set(cleaned, cleaned);
  }

  const tempIds = new Set<string>();
  const idMap = new Map<string, string>();
  let seq = graph.nextNodeSeq;
  for (const op of ops) {
    if (op.op === 'add') {
      if (tempIds.has(op.tempId)) throw new PatchRejectedError(`tempId가 중복됐어요: ${op.tempId}`);
      tempIds.add(op.tempId);
      while (graph.nodes[`memo_${seq}`]) seq += 1;
      idMap.set(op.tempId, `memo_${seq}`);
      seq += 1;
    }
  }

  const resolveId = (id: string): string => {
    if (idMap.has(id)) return idMap.get(id) as string;
    if (graph.nodes[id]) return id;
    throw new PatchRejectedError(`노드를 찾을 수 없어요: ${id}`);
  };

  const resolveTag = (raw: string): string => {
    const official = normalizeTag(raw, graph);
    if (official) return official;
    const cleaned = cleanTag(raw);
    const approvedName = approved.get(cleaned);
    if (approvedName) return approvedName;
    throw new PatchRejectedError(
      `사전에 없는 태그예요: ${raw} (newTagSuggestions에 추가해 주세요)`
    );
  };

  const resolved: PatchOpResolved[] = [];
  const contentParts: string[] = [];
  for (const op of ops) {
    switch (op.op) {
      case 'add': {
        const autoTagged = op.node.tags.length === 0;
        const rawTags = autoTagged ? inferTagNames(op.node.content) : op.node.tags;
        if (autoTagged) {
          for (const tag of rawTags) {
            if (!normalizeTag(tag, graph) && !approved.has(cleanTag(tag))) {
              approved.set(cleanTag(tag), cleanTag(tag));
            }
          }
        }
        const tags = [...new Set(rawTags.map(resolveTag))];
        const suggested = [...new Set(op.node.categories ?? [])];
        const inferred = inferCategories(
          workingGraph,
          `${op.node.title ?? ''} ${op.node.content} ${suggested.join(' ')}`,
          { now }
        );
        workingGraph = inferred.graph;
        for (const category of inferred.created) newCategories.push(category);
        const categoryIds = [
          ...new Set([...inferred.ids, ...suggested.map(resolveCategory)]),
        ].slice(0, 4);
        const node = {
          ...structuredClone(op.node),
          title: op.node.title || deriveTitle(op.node.content),
          summary: op.node.summary || deriveSummary(op.node.content),
          tags,
          categories: categoryIds,
        };
        contentParts.push(node.content);
        resolved.push({ op: 'add', id: resolveId(op.tempId), node });
        break;
      }
      case 'update': {
        const id = resolveId(op.id);
        if (graph.nodes[id].revision !== op.expectRevision) {
          throw new ConcurrencyError(
            `${id}가 다른 탭에서 수정됐어요. 최신 내용으로 다시 시도해 주세요.`
          );
        }
        if (op.set.content !== undefined) contentParts.push(op.set.content);
        const set = structuredClone(op.set);
        if (set.categoryIds) set.categoryIds = [...new Set(set.categoryIds.map(resolveCategory))];
        resolved.push({ op: 'update', id, set, expectRevision: op.expectRevision });
        break;
      }
      case 'tag': {
        const id = resolveId(op.id);
        if (graph.nodes[id].revision !== op.expectRevision) {
          throw new ConcurrencyError(
            `${id}가 다른 탭에서 수정됐어요. 최신 내용으로 다시 시도해 주세요.`
          );
        }
        resolved.push({
          op: 'tag',
          id,
          add: [...new Set(op.add.map(resolveTag))],
          remove: [...new Set(op.remove.map(resolveTag))],
          expectRevision: op.expectRevision,
        });
        break;
      }
      case 'link': {
        const from = resolveId(op.from);
        const to = resolveId(op.to);
        if (from === to) throw new PatchRejectedError('자기 자신을 참조할 수 없어요.');
        resolved.push({ op: 'link', from, to, type: op.type });
        break;
      }
    }
  }

  const allText = contentParts.join('\n');
  if (allText) {
    for (const value of input.secretValues) {
      if (value.length >= 6 && allText.includes(value)) {
        throw new PatchRejectedError('AI 응답에 원문 비밀값이 포함됐어요. 패치를 거부했어요.');
      }
    }
    if (containsSecretPattern(allText)) {
      throw new PatchRejectedError('AI 응답에 비밀키 패턴이 포함됐어요. 패치를 거부했어요.');
    }
  }

  const approvedNewTags: string[] = [];
  for (const [raw, official] of approved) {
    if (!normalizeTag(raw, graph) && !approvedNewTags.includes(official))
      approvedNewTags.push(official);
  }
  const newTagDefs: TagDef[] = approvedNewTags.map(() => ({ aliases: [], description: '' }));
  for (let i = 0; i < approvedNewTags.length; i++) {
    resolved.push({ op: 'setTagDef', name: approvedNewTags[i], def: newTagDefs[i] });
  }
  for (const category of newCategories) {
    resolved.push({ op: 'setCategory', id: category.id, category: structuredClone(category) });
  }

  // graphRevision 검사는 커밋 시점(lock 안에서)에도 다시 수행한다.
  const patch: ConfirmedPatch = {
    patchId: `pat_${randomUUID().slice(0, 8)}`,
    eventId: input.eventId,
    source: 'ai',
    idempotencyKey: input.idempotencyKey,
    baseGraphRevision: graph.graphRevision,
    resultingGraphRevision: graph.graphRevision + 1,
    approvedNewTags,
    ops: resolved,
    revertedPatchId: null,
    appliedAt: now,
  };
  return {
    status: 'ready',
    patch,
    warnings: allText ? missingSecretRefs(input.secretRefs, allText) : [],
  };
}

/** 사람이 확인할 수 있는 diff 한눈에 보기. */
export function previewDiff(patch: ConfirmedPatch, graph: MemoGraph): string[] {
  const lines: string[] = [];
  for (const op of patch.ops) {
    switch (op.op) {
      case 'add':
        lines.push(
          `+ ${op.id} [${op.node.kind}] ${op.node.title || deriveTitle(op.node.content)}` +
            ` — ${op.node.summary || deriveSummary(op.node.content)}` +
            ` (tags: ${op.node.tags.join(', ') || '-'}${op.node.sensitive ? ', 민감' : ''})`
        );
        break;
      case 'update': {
        const node = graph.nodes[op.id];
        const changes = Object.entries(op.set)
          .map(
            ([key, value]) =>
              `${key}: ${JSON.stringify(node?.[key as keyof typeof node])} → ${JSON.stringify(value)}`
          )
          .join(', ');
        lines.push(`~ ${op.id} ${changes}`);
        break;
      }
      case 'tag':
        lines.push(`~ ${op.id} tags: +${op.add.join(',') || '-'} -${op.remove.join(',') || '-'}`);
        break;
      case 'link':
        lines.push(`→ ${op.from} -${op.type}-> ${op.to}`);
        break;
      case 'unlink':
        lines.push(`× ${op.from} -${op.type ?? '*'}-> ${op.to} 연결 해제`);
        break;
      case 'remove':
        lines.push(`- ${op.id} 노드 제거 (undo)`);
        break;
      case 'setTagDef':
        lines.push(`${op.def ? '+' : '-'} 태그 사전: ${op.name}`);
        break;
      case 'setCategory':
        lines.push(
          `${op.category ? '+' : '-'} 카테고리: ${op.category?.name ?? graph.categories[op.id]?.name ?? op.id}`
        );
        break;
    }
  }
  return lines;
}

/** All-or-Nothing 커밋. 락 안에서 최신 revision을 다시 확인한다. */
export async function commitPatch(
  patch: ConfirmedPatch,
  dataDir: string,
  event?: RawEvent
): Promise<ConfirmedPatch> {
  return withLock(dataDir, async () => {
    const current = await readGraph(dataDir);
    const patches = await readConfirmedPatches(dataDir);
    if (findPatchByIdempotencyKey(patches, patch.idempotencyKey)) {
      throw new PatchRejectedError('이미 적용된 변경이에요.');
    }
    if (current.graphRevision !== patch.baseGraphRevision) {
      throw new ConcurrencyError(
        '다른 탭에서 메모가 바뀌었어요. 최신 내용을 확인한 뒤 다시 시도해 주세요.'
      );
    }
    const next = projectGraph(current, patch.ops, {
      now: patch.appliedAt,
      eventId: patch.eventId,
      strictRevisions: true,
    });
    await appendConfirmedPatches([patch], dataDir);
    if (event) await appendRawEvents([event], dataDir);
    await writeGraph(next, dataDir);
    return patch;
  });
}

// --- 직접 조작(0토큰) 패치 빌더 -------------------------------------------

function makePatch(
  graph: MemoGraph,
  ops: PatchOpResolved[],
  options: {
    source: PatchSource;
    eventId: string;
    idempotencyKey: string;
    now?: string;
    revertedPatchId?: string | null;
    approvedNewTags?: string[];
  }
): ConfirmedPatch {
  const now = options.now ?? new Date().toISOString();
  return {
    patchId: `pat_${randomUUID().slice(0, 8)}`,
    eventId: options.eventId,
    source: options.source,
    idempotencyKey: options.idempotencyKey,
    baseGraphRevision: graph.graphRevision,
    resultingGraphRevision: graph.graphRevision + 1,
    approvedNewTags: options.approvedNewTags ?? [],
    ops,
    revertedPatchId: options.revertedPatchId ?? null,
    appliedAt: now,
  };
}

function requireNode(graph: MemoGraph, id: string) {
  const node = graph.nodes[id];
  if (!node) throw new PatchRejectedError(`노드를 찾을 수 없어요: ${id}`);
  return node;
}

export function buildStatusPatch(
  graph: MemoGraph,
  id: string,
  status: 'done' | 'open' | 'archived',
  now?: string
): ConfirmedPatch {
  const node = requireNode(graph, id);
  return makePatch(graph, [{ op: 'update', id, set: { status }, expectRevision: node.revision }], {
    source: 'manual',
    eventId: `manual:${id}`,
    idempotencyKey: `manual:status:${id}:${randomUUID()}`,
    now,
  });
}

export function buildEditPatch(
  graph: MemoGraph,
  id: string,
  content: string,
  now?: string
): ConfirmedPatch {
  const node = requireNode(graph, id);
  return makePatch(graph, [{ op: 'update', id, set: { content }, expectRevision: node.revision }], {
    source: 'manual',
    eventId: `manual:${id}`,
    idempotencyKey: `manual:edit:${id}:${randomUUID()}`,
    now,
  });
}

export function buildTagPatch(
  graph: MemoGraph,
  id: string,
  add: string[],
  remove: string[],
  now?: string
): ConfirmedPatch {
  const node = requireNode(graph, id);
  const ops: PatchOpResolved[] = [];
  const approvedNewTags: string[] = [];
  const normalizedAdd: string[] = [];
  for (const raw of add) {
    const official = normalizeTag(raw, graph);
    if (official) normalizedAdd.push(official);
    else {
      const name = cleanTag(raw);
      if (!name) continue;
      normalizedAdd.push(name);
      if (!approvedNewTags.includes(name)) approvedNewTags.push(name);
      ops.push({ op: 'setTagDef', name, def: { aliases: [], description: '' } });
    }
  }
  const normalizedRemove = remove
    .map((raw) => normalizeTag(raw, graph))
    .filter((tag): tag is string => tag !== null);
  ops.unshift({
    op: 'tag',
    id,
    add: [...new Set(normalizedAdd)],
    remove: [...new Set(normalizedRemove)],
    expectRevision: node.revision,
  });
  return makePatch(graph, ops, {
    source: 'manual',
    eventId: `manual:${id}`,
    idempotencyKey: `manual:tag:${id}:${randomUUID()}`,
    now,
    approvedNewTags,
  });
}

export function buildLinkPatch(
  graph: MemoGraph,
  from: string,
  to: string,
  type: RelationType,
  now?: string
): ConfirmedPatch {
  requireNode(graph, from);
  requireNode(graph, to);
  if (from === to) throw new PatchRejectedError('자기 자신을 참조할 수 없어요.');
  return makePatch(graph, [{ op: 'link', from, to, type }], {
    source: 'manual',
    eventId: `manual:${from}`,
    idempotencyKey: `manual:link:${from}:${to}:${randomUUID()}`,
    now,
  });
}

export interface VocabChange {
  type: 'add' | 'alias' | 'remove' | 'merge';
  name: string;
  aliases?: string[];
  description?: string;
  into?: string;
}

export function buildVocabPatch(
  graph: MemoGraph,
  change: VocabChange,
  now?: string
): ConfirmedPatch {
  const name = cleanTag(change.name ?? '');
  const ops: PatchOpResolved[] = [];
  if (change.type === 'remove') {
    if (!graph.tags[name]) throw new PatchRejectedError(`태그를 찾을 수 없어요: ${name}`);
    ops.push({ op: 'setTagDef', name: name, def: null });
    for (const node of Object.values(graph.nodes)) {
      if (node.tags.includes(name)) {
        ops.push({
          op: 'tag',
          id: node.id,
          add: [],
          remove: [name],
          expectRevision: node.revision,
        });
      }
    }
  } else if (change.type === 'merge') {
    const target = change.into;
    if (!target || !graph.tags[target])
      throw new PatchRejectedError(`합칠 태그를 찾을 수 없어요: ${target}`);
    const def = graph.tags[target];
    const aliases = [...new Set([...def.aliases, name, ...(graph.tags[name]?.aliases ?? [])])];
    ops.push({ op: 'setTagDef', name: target, def: { aliases, description: def.description } });
    if (graph.tags[name]) ops.push({ op: 'setTagDef', name: name, def: null });
    for (const node of Object.values(graph.nodes)) {
      if (node.tags.includes(name)) {
        ops.push({
          op: 'tag',
          id: node.id,
          add: [target],
          remove: [name],
          expectRevision: node.revision,
        });
      }
    }
  } else {
    if (!name) throw new PatchRejectedError('태그 이름을 입력해 주세요.');
    const aliases = [...new Set((change.aliases ?? []).map(cleanTag))];
    ops.push({
      op: 'setTagDef',
      name,
      def: { aliases, description: change.description ?? '' },
    });
  }
  return makePatch(graph, ops, {
    source: 'manual',
    eventId: 'manual:vocab',
    idempotencyKey: `manual:vocab:${change.type}:${name}:${randomUUID()}`,
    now,
  });
}

/** 유사 태그 병합 제안 (공식명/별칭의 편집거리 1 또는 포함 관계). */
export function suggestTagMerges(
  graph: MemoGraph
): Array<{ from: string; into: string; reason: string }> {
  const names = Object.keys(graph.tags);
  const suggestions: Array<{ from: string; into: string; reason: string }> = [];
  for (const candidate of names) {
    for (const owner of names) {
      if (owner === candidate) continue;
      if (graph.tags[owner].aliases.some((alias) => cleanTag(alias) === cleanTag(candidate))) {
        suggestions.push({
          from: candidate,
          into: owner,
          reason: `'${candidate}'은 '${owner}'의 별칭으로 이미 등록돼 있어요`,
        });
      }
    }
  }
  return suggestions;
}

// --- 지식베이스 전용 패치 빌더 ---------------------------------------------

/** 기존 지식에 새 내용을 병합한다(새 노드를 만들지 않음, 0토큰). */
export function buildMergePatch(
  graph: MemoGraph,
  targetId: string,
  text: string,
  options: { eventId?: string; source?: PatchSource; idempotencyKey?: string; now?: string } = {}
): ConfirmedPatch {
  const node = requireNode(graph, targetId);
  const now = options.now ?? new Date().toISOString();
  const merged = `${node.content.trim()}\n\n${text.trim()}`;
  const inferred = inferCategories(graph, `${node.title} ${merged}`, { now });
  const tags = [...new Set([...node.tags, ...inferTagNamesForMerge(graph, merged)])].slice(0, 6);
  const ops: PatchOpResolved[] = [
    {
      op: 'update',
      id: targetId,
      set: {
        content: merged,
        summary: deriveSummary(merged),
        categoryIds: [...new Set([...node.categoryIds, ...inferred.ids])].slice(0, 4),
      },
      expectRevision: node.revision,
    },
    { op: 'tag', id: targetId, add: tags, remove: [], expectRevision: node.revision },
  ];
  for (const category of inferred.created) {
    ops.push({ op: 'setCategory', id: category.id, category: structuredClone(category) });
  }
  return makePatch(graph, ops, {
    source: options.source ?? 'manual',
    eventId: options.eventId ?? `manual:${targetId}`,
    idempotencyKey: options.idempotencyKey ?? `manual:merge:${targetId}:${randomUUID()}`,
    now,
  });
}

function inferTagNamesForMerge(graph: MemoGraph, text: string): string[] {
  const lower = text.toLowerCase();
  const found = Object.entries(graph.tags)
    .filter(([official, def]) =>
      [official, ...def.aliases].some((name) => lower.includes(name.toLowerCase()))
    )
    .map(([official]) => official);
  if (found.length === 0) found.push(...extractTopics(text).slice(0, 2));
  return found;
}

/** 지식/할일/계정정보 성격을 명시적으로 바꾼다(사용자 실수로 생긴 done 지식 복구). */
export function buildClassifyPatch(
  graph: MemoGraph,
  id: string,
  kind: 'note' | 'task' | 'credential',
  status?: 'open' | 'done' | 'archived',
  now?: string
): ConfirmedPatch {
  const node = requireNode(graph, id);
  const set: Record<string, unknown> = { kind };
  if (status) set.status = status;
  else if (kind === 'note') set.status = 'open';
  return makePatch(
    graph,
    [{ op: 'update', id, set: set as UpdateSet, expectRevision: node.revision }],
    {
      source: 'manual',
      eventId: `manual:${id}`,
      idempotencyKey: `manual:classify:${id}:${randomUUID()}`,
      now,
    }
  );
}

export interface CategoryChange {
  type: 'add' | 'rename' | 'move' | 'merge' | 'remove' | 'reclassify';
  name?: string;
  parentId?: string | null;
  into?: string;
  id?: string;
  categoryIds?: string[];
}

/** 카테고리 트리 변경을 패치로 기록한다. */
export function buildCategoryPatch(
  graph: MemoGraph,
  change: CategoryChange,
  now = new Date().toISOString()
): ConfirmedPatch {
  const name = change.name ?? '';
  if (!name && change.type !== 'reclassify') {
    throw new PatchRejectedError('카테고리 이름을 입력해 주세요.');
  }
  const ops: PatchOpResolved[] = [];
  if (change.type === 'add') {
    const result = ensureCategory(graph, name, {
      parentId: change.parentId ?? null,
      source: 'manual',
      now,
    });
    ops.push({ op: 'setCategory', id: result.category.id, category: result.category });
  } else if (change.type === 'rename') {
    const found = findCategoryByName(graph, name);
    if (!found) throw new PatchRejectedError(`카테고리를 찾을 수 없어요: ${name}`);
    ops.push({
      op: 'setCategory',
      id: found.id,
      category: {
        ...found,
        name: cleanTag(change.into ?? name),
        source: 'manual',
        updatedAt: now,
      },
    });
  } else if (change.type === 'move') {
    const found = findCategoryByName(graph, name);
    if (!found) throw new PatchRejectedError(`카테고리를 찾을 수 없어요: ${name}`);
    const moved = moveCategory(graph, found.id, change.parentId ?? null);
    ops.push({
      op: 'setCategory',
      id: found.id,
      category: { ...moved.categories[found.id], updatedAt: now },
    });
  } else if (change.type === 'merge') {
    const from = findCategoryByName(graph, name);
    const into = findCategoryByName(graph, change.into ?? '');
    if (!from || !into) throw new PatchRejectedError('병합할 카테고리를 찾을 수 없어요.');
    const merged = mergeCategory(graph, from.id, into.id);
    for (const category of Object.values(merged.categories)) {
      if (JSON.stringify(category) !== JSON.stringify(graph.categories[category.id])) {
        ops.push({ op: 'setCategory', id: category.id, category: structuredClone(category) });
      }
    }
    ops.push({ op: 'setCategory', id: from.id, category: null });
    for (const node of Object.values(merged.nodes)) {
      if (JSON.stringify(node.categoryIds) !== JSON.stringify(graph.nodes[node.id].categoryIds)) {
        ops.push({
          op: 'update',
          id: node.id,
          set: { categoryIds: node.categoryIds },
          expectRevision: node.revision,
        });
      }
    }
  } else if (change.type === 'remove') {
    const found = findCategoryByName(graph, name);
    if (!found) throw new PatchRejectedError(`카테고리를 찾을 수 없어요: ${name}`);
    for (const category of Object.values(graph.categories)) {
      if (category.parentId === found.id) {
        ops.push({
          op: 'setCategory',
          id: category.id,
          category: { ...category, parentId: found.parentId, updatedAt: now },
        });
      }
    }
    for (const node of Object.values(graph.nodes)) {
      if (node.categoryIds.includes(found.id)) {
        ops.push({
          op: 'update',
          id: node.id,
          set: { categoryIds: node.categoryIds.filter((id) => id !== found.id) },
          expectRevision: node.revision,
        });
      }
    }
    ops.push({ op: 'setCategory', id: found.id, category: null });
  } else {
    // reclassify: 노드의 카테고리 경로를 직접 지정
    const id = change.id;
    if (!id) throw new PatchRejectedError('노드 ID가 필요해요.');
    const node = requireNode(graph, id);
    const ids = (change.categoryIds ?? []).map((name) =>
      resolveManualCategory(graph, name, ops, now)
    );
    ops.unshift({
      op: 'update',
      id,
      set: { categoryIds: [...new Set(ids)] },
      expectRevision: node.revision,
    });
  }
  return makePatch(graph, ops, {
    source: 'manual',
    eventId: 'manual:category',
    idempotencyKey: `manual:category:${change.type}:${name}:${randomUUID()}`,
    now,
  });
}

function resolveManualCategory(
  graph: MemoGraph,
  name: string,
  ops: PatchOpResolved[],
  now: string
): string {
  const found = findCategoryByName(graph, name);
  if (found) return found.id;
  const result = ensureCategory(graph, name, { source: 'manual', now });
  ops.push({ op: 'setCategory', id: result.category.id, category: result.category });
  return result.category.id;
}
