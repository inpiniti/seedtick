// (V) 결정적 기본 뷰 + (C) 온디맨드 AI 브리핑과 revision 해시 캐시
// 설계 근거: docs/spec.md 2.3, docs/architecture.md 4절.

import { createHash } from 'node:crypto';
import { type GatewayClient, RENDER_MAX_TOKENS, needsAnyLanguage } from './gateway.ts';
import { renderPrompts } from './prompts.ts';
import type { MemoGraph, MemoNode } from './schemas.ts';
import { readRenderCache, writeRenderCache } from './store.ts';

export const PROMPT_VERSION = 'render-v1';

export interface RenderOptions {
  includeArchived?: boolean;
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
