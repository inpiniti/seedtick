// 로컬 결정적 리트리버 (0토큰) — 전체 노드를 LLM에 보내지 않고 Top-K 요약만 추린다
// 설계 근거: docs/architecture.md 3절, docs/spec.md FR-07.

import type { MemoGraph, MemoNode } from './schemas.ts';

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

export function tokenize(text: string): string[] {
  const raw = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);
  const tokens = new Set<string>();
  for (const token of raw) {
    tokens.add(token);
    for (const particle of PARTICLES) {
      if (token.length > particle.length + 1 && token.endsWith(particle)) {
        tokens.add(token.slice(0, -particle.length));
        break;
      }
    }
    if (token.length >= 2 && /[\p{L}]/u.test(token)) {
      for (let i = 0; i < token.length - 1; i++) tokens.add(token.slice(i, i + 2));
    }
  }
  return [...tokens];
}

export interface RetrievedNode {
  id: string;
  revision: number;
  status: MemoNode['status'];
  kind: MemoNode['kind'];
  tags: string[];
  deadline: string | null;
  content: string;
  score: number;
}

function tagAliases(graph: MemoGraph): Map<string, string> {
  const map = new Map<string, string>();
  for (const [official, def] of Object.entries(graph.tags)) {
    map.set(official.toLowerCase(), official);
    for (const alias of def.aliases) map.set(alias.toLowerCase(), official);
  }
  return map;
}

export function retrieve(graph: MemoGraph, text: string, limit = 12): RetrievedNode[] {
  const nodes = Object.values(graph.nodes).filter((node) => node.status !== 'archived');
  if (nodes.length === 0) return [];

  const input = new Set(tokenize(text));
  const aliases = tagAliases(graph);
  const recent = [...nodes].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 3);
  const dueSoon = nodes
    .filter((node) => node.status === 'open' && node.deadline)
    .sort((a, b) => (a.deadline ?? '').localeCompare(b.deadline ?? ''))
    .slice(0, 3);
  const recentIds = new Set(recent.map((node) => node.id));
  const dueIds = new Set(dueSoon.map((node) => node.id));

  return nodes
    .map((node) => {
      const nodeTokens = new Set([...tokenize(node.content), ...tokenize(node.tags.join(' '))]);
      let score = 0;
      for (const token of input) if (nodeTokens.has(token)) score += token.length === 2 ? 1 : 3;
      for (const token of input) {
        const official = aliases.get(token);
        if (official && node.tags.includes(official)) score += 6;
      }
      if (recentIds.has(node.id)) score += 2;
      if (dueIds.has(node.id)) score += 2;
      if (node.status === 'open') score += 1;
      return {
        id: node.id,
        revision: node.revision,
        status: node.status,
        kind: node.kind,
        tags: [...node.tags],
        deadline: node.deadline,
        content: node.content.replace(/\s+/g, ' ').slice(0, 160),
        score,
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || b.revision - a.revision || a.id.localeCompare(b.id))
    .slice(0, limit);
}

/** 한 줄 압축 직렬화 — 노드당 약 25토큰. */
export function serializeSummaries(items: RetrievedNode[]): string[] {
  return items.map(
    (item) =>
      `${item.id} | rev:${item.revision} | ${item.status} | ${item.kind} | ` +
      `tags:${item.tags.join(',') || '-'} | due:${item.deadline ?? 'none'} | ${item.content}`
  );
}

export function recentSummaries(graph: MemoGraph, limit = 3): string[] {
  return [...Object.values(graph.nodes)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit)
    .map((node) => `${node.id} | ${node.content.replace(/\s+/g, ' ').slice(0, 80)}`);
}

export function findNodes(graph: MemoGraph, query: string, limit = 30): MemoNode[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return Object.values(graph.nodes)
    .filter(
      (node) =>
        node.content.toLowerCase().includes(needle) ||
        node.tags.some((tag) => tag.toLowerCase().includes(needle)) ||
        node.id.toLowerCase().includes(needle)
    )
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, limit);
}

/** M3 선택 과제 — 외부 임베딩 없이 TF-IDF 벡터 유사도로 유사 메모를 찾는다. */
export function findSimilar(
  graph: MemoGraph,
  text: string,
  limit = 5
): Array<{ id: string; score: number; content: string }> {
  const nodes = Object.values(graph.nodes).filter((node) => node.status !== 'archived');
  if (nodes.length === 0) return [];
  const queryTokens = tokenize(text);
  if (queryTokens.length === 0) return [];
  const docs = nodes.map((node) => tokenize(`${node.content} ${node.tags.join(' ')}`));
  const df = new Map<string, number>();
  for (const tokens of docs) {
    for (const token of new Set(tokens)) df.set(token, (df.get(token) ?? 0) + 1);
  }
  const idf = (token: string): number => Math.log(1 + nodes.length / (1 + (df.get(token) ?? 0)));
  const vectorize = (tokens: string[]): Map<string, number> => {
    const counts = new Map<string, number>();
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    return new Map([...counts].map(([token, count]) => [token, count * idf(token)]));
  };
  const queryVector = vectorize(queryTokens);
  const queryNorm = Math.sqrt(
    [...queryVector.values()].reduce((sum, value) => sum + value * value, 0)
  );

  return nodes
    .map((node, index) => {
      const vector = vectorize(docs[index]);
      let dot = 0;
      for (const [token, weight] of queryVector) dot += weight * (vector.get(token) ?? 0);
      const norm = Math.sqrt([...vector.values()].reduce((sum, value) => sum + value * value, 0));
      return {
        id: node.id,
        score: queryNorm && norm ? dot / (queryNorm * norm) : 0,
        content: node.content.replace(/\s+/g, ' ').slice(0, 120),
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
