// tests/executor.test.ts - 섀도 체결·손절 감시·Bearer 인증·달력 단위 테스트

import { describe, expect, it } from 'bun:test';
import { createBrokerApp } from '../src/app.ts';
import { loadBrokerEnv } from '../src/config/env.ts';
import { SwingExecutor } from '../src/engine/executor.ts';
import { ShadowLedger } from '../src/engine/shadowLedger.ts';
import { StopMonitor } from '../src/engine/stopMonitor.ts';
import { SupabaseSync } from '../src/storage/supabaseSync.ts';
import { TossAuthManager } from '../src/toss/authManager.ts';
import { isInFractionalOrderWindow, parseSessionDetails } from '../src/toss/marketCalendar.ts';
import { TossClient } from '../src/toss/tossClient.ts';
import type { SwingPlan } from '../src/types.ts';

function makeMockTossFetch(prices: Record<string, number>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/api/v1/prices')) {
      const result = Object.entries(prices).map(([symbol, lastPrice]) => ({ symbol, lastPrice }));
      return new Response(JSON.stringify({ result }), { status: 200 });
    }
    if (url.includes('/api/v1/exchange-rate')) {
      return new Response(JSON.stringify({ result: { rate: 1380 } }), { status: 200 });
    }
    if (url.includes('/api/v1/market-calendar/US')) {
      return new Response(
        JSON.stringify({
          result: {
            today: {
              date: '2026-12-04',
              regularMarket: {
                startTime: '2026-12-04T14:30:00Z',
                endTime: '2026-12-04T21:00:00Z',
              },
            },
          },
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ result: {} }), { status: 200 });
  }) as unknown as typeof fetch;
}

function makePlan(): SwingPlan {
  return {
    plan_id: '2026-12-04-us-shadow',
    market: 'US',
    us_date: '2026-12-04',
    created_at: '2026-12-04T06:30:00+09:00',
    valid_until: '2099-12-31T23:59:59Z',
    mode: 'SHADOW',
    market_season: 'BOOM',
    season_confidence: 0.88,
    target_equity_exposure_pct: 70,
    orders: [
      {
        action: 'NEW_BUY',
        symbol: 'NVDA',
        sector: 'Semi',
        target_weight_pct: 15,
        entry_trigger_price: 140,
        chase_limit_price: 147,
        stop_loss_price: 130,
        target_price_1: 165,
        reason: 'VCP 돌파 진입',
        evidence_refs: ['cat:vcp'],
      },
    ],
    holding_stops: {
      NVDA: { stop_price: 130, reason: '-7% 손절선' },
    },
    watchlist: ['AVGO'],
    summary_3lines: ['호황기 진입', 'NVDA 15% 진입', '-7% 손절선 유지'],
    status: 'PENDING',
  };
}

describe('시장 달력 & 소수점 거래창', () => {
  it('정규장 개장 +1분~마감 62분 전만 소수점 주문 창으로 판정한다', () => {
    const details = parseSessionDetails({
      result: {
        today: {
          date: '2026-12-04',
          regularMarket: {
            startTime: '2026-12-04T14:30:00Z',
            endTime: '2026-12-04T21:00:00Z',
          },
        },
      },
    });
    expect(details).not.toBeNull();
    expect(isInFractionalOrderWindow(details, new Date('2026-12-04T19:00:00Z'))).toBe(true);
    expect(isInFractionalOrderWindow(details, new Date('2026-12-04T20:15:00Z'))).toBe(false);
  });
});

describe('SwingExecutor & StopMonitor (SHADOW 모드)', () => {
  it('드라이런 후 실실행하면 섀도 원장에 매수 체결되고 재실행 시 멱등성으로 중복 방지된다', async () => {
    const prices = { NVDA: 142 };
    const authManager = new TossAuthManager({
      clientId: '',
      clientSecret: '',
      initialToken: 'test-token',
      cacheFilePath: null,
    });
    const tossClient = new TossClient({
      authManager,
      fetchImpl: makeMockTossFetch(prices),
    });
    const supabaseSync = new SupabaseSync({ supabaseUrl: '', serviceRoleKey: '' });
    const shadowLedger = new ShadowLedger({ initialEquityUsd: 10000, stateFilePath: null });
    const executor = new SwingExecutor({
      mode: 'SHADOW',
      accountId: 'default',
      liveCapitalCapPct: 0.3,
      killSwitch: false,
      tossClient,
      supabaseSync,
      shadowLedger,
      sellToBuyDelayMs: 0,
    });

    const dry = await executor.executePlan(makePlan(), {
      dryRun: true,
      now: new Date('2026-12-04T15:00:00Z'),
    });
    expect(dry.executions).toHaveLength(0);
    expect(dry.decision.approvedOrders).toHaveLength(1);

    const live = await executor.executePlan(makePlan(), {
      dryRun: false,
      now: new Date('2026-12-04T15:00:00Z'),
    });
    expect(live.executions).toHaveLength(1);
    expect(live.executions[0]?.symbol).toBe('NVDA');
    expect(live.executions[0]?.requested_usd).toBe(1500);

    // 같은 계획 재실행 시 client_order_id 중복 방지
    const dup = await executor.executePlan(makePlan(), {
      dryRun: false,
      now: new Date('2026-12-04T15:05:00Z'),
    });
    expect(dup.executions).toHaveLength(0);
    expect(dup.decision.skippedOrders[0]?.code).toBe('SKIP_DUPLICATE');

    // 장중 가격 급락(130 이하) 시 StopMonitor가 자동 손절 청산
    prices.NVDA = 128;
    const monitor = new StopMonitor({
      mode: 'SHADOW',
      tossClient,
      supabaseSync,
      shadowLedger,
      executor,
    });
    const triggers = await monitor.checkOnce(new Date('2026-12-04T16:00:00Z'));
    expect(triggers).toHaveLength(1);
    expect(triggers[0]?.execution?.action).toBe('STOP_LOSS');
    expect(shadowLedger.buildSnapshot(prices).holdings).toHaveLength(0);
  });
});

describe('toss-broker HTTP API 인증 & 엔드포인트', () => {
  it('/v1/broker/*는 유효한 Bearer 토큰이 없으면 401을 반환한다', async () => {
    const config = loadBrokerEnv({
      BROKER_API_TOKEN: 'secret-123',
      SWING_MODE: 'SHADOW',
    });
    const authManager = new TossAuthManager({
      clientId: '',
      clientSecret: '',
      initialToken: 'tok',
      cacheFilePath: null,
    });
    const tossClient = new TossClient({
      authManager,
      fetchImpl: makeMockTossFetch({ NVDA: 142 }),
    });
    const supabaseSync = new SupabaseSync({ supabaseUrl: '', serviceRoleKey: '' });
    const shadowLedger = new ShadowLedger({ initialEquityUsd: 10000, stateFilePath: null });
    const executor = new SwingExecutor({
      mode: 'SHADOW',
      accountId: 'default',
      liveCapitalCapPct: 0.3,
      killSwitch: false,
      tossClient,
      supabaseSync,
      shadowLedger,
    });

    const app = createBrokerApp({ config, authManager, tossClient, executor });

    const healthRes = await app.handle(new Request('http://localhost/health'));
    expect(healthRes.status).toBe(200);

    const unauth = await app.handle(new Request('http://localhost/v1/broker/status'));
    expect(unauth.status).toBe(401);

    const authed = await app.handle(
      new Request('http://localhost/v1/broker/kill-switch', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer secret-123',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: true }),
      })
    );
    expect(authed.status).toBe(200);
    expect((await authed.json()) as { killSwitch: boolean }).toMatchObject({ killSwitch: true });
  });

  it('TossClient.getHoldings는 토스 실계좌 응답 필드(averagePurchasePrice/lastPrice/marketValue)를 파싱한다', async () => {
    const authManager = new TossAuthManager({
      clientId: '',
      clientSecret: '',
      initialToken: 'tok',
      cacheFilePath: null,
    });
    const client = new TossClient({
      authManager,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            result: {
              items: [
                {
                  symbol: 'nvda',
                  quantity: '0.5',
                  averagePurchasePrice: { amount: '130.00' },
                  lastPrice: '142.50',
                  marketValue: { amount: '71.25' },
                },
              ],
            },
          }),
          { status: 200 }
        )) as unknown as typeof fetch,
    });

    const holdings = await client.getHoldings();
    expect(holdings).toEqual([
      {
        symbol: 'NVDA',
        quantity: 0.5,
        avgPrice: 130,
        currentPrice: 142.5,
        evalAmountUsd: 71.25,
        sector: undefined,
      },
    ]);
  });
});
