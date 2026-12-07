// (V) 결정적 기본 뷰 + (C) 온디맨드 AI 브리핑과 revision 해시 캐시
// 설계 근거: docs/spec.md 2.3, docs/architecture.md 4절.

import { createHash } from 'node:crypto';
import { type CategoryTreeNode, breadcrumb, categoryTree, nodesInCategory } from './categories.ts';
import { type GatewayClient, RENDER_MAX_TOKENS, needsAnyLanguage } from './gateway.ts';
import { renderPrompts } from './prompts.ts';
import type { MemoGraph, MemoNode } from './schemas.ts';
import { readRenderCache, writeRenderCache } from './store.ts';

export const PROMPT_VERSION = 'render-v1';

export interface RenderOptions {
  includeArchived?: boolean;
  includeDescendants?: boolean;
}

export function filterActiveNodes(
  graph: MemoGraph,
  tags: string[],
  options: RenderOptions = {}
): MemoNode[] {
  const selected = tags.map((tag) => tag.trim()).filter(Boolean);
  const nodes = Object.values(graph.nodes).filter(
    (node) =>
      (options.includeArchived || node.status !== 'archived') &&
      selected.every((tag) => node.tags.includes(tag))
  );
  return nodes.sort((a, b) => {
    const aDue =
      a.status === 'open' ? (a.deadline ?? '9999-12-31T23:59:59Z') : '9999-12-31T23:59:59Z';
    const bDue =
      b.status === 'open' ? (b.deadline ?? '9999-12-31T23:59:59Z') : '9999-12-31T23:59:59Z';
    const due = aDue.localeCompare(bDue);
    return due !== 0 ? due : b.updatedAt.localeCompare(a.updatedAt);
  });
}

function cell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}

/** 0ms / 0토큰. 코드로 결정적으로 그린다. */
export function renderDefault(
  graph: MemoGraph,
  tags: string[],
  options: RenderOptions = {}
): string {
  const nodes = filterActiveNodes(graph, tags, options);
  if (nodes.length === 0) {
    return '아직 메모가 없어요. 첫 메모를 남기면 여기에 나타나요. 🌱';
  }
  const open = nodes.filter((node) => node.status !== 'done');
  const done = nodes.filter((node) => node.status === 'done');
  const lines = [
    '# 메모',
    '',
    `**선택 태그**: ${tags.join(', ') || '전체'} · **${nodes.length}건**`,
    '',
  ];
  lines.push('## 할 일', '', '| 상태 | 마감 | 내용 | 태그 |', '| --- | --- | --- | --- |');
  if (open.length === 0) {
    lines.push('| — | — | 열린 할일이 없어요 | — |');
  } else {
    for (const node of open) {
      const mark = node.status === 'archived' ? '📦' : '☐';
      lines.push(
        `| ${mark} | ${cell(node.deadline ?? '기한 없음')} | ${cell(node.content)}` +
          ` | ${cell(node.tags.join(', '))} |`
      );
    }
  }
  if (done.length > 0) {
    lines.push('', `<details><summary>완료 ${done.length}건 펼치기</summary>`, '');
    for (const node of done) lines.push(`- [x] ${cell(node.content)}`);
    lines.push('', '</details>');
  }
  return lines.join('\n');
}

/** 지식베이스 기본 뷰 — 카테고리 트리 접시로 묶고 제목·요약을 먼저 보여준다(0ms, 0토큰). */
export function renderKnowledge(
  graph: MemoGraph,
  categoryId?: string,
  options: RenderOptions = {}
): string {
  const nodes = (
    categoryId
      ? nodesInCategory(graph, categoryId, options.includeDescendants !== false)
      : Object.values(graph.nodes).filter(
          (node) => options.includeArchived || node.status !== 'archived'
        )
  ).filter((node) => options.includeArchived || node.status !== 'archived');

  if (nodes.length === 0) {
    return '아직 지식이 없어요. 첫 메모를 남기면 카테고리가 함께 자라요. 🌱';
  }

  const groups = new Map<string, MemoNode[]>();
  for (const node of nodes) {
    const leaf = node.categoryIds.at(-1);
    const key = leaf ? breadcrumb(graph, leaf) : '미분류';
    const list = groups.get(key) ?? [];
    list.push(node);
    groups.set(key, list);
  }
  const order = categoryTree(graph).flatMap((root) => flattenNames(root));
  const keys = [...groups.keys()].sort((a, b) => {
    const ai = order.indexOf(a);
    const bi = order.indexOf(b);
    if (ai >= 0 && bi >= 0) return ai - bi;
    if (ai >= 0) return -1;
    if (bi >= 0) return 1;
    return a.localeCompare(b);
  });

  const lines = ['# 내 지식', '', `**${nodes.length}건 · ${groups.size}개 카테고리**`, ''];
  for (const key of keys) {
    lines.push(`## ${key}`, '');
    for (const node of groups.get(key) ?? []) {
      const title = node.title || node.content.split('\n')[0].slice(0, 60);
      lines.push(`- **${cell(title)}** · \`${node.id}\``);
      if (node.summary && node.summary !== node.content) lines.push(`  ${cell(node.summary)}`);
      const meta = [`태그: ${node.tags.join(', ') || '-'}`, `갱신: ${node.updatedAt.slice(0, 10)}`];
      if (node.kind === 'task') meta.unshift(node.status === 'done' ? '완료된 할일' : '할일');
      lines.push(`  ${meta.join(' · ')}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function flattenNames(node: CategoryTreeNode): string[] {
  return [node.name, ...node.children.flatMap(flattenNames)];
}

export function briefingCacheKey(
  tags: string[],
  nodes: MemoNode[],
  promptVersion = PROMPT_VERSION
): string {
  const payload = {
    tags: [...tags].sort(),
    nodes: nodes.map((node) => [node.id, node.revision]),
    promptVersion,
  };
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export interface BriefingResult {
  markdown: string;
  cached: boolean;
  total: number;
  included: number;
  omitted: number;
}

export interface BriefingInput {
  graph: MemoGraph;
  tags: string[];
  gateway: GatewayClient;
  dataDir: string;
  now?: string;
  maxNodes?: number;
  promptVersion?: string;
}

/** 캐시 히트 시 LLM 0회. 노드 revision이 하나라도 바뀌면 자동 무효화. */
export async function renderBriefing(input: BriefingInput): Promise<BriefingResult> {
  const all = filterActiveNodes(input.graph, input.tags);
  const max = input.maxNodes ?? 30;
  const nodes = all.slice(0, max);
  const promptVersion = input.promptVersion ?? PROMPT_VERSION;
  const now = input.now ?? new Date().toISOString();
  const key = briefingCacheKey(input.tags, nodes, promptVersion);

  const cache = await readRenderCache(input.dataDir);
  const hit = cache[key];
  if (hit && hit.promptVersion === promptVersion) {
    return {
      markdown: hit.markdown,
      cached: true,
      total: all.length,
      included: nodes.length,
      omitted: all.length - nodes.length,
    };
  }

  const prompts = renderPrompts(
    { nowIso: now },
    {
      selectedTags: input.tags,
      totalCount: all.length,
      includedCount: nodes.length,
      nodesJson: JSON.stringify(nodes, null, 2),
    }
  );
  const markdown = await input.gateway.chatText({
    system: prompts.system,
    user: prompts.user,
    maxTokens: RENDER_MAX_TOKENS,
    temperature: 0.2,
    outputLanguage: needsAnyLanguage(prompts.user) ? 'any' : 'ko',
    label: 'render',
  });
  cache[key] = { markdown, createdAt: now, promptVersion };
  await writeRenderCache(cache, input.dataDir);
  return {
    markdown,
    cached: false,
    total: all.length,
    included: nodes.length,
    omitted: all.length - nodes.length,
  };
}

export async function clearRenderCache(dataDir: string): Promise<void> {
  await writeRenderCache({}, dataDir);
}
