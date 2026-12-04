// tests/orchestrator.test.ts - toss-broker 단독 일일 사이클·멱등성·정규장 가드 테스트

import { describe, expect, it } from 'bun:test';
import { loadBrokerEnv } from '../src/config/env.ts';
import { DailyOrchestrator } from '../src/engine/dailyOrchestrator.ts';
import type { SwingExecutor } from '../src/engine/executor.ts';
import type { TossClient } from '../src/toss/tossClient.ts';
import type { UsSessionDetails } from '../src/types.ts';

const SESSION: UsSessionDetails = {
  date: '2026-12-04',
  dayMarket: null,
  preMarket: null,
  regularMarket: {
    start: '2026-12-04T14:30:00Z',
    end: '2026-12-04T21:00:00Z',
    startHmKst: '23:30',
    endHmKst: '06:00',
  },
  afterMarket: null,
  overnightSessionKst: ['23:30', '06:00'],
};

function makeConfig(overrides: Record<string, string> = {}) {
  return loadBrokerEnv({
    ANALYZER_URL: 'http://analyzer.test',
    ANALYZER_BATCH_TOKEN: 'batch-secret',
    GATEWAY_URL: 'http://gateway.test',
    AUTO_ORCHESTRATE: 'true',
    SWING_MODE: 'SHADOW',
    ...overrides,
  });
}

function makeHarness(overrides: Record<string, string> = {}) {
  const calls: { url: string; headers: Record<string, string>; body: string }[] = [];
  const executions: string[] = [];
  const config = makeConfig(overrides);
  const tossClient = {
    getUsCalendar: async () => SESSION,
  } as unknown as TossClient;
  const executor = {
    syncPortfolioSnapshot: async () => ({ holdings: [], total_equity_usd: 10000 }),
    executePlan: async () => ({ executions: executions.map((s) => ({ symbol: s })) }),
    notifyDiscord: async () => undefined,
  } as unknown as SwingExecutor;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body ?? ''),
    });
    return new Response('{"ok":true}', { status: 200 });
  }) as unknown as typeof fetch;

  const orchestrator = new DailyOrchestrator({
    config,
    tossClient,
    executor,
    fetchImpl,
    stateFilePath: null,
  });
  return { orchestrator, calls, executions };
}

describe('DailyOrchestrator 단독 일일 사이클', () => {
  it('run-cycle은 analyzer 배치·잔고 동기화·위원회 심의를 순서대로 호출하고 서비스 토큰을 붙인다', async () => {
    const { orchestrator, calls } = makeHarness();
    const result = await orchestrator.runCycle(new Date('2026-12-04T21:16:00Z'));

    expect(result.steps.map((s) => s.step)).toEqual(['snapshot', 'sync', 'deliberate']);
    expect(result.steps.every((s) => s.ok)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.url).toContain('/api/tools/swing/batch/snapshot');
    expect(calls[0]?.headers.Authorization).toBe('Bearer batch-secret');
    expect(calls[1]?.url).toContain('/v1/swing/deliberate');
    expect(JSON.parse(calls[1]?.body ?? '{}')).toMatchObject({ market: 'US', mode: 'SHADOW' });
    expect(orchestrator.getCompletedKeys()).toEqual([
      '2026-12-04:snapshot',
      '2026-12-04:sync',
      '2026-12-04:deliberate',
    ]);
  });

  it('같은 us_date에는 멱등적으로 중복 호출하지 않는다', async () => {
    const { orchestrator, calls } = makeHarness();
    const now = new Date('2026-12-04T21:16:00Z');
    await orchestrator.runCycle(now);
    await orchestrator.runCycle(now);
    expect(calls).toHaveLength(2);
  });

  it('장 마감 15/20/25분에 단계별로 자동 트리거된다', async () => {
    const { orchestrator, calls } = makeHarness();
    await orchestrator.tick(new Date('2026-12-04T21:16:00Z'));
    expect(calls.some((c) => c.url.includes('batch/snapshot'))).toBe(true);

    await orchestrator.tick(new Date('2026-12-04T21:21:00Z'));
    await orchestrator.tick(new Date('2026-12-04T21:26:00Z'));
    expect(calls.some((c) => c.url.includes('/v1/swing/deliberate'))).toBe(true);
    expect(orchestrator.getCompletedKeys()).toHaveLength(3);
  });

  it('소수점 거래창에서만 SwingPlan을 소비하고 장외에는 호출하지 않는다', async () => {
    const { orchestrator, executions } = makeHarness();
    executions.push('NVDA');
    const result = await orchestrator.tick(new Date('2026-12-04T19:00:00Z'));
    expect(result.steps.some((s) => s.step === 'execute' && s.ok)).toBe(true);
    expect(orchestrator.getCompletedKeys()).toHaveLength(0);
  });

  it('토요일 오전 09시 KST에 비버 주간 복기를 1회만 실행한다', async () => {
    const { orchestrator, calls } = makeHarness();
    const saturday = new Date('2026-12-05T00:00:00Z');
    await orchestrator.tick(saturday);
    await orchestrator.tick(saturday);
    const weekly = calls.filter((c) => c.url.includes('/v1/swing/weekly-review'));
    expect(weekly).toHaveLength(1);
  });

  it('AUTO_ORCHESTRATE=false이면 자동 사이클을 켜지 않는다', async () => {
    const { orchestrator, calls } = makeHarness({ AUTO_ORCHESTRATE: 'false' });
    const result = await orchestrator.tick(new Date('2026-12-04T21:16:00Z'));
    expect(result.steps[0]?.step).toBe('disabled');
    expect(calls).toHaveLength(0);
  });
});
