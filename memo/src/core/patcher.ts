// (B) 패치 생성·검증·미리보기·트랜잭션 적용 + 직접 조작 패치 빌더
// 설계 근거: docs/data-model.md 6~7절, docs/architecture.md 5절.

import { randomUUID } from 'node:crypto';
import { ConcurrencyError, PatchRejectedError } from './errors.ts';
import { containsSecretPattern, missingSecretRefs } from './masker.ts';
import {
  type ConfirmedPatch,
  type MemoGraph,
  type PatchOpResolved,
  type PatchResponse,
  type PatchSource,
  type RawEvent,
  type RelationType,
  type TagDef,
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
  const approved = new Map<string, string>();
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
        const tags = [...new Set(op.node.tags.map(resolveTag))];
        const node = { ...structuredClone(op.node), tags };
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
        resolved.push({
          op: 'update',
          id,
          set: structuredClone(op.set),
          expectRevision: op.expectRevision,
        });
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
          `+ ${op.id} [${op.node.kind}/${op.node.status}] ${op.node.content}` +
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
  const ops: PatchOpResolved[] = [];
  if (change.type === 'remove') {
    if (!graph.tags[change.name])
      throw new PatchRejectedError(`태그를 찾을 수 없어요: ${change.name}`);
    ops.push({ op: 'setTagDef', name: change.name, def: null });
    for (const node of Object.values(graph.nodes)) {
      if (node.tags.includes(change.name)) {
        ops.push({
          op: 'tag',
          id: node.id,
          add: [],
          remove: [change.name],
          expectRevision: node.revision,
        });
      }
    }
  } else if (change.type === 'merge') {
    const target = change.into;
    if (!target || !graph.tags[target])
      throw new PatchRejectedError(`합칠 태그를 찾을 수 없어요: ${target}`);
    const def = graph.tags[target];
    const aliases = [
      ...new Set([...def.aliases, change.name, ...(graph.tags[change.name]?.aliases ?? [])]),
    ];
    ops.push({ op: 'setTagDef', name: target, def: { aliases, description: def.description } });
    if (graph.tags[change.name]) ops.push({ op: 'setTagDef', name: change.name, def: null });
    for (const node of Object.values(graph.nodes)) {
      if (node.tags.includes(change.name)) {
        ops.push({
          op: 'tag',
          id: node.id,
          add: [target],
          remove: [change.name],
          expectRevision: node.revision,
        });
      }
    }
  } else {
    const name = cleanTag(change.name);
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
    idempotencyKey: `manual:vocab:${change.type}:${change.name}:${randomUUID()}`,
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
