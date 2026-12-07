import { beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import type { ChatOptions, GatewayClient } from '../src/core/gateway.ts';
import { lookupSecret } from '../src/core/masker.ts';
import { readGraph, readRawEvents, readVault, replay, storePaths } from '../src/core/store.ts';
import { answerDraft, commitDraft, startDraft } from '../src/core/workflow.ts';

let dataDir: string;
const NOW = '2026-12-07T10:00:00+09:00';

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memo-workflow-'));
});

function mockGateway(needQuestions = false): GatewayClient {
  return {
    async chatJson<T>(options: ChatOptions, schema: z.ZodType<T>): Promise<T> {
      if (options.label === 'clarify') {
        return schema.parse(
          needQuestions
            ? {
                status: 'need_clarification',
                questions: [
                  {
                    id: 'q_1',
                    topic: '대상',
                    question: '어떤 계정인가요?',
                    options: ['AWS', '기타 (직접 입력)'],
                    allowFreeText: true,
                  },
                ],
              }
            : { status: 'clear' }
        );
      }
      const answer = options.user.includes('→') ? options.user.split('→').at(-1)?.trim() : '';
      return schema.parse({
        status: 'ok',
        patches: [
          {
            op: 'add',
            tempId: '$new_1',
            node: {
              kind: 'task',
              status: 'open',
              content: `김팀장 계정 @secret_001 이관 ${answer}`.trim(),
              deadline: null,
              tags: ['계정정보'],
              sensitive: true,
            },
          },
        ],
        newTagSuggestions: [],
      });
    },
    async chatText(): Promise<string> {
      return '';
    },
  };
}

describe('쓰기 파이프라인', () => {
  it('마스킹 → 패치 → 승인까지 평문이 그래프/원문에 남지 않는다', async () => {
    const deps = { dataDir, gateway: mockGateway(), now: NOW };
    const draft = await startDraft('김팀장 계정 ||root-pw-1234|| 이관', deps, { quick: true });
    expect(draft.status).toBe('ready');
    expect(draft.maskedText).toContain('@secret_001');
    expect(draft.maskedText).not.toContain('root-pw-1234');
    expect(draft.diff[0]).toContain('memo_1');

    const rawBefore = await readRawEvents(dataDir);
    expect(rawBefore.length).toBe(1);
    expect(rawBefore[0].status).toBe('patch_pending');

    await commitDraft(draft.draftId, deps);
    const graph = await readGraph(dataDir);
    expect(graph.nodes.memo_1.content).toContain('@secret_001');
    expect(JSON.stringify(graph)).not.toContain('root-pw-1234');
    expect(JSON.stringify(await readRawEvents(dataDir))).not.toContain('root-pw-1234');

    const vault = await readVault(dataDir);
    expect(lookupSecret(vault, '@secret_001')).toBe('root-pw-1234');
    const rawText = await readFile(storePaths(dataDir).raw, 'utf8');
    expect(rawText).not.toContain('root-pw-1234');

    expect((await replay(dataDir)).graph).toEqual(graph);
    expect((await readRawEvents(dataDir)).at(-1)?.status).toBe('applied');
  });

  it('질문 1라운드 후 답변으로 패치를 만든다', async () => {
    const deps = { dataDir, gateway: mockGateway(true), now: NOW };
    const draft = await startDraft('그거 이관해 줘', deps, {});
    expect(draft.status).toBe('awaiting_answers');
    expect(draft.questions.length).toBe(1);

    const answered = await answerDraft(draft.draftId, [{ id: 'q_1', answer: 'AWS 루트' }], deps);
    expect(answered.status).toBe('ready');
    expect(answered.answers[0].answer).toBe('AWS 루트');
    expect(answered.event.clarifyQA.length).toBe(1);
  });

  it('cleanup', async () => {
    await rm(dataDir, { recursive: true, force: true });
  });
});
