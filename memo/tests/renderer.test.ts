import { beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import { type ChatOptions, type GatewayClient, needsAnyLanguage } from '../src/core/gateway.ts';
import { renderBriefing, renderDefault } from '../src/core/renderer.ts';
import { createEmptyGraph, ensureStore, projectGraph } from '../src/core/store.ts';

let dataDir: string;
const NOW = '2026-12-07T10:00:00+09:00';

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memo-render-'));
  await ensureStore(dataDir);
});

function graph() {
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
          content: '급한 할일 @secret_001',
          deadline: '2026-12-07T18:00:00+09:00',
          tags: ['급한일'],
          sensitive: true,
        },
      },
      {
        op: 'add',
        id: 'memo_2',
        node: {
          kind: 'task',
          status: 'done',
          content: '끝낸 일',
          deadline: null,
          tags: ['남은 할일'],
          sensitive: false,
        },
      },
      {
        op: 'add',
        id: 'memo_3',
        node: {
          kind: 'note',
          status: 'archived',
          content: '보관된 메모',
          deadline: null,
          tags: [],
          sensitive: false,
        },
      },
    ],
    { now: NOW, eventId: 'evt_render' }
  );
}

describe('결정적 기본 뷰', () => {
  it('archived를 제외하고 완료 항목을 접어서 보여준다', () => {
    const markdown = renderDefault(graph(), []);
    expect(markdown).toContain('급한 할일');
    expect(markdown).toContain('<details>');
    expect(markdown).not.toContain('보관된 메모');
    expect(markdown.indexOf('급한 할일')).toBeLessThan(markdown.indexOf('끝낸 일'));
  });

  it('태그 교집합 필터와 빈 상태 문구를 지원한다', () => {
    expect(renderDefault(graph(), ['급한일', '계정정보'])).toContain('아직 메모가 없어요');
    expect(renderDefault(graph(), ['급한일'])).toContain('급한 할일');
  });
});

describe('AI 브리핑 캐시', () => {
  it('같은 revision이면 캐시 히트로 LLM을 다시 호출하지 않는다', async () => {
    let calls = 0;
    const gateway: GatewayClient = {
      async chatJson<T>(_options: ChatOptions, _schema: z.ZodType<T>): Promise<T> {
        throw new Error('not used');
      },
      async chatText(): Promise<string> {
        calls += 1;
        return '## 브리핑\n- 급한 일';
      },
    };
    const first = await renderBriefing({
      graph: graph(),
      tags: ['급한일'],
      gateway,
      dataDir,
      now: NOW,
    });
    const second = await renderBriefing({
      graph: graph(),
      tags: ['급한일'],
      gateway,
      dataDir,
      now: NOW,
    });
    expect(calls).toBe(1);
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.markdown).toBe(first.markdown);

    const changed = graph();
    changed.nodes.memo_1.revision += 1;
    await renderBriefing({ graph: changed, tags: ['급한일'], gateway, dataDir, now: NOW });
    expect(calls).toBe(2);
  });

  it('언어 감지가 CJK/가나에 반응한다', () => {
    expect(needsAnyLanguage('계정정보 @secret_001')).toBe(false);
    expect(needsAnyLanguage('中文 계정')).toBe(true);
  });

  it('cleanup', async () => {
    await rm(dataDir, { recursive: true, force: true });
  });
});
