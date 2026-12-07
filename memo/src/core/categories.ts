// 지식 카테고리 엔진 — 내용에서 트리를 자유롭게 생성·병합·탐색한다(0토큰, 결정적).
// 설계 근거: docs/knowledge-design.md. LLM은 제안만 하고 실제 트리는 서비스가 만든다.

import { findSimilar } from './retriever.ts';
import type { Category, MemoGraph, MemoNode } from './schemas.ts';

const STOPWORDS = new Set([
  '그거',
  '이거',
  '저거',
  '그것',
  '이것',
  '저것',
  '오늘',
  '내일',
  '이번',
  '다음',
  '지금',
  '그래서',
  '그리고',
  '하지만',
  '위해',
  '대해',
  '통해',
  '한다',
  '했다',
  '있는',
  '없는',
  '정리',
  '기록',
  '메모',
  '내용',
  '관련',
  '필요',
  '관리',
  '사용',
  '가지',
  '하나',
  '이건',
  '그건',
  '우리',
  '자기',
  '그냥',
  '좋은',
  '간단',
  '간략',
  '설명',
  '요약',
  '최종',
  '완료',
  '구현',
  '커밋',
  '테스트',
  '파일',
  '폴더',
  '경로',
  '환경',
  '변수',
  '명령',
  '작업',
  '작성',
  '추가',
  '수정',
  '확인',
  '진행',
  '요청',
  '정보',
  '데이터',
  '시스템',
  '서비스',
  '프로젝트',
  '이런',
  '저런',
  '어떤',
  '무슨',
  '때문',
  '정도',
  '이후',
  '이전',
  '시간',
  '장소',
  '사람',
]);

const PARTICLES = [
  '에서',
  '으로',
  '에게',
  '까지',
  '부터',
  '은',
  '는',
  '이',
  '가',
  '을',
  '를',
  '의',
  '에',
  '로',
  '과',
  '와',
  '도',
  '만',
];

function stem(word: string): string {
  for (const particle of PARTICLES) {
    if (word.length > particle.length + 1 && word.endsWith(particle))
      return word.slice(0, -particle.length);
  }
  return word;
}

export function cleanCategoryName(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, '');
}

/** 내용에서 통용명사 후보를 빈도순으로 뽑는다. @secret_N·URL·숫자는 제외. */
export function extractTopics(text: string, limit = 8): string[] {
  const cleaned = text
    .replace(/@secret_\d+/g, ' ')
    .replace(/https?:\/\/[^\s)]+/g, ' ')
    .replace(/[`*_>[\]()]/g, ' ');
  const words = cleaned
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => stem(word))
    .filter(
      (word) => word.length >= 2 && word.length <= 20 && !STOPWORDS.has(word) && !/^\d+$/.test(word)
    );
  const counts = new Map<string, number>();
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word]) => word);
}

export function findCategoryByName(graph: MemoGraph, raw: string): Category | undefined {
  const needle = cleanCategoryName(raw).toLowerCase();
  if (!needle) return undefined;
  return Object.values(graph.categories).find(
    (category) =>
      cleanCategoryName(category.name).toLowerCase() === needle ||
      category.aliases.some((alias) => cleanCategoryName(alias).toLowerCase() === needle)
  );
}

export function ensureCategory(
  graph: MemoGraph,
  name: string,
  options: { parentId?: string | null; source?: Category['source']; now?: string } = {}
): { graph: MemoGraph; category: Category; created: boolean } {
  const existing = findCategoryByName(graph, name);
  if (existing) return { graph, category: existing, created: false };
  const now = options.now ?? new Date().toISOString();
  const category: Category = {
    id: `cat_${graph.nextCategorySeq}`,
    name: cleanCategoryName(name),
    parentId: options.parentId ?? null,
    aliases: [],
    description: '',
    source: options.source ?? 'auto',
    createdAt: now,
    updatedAt: now,
  };
  const next = structuredClone(graph);
  next.categories[category.id] = category;
  next.nextCategorySeq += 1;
  return { graph: next, category, created: true };
}

export interface InferenceResult {
  graph: MemoGraph;
  ids: string[];
  created: Category[];
}

/** 내용+기존 트리로 상위→하위 경로를 만든다. 깊이 3, 최대 3개. */
export function inferCategories(
  graph: MemoGraph,
  text: string,
  options: { maxDepth?: number; now?: string } = {}
): InferenceResult {
  let next = graph;
  const created: Category[] = [];
  const ids: string[] = [];
  const topics = extractTopics(text);
  const maxDepth = options.maxDepth ?? 3;

  for (const topic of topics) {
    if (ids.length >= maxDepth) break;
    const matched = findCategoryByName(next, topic);
    if (matched) {
      if (!ids.includes(matched.id)) ids.push(matched.id);
      continue;
    }
    const parentId = ids.at(-1) ?? null;
    const result = ensureCategory(next, topic, { parentId, now: options.now });
    next = result.graph;
    if (result.created) created.push(result.category);
    ids.push(result.category.id);
  }

  if (ids.length === 0) {
    const fallback = ensureCategory(next, '미분류', { now: options.now });
    next = fallback.graph;
    if (fallback.created) created.push(fallback.category);
    ids.push(fallback.category.id);
  }
  return { graph: next, ids, created };
}

/** 스키마 v1 그래프를 지식베이스 v2로 안전하게 올린다. 기존 노드/태그는 유지. */
export function migrateGraph(graph: MemoGraph): MemoGraph {
  if (graph.schemaVersion >= 2 && graph.categories && graph.nextCategorySeq) return graph;
  let next: MemoGraph = {
    ...structuredClone(graph),
    schemaVersion: 2,
    categories: graph.categories ?? {},
    nextCategorySeq: graph.nextCategorySeq ?? 1,
  };
  const unclassified = '미분류';
  if (!next.tags[unclassified])
    next.tags[unclassified] = { aliases: ['미정리'], description: '분류 대기' };
  for (const id of Object.keys(next.nodes)) {
    const snapshot = next.nodes[id];
    const inferred = inferCategories(
      next,
      `${snapshot.title ?? ''} ${snapshot.content} ${snapshot.tags.join(' ')}`
    );
    next = inferred.graph;
    const node = next.nodes[id];
    node.categoryIds = node.categoryIds?.length ? node.categoryIds : inferred.ids;
    node.title = node.title || deriveTitle(node.content);
    node.summary = node.summary || deriveSummary(node.content);
    if (!node.tags.length) node.tags = [unclassified];
  }
  return next;
}

export function deriveTitle(content: string): string {
  const first = content
    .split(/\n/)[0]
    .replace(/^#+\s*/, '')
    .trim();
  const cut = first.split(/[.。!?]\s| - |: /)[0] || first;
  return cut.slice(0, 80) || '제목 없는 지식';
}

export function deriveSummary(content: string): string {
  return content.replace(/\s+/g, ' ').trim().slice(0, 180);
}

export function categoryPath(graph: MemoGraph, id: string): Category[] {
  const path: Category[] = [];
  const seen = new Set<string>();
  let current: Category | undefined = graph.categories[id];
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    path.unshift(current);
    current = current.parentId ? graph.categories[current.parentId] : undefined;
  }
  return path;
}

export function breadcrumb(graph: MemoGraph, id: string | undefined): string {
  if (!id) return '미분류';
  return (
    categoryPath(graph, id)
      .map((category) => category.name)
      .join(' > ') || '미분류'
  );
}

export function descendants(graph: MemoGraph, id: string): string[] {
  const result: string[] = [];
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    for (const category of Object.values(graph.categories)) {
      if (category.parentId === current && !result.includes(category.id)) {
        result.push(category.id);
        queue.push(category.id);
      }
    }
  }
  return result;
}

export interface CategoryTreeNode {
  id: string;
  name: string;
  count: number;
  total: number;
  children: CategoryTreeNode[];
}

export function categoryTree(graph: MemoGraph): CategoryTreeNode[] {
  const nodes = Object.values(graph.nodes);
  const build = (id: string): CategoryTreeNode => {
    const category = graph.categories[id];
    const childIds = descendants(graph, id);
    const ids = new Set([id, ...childIds]);
    return {
      id,
      name: category.name,
      count: nodes.filter((node) => node.categoryIds.includes(id)).length,
      total: nodes.filter((node) => node.categoryIds.some((categoryId) => ids.has(categoryId)))
        .length,
      children: Object.values(graph.categories)
        .filter((child) => child.parentId === id)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((child) => build(child.id)),
    };
  };
  return Object.values(graph.categories)
    .filter((category) => !category.parentId || !graph.categories[category.parentId])
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((category) => build(category.id));
}

export function nodesInCategory(
  graph: MemoGraph,
  id: string,
  includeDescendants = true
): MemoNode[] {
  const ids = new Set(includeDescendants ? [id, ...descendants(graph, id)] : [id]);
  return Object.values(graph.nodes)
    .filter((node) => node.categoryIds.some((categoryId) => ids.has(categoryId)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function mergeCategory(graph: MemoGraph, fromId: string, intoId: string): MemoGraph {
  if (fromId === intoId) throw new Error('같은 카테고리끼리는 병합할 수 없어요.');
  if (!graph.categories[fromId] || !graph.categories[intoId])
    throw new Error('카테고리를 찾을 수 없어요.');
  const next = structuredClone(graph);
  const now = new Date().toISOString();
  for (const category of Object.values(next.categories)) {
    if (category.parentId === fromId) category.parentId = intoId;
  }
  for (const node of Object.values(next.nodes)) {
    node.categoryIds = [...new Set(node.categoryIds.map((id) => (id === fromId ? intoId : id)))];
  }
  next.categories[intoId].updatedAt = now;
  delete next.categories[fromId];
  return next;
}

export function moveCategory(graph: MemoGraph, id: string, parentId: string | null): MemoGraph {
  if (id === parentId) throw new Error('자기 자신 아래로 옮길 수 없어요.');
  if (parentId && descendants(graph, id).includes(parentId)) {
    throw new Error('하위 카테고리 아래로 옮길 수 없어요.');
  }
  const next = structuredClone(graph);
  next.categories[id].parentId = parentId;
  next.categories[id].updatedAt = new Date().toISOString();
  return next;
}

/** 기존 지식과 내용이 겹치면 병합 후보로 제안한다. */
export function suggestMergeTargets(
  graph: MemoGraph,
  text: string,
  limit = 3
): Array<{ id: string; title: string; score: number; content: string }> {
  return findSimilar(graph, text, limit).map((item) => ({
    id: item.id,
    title: graph.nodes[item.id]?.title || deriveTitle(graph.nodes[item.id]?.content ?? ''),
    score: item.score,
    content: item.content,
  }));
}
