import { describe, expect, it } from 'bun:test';
import {
  findNodes,
  findSimilar,
  retrieve,
  serializeSummaries,
  tokenize,
} from '../src/core/retriever.ts';
import { createEmptyGraph, projectGraph } from '../src/core/store.ts';

const NOW = '2026-12-07T10:00:00+09:00';

function graphWithNodes() {
  const base = createEmptyGraph();
  return projectGraph(
    base,
    [
      {
        op: 'add',
        id: 'memo_1',
        node: {
          kind: 'task',
          status: 'open',
          content: 'AWS 루트 계정 권한 이관 절차 정리',
          deadline: '2026-12-08T15:00:00+09:00',
          tags: ['계정정보', '급한일'],
          sensitive: true,
        },
      },
      {
        op: 'add',
        id: 'memo_2',
        node: {
          kind: 'note',
          status: 'open',
          content: '주말에 읽을 책 목록 기록',
          deadline: null,
          tags: ['남은 할일'],
          sensitive: false,
        },
      },
      {
        op: 'add',
        id: 'memo_3',
        node: {
          kind: 'task',
          status: 'archived',
          content: '지난 분기 AWS 권한 정리 완료',
          deadline: null,
          tags: ['계정정보'],
          sensitive: false,
        },
      },
    ],
    { now: NOW, eventId: 'evt_test' }
  );
}

describe('로컬 리트리버', () => {
  it('형태소·바이그램 토큰을 만든다', () => {
    const tokens = tokenize('계정정보가 필요해요');
    expect(tokens).toContain('계정정보');
    expect(tokens).toContain('계정');
    expect(tokens).toContain('정보');
  });

  it('태그 별칭과 내용 겹침으로 관련 노드를 우선하고 archived는 제외한다', () => {
    const results = retrieve(graphWithNodes(), '계정 권한 이관');
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].id).toBe('memo_1');
    expect(results.some((item) => item.id === 'memo_3')).toBe(false);
  });

  it('최대 Top-K만 반환하고 1줄 요약을 만든다', () => {
    const results = retrieve(graphWithNodes(), 'AWS 권한 정리', 1);
    expect(results.length).toBe(1);
    const line = serializeSummaries(results)[0];
    expect(line).toContain('rev:');
    expect(line).toContain('tags:');
    expect(line).toContain('due:');
  });

  it('전문 검색은 대소문자를 가리지 않는다', () => {
    const results = findNodes(graphWithNodes(), 'aws');
    expect(results.length).toBe(2);
    expect(results.map((node) => node.id)).toContain('memo_1');
  });

  it('유사 메모 검색이 점수 순으로 반환한다', () => {
    const results = findSimilar(graphWithNodes(), 'AWS 권한 이관 절차', 5);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].id).toBe('memo_1');
    expect(results[0].score).toBeGreaterThanOrEqual(results.at(-1)?.score ?? 0);
  });
});
