// tests/constitution.test.ts - 리스크 헌법 10조 (R1~R10) 단위 테스트

import { describe, expect, it } from 'bun:test';
import {
  buildClientOrderId,
  clampExposureBySeason,
  enforceHardStopFloor,
  evaluateConstitution,
  resolveEffectiveSeason,
} from '../src/risk/constitution.ts';
import type { PortfolioSnapshot, SwingPlan } from '../src/types.ts';

function makePlan(overrides: Partial<SwingPlan> = {}): SwingPlan {
  return {
    plan_id: '2026-12-04-us-01',
    market: 'US',
    us_date: '2026-12-04',
    created_at: '2026-12-04T06:30:00+09:00',
    valid_until: '2099-12-31T23:59:59Z',
    mode: 'SHADOW',
    market_season: 'BOOM',
    season_confidence: 0.85,
    target_equity_exposure_pct: 80,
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
        reason: 'VCP 돌파',
        evidence_refs: ['cat:vcp_3'],
        days_to_earnings: 25,
      },
    ],
    holding_stops: {},
    watchlist: [],
    summary_3lines: ['호황기 돌파 진입'],
    status: 'PENDING',
    ...overrides,
  };
}

function makePortfolio(overrides: Partial<PortfolioSnapshot> = {}): PortfolioSnapshot {
  return {
    account_id: 'default',
    mode: 'SHADOW',
    synced_at: '2026-12-04T06:25:00+09:00',
    total_equity_usd: 10000,
    total_equity_krw: 13500000,
    cash_usd: 10000,
    cash_krw: 13500000,
    fx_rate: 1350,
    exposure_pct: 0,
    holdings: [],
    daily_start_equity_usd: 10000,
    ...overrides,
  };
}

describe('리스크 헌법 순수 함수 (R1, R2, R5, R9)', () => {
  it('R1: 계절별 주식 비중 밴드로 자동 클램핑한다', () => {
    expect(clampExposureBySeason('ICE_AGE', 50)).toBe(10);
    expect(clampExposureBySeason('ICE_AGE', -5)).toBe(0);
    expect(clampExposureBySeason('THAW', 5)).toBe(10);
    expect(clampExposureBySeason('THAW', 80)).toBe(40);
    expect(clampExposureBySeason('BOOM', 40)).toBe(60);
    expect(clampExposureBySeason('PULLBACK', 70)).toBe(50);
  });

  it('R2: 계절 전환은 확신도 0.70 이상 또는 2거래일 연속일 때만 허용한다', () => {
    expect(
      resolveEffectiveSeason('BOOM', 0.65, 'THAW', [
        { us_date: '2026-12-03', market_season: 'THAW' },
      ])
    ).toBe('THAW');
    expect(resolveEffectiveSeason('BOOM', 0.7, 'THAW', [])).toBe('BOOM');
    expect(
      resolveEffectiveSeason('BOOM', 0.6, 'THAW', [
        { us_date: '2026-12-03', market_season: 'BOOM' },
      ])
    ).toBe('BOOM');
  });

  it('R5: 손절선 하한을 평단 대비 -8%로 강제한다', () => {
    expect(enforceHardStopFloor(85, 100)).toBe(92);
    expect(enforceHardStopFloor(95, 100)).toBe(95);
  });

  it('R9: clientOrderId는 36자 이하 결정론적 문자열을 생성한다', () => {
    const id = buildClientOrderId('2026-12-04-us-01', 'NVDA', 'BUY');
    expect(id.length).toBeLessThanOrEqual(36);
    expect(id).toBe(buildClientOrderId('2026-12-04-us-01', 'NVDA', 'BUY'));
  });
});

describe('evaluateConstitution R1~R10 통합 검증', () => {
  it('R3 & R4: 일일 +30%p 비중 증가 상한, 종목 20%, 섹터당 1종목 한도를 강제한다', () => {
    const plan = makePlan({
      target_equity_exposure_pct: 90,
      orders: [
        {
          action: 'NEW_BUY',
          symbol: 'NVDA',
          sector: 'Semi',
          target_weight_pct: 25, // R4에 의해 20%로 캡
          entry_trigger_price: 140,
          chase_limit_price: 147,
          stop_loss_price: 130,
          target_price_1: 165,
          reason: '반도체 1순위',
          evidence_refs: ['dog:rs_96'],
        },
        {
          action: 'NEW_BUY',
          symbol: 'AVGO',
          sector: 'Semi', // 동일 섹터 → R4 스킵
          target_weight_pct: 15,
          entry_trigger_price: 180,
          chase_limit_price: 189,
          stop_loss_price: 168,
          target_price_1: 210,
          reason: '반도체 2순위',
          evidence_refs: ['dog:rs_94'],
        },
        {
          action: 'NEW_BUY',
          symbol: 'JPM',
          sector: 'Fin',
          target_weight_pct: 20, // 남은 일일 여력 10%p만 허용
          entry_trigger_price: 230,
          chase_limit_price: 241.5,
          stop_loss_price: 215,
          target_price_1: 260,
          reason: '금융 돌파',
          evidence_refs: ['cat:flat_base'],
        },
      ],
    });

    const decision = evaluateConstitution({
      plan,
      portfolio: makePortfolio(),
      livePrices: { NVDA: 141, AVGO: 181, JPM: 231 },
      now: new Date('2026-12-04T15:00:00Z'),
    });

    expect(decision.accepted).toBe(true);
    expect(decision.approvedOrders.map((o) => o.symbol)).toEqual(['NVDA', 'JPM']);
    expect(decision.approvedOrders[0]?.targetWeightPct).toBe(20);
    expect(decision.approvedOrders[0]?.requestedUsd).toBe(2000);
    expect(decision.approvedOrders[1]?.targetWeightPct).toBe(10);
    expect(decision.approvedOrders[1]?.requestedUsd).toBe(1000);
    expect(
      decision.skippedOrders.some((v) => v.symbol === 'AVGO' && v.code === 'SKIP_SECTOR_CAP')
    ).toBe(true);
  });

  it('R5 & R6 & R7: 물타기·추격매수·어닝 블랙아웃·근거 누락 주문을 차단한다', () => {
    const portfolio = makePortfolio({
      exposure_pct: 20,
      cash_usd: 8000,
      holdings: [
        {
          symbol: 'AAPL',
          sector: 'Tech',
          qty: 10,
          avg_price: 220,
          last_price: 210,
          pnl_pct: -4.55,
          weight_pct: 20,
          entry_date: '2026-12-01',
          holding_days: 3,
          active_stop_price: 202.4,
        },
      ],
    });

    const plan = makePlan({
      orders: [
        {
          action: 'PYRAMID_ADD',
          symbol: 'AAPL',
          sector: 'Tech',
          target_weight_pct: 25,
          entry_trigger_price: 225,
          chase_limit_price: 235,
          stop_loss_price: 205,
          target_price_1: 250,
          reason: '손실 중 추가매수 시도',
          evidence_refs: ['turtle:add'],
        },
        {
          action: 'NEW_BUY',
          symbol: 'MSFT',
          sector: 'Tech2',
          target_weight_pct: 10,
          entry_trigger_price: 400,
          chase_limit_price: 420,
          stop_loss_price: 375,
          target_price_1: 450,
          reason: '추격 매수 초과',
          evidence_refs: ['cat:vcp'],
        },
        {
          action: 'NEW_BUY',
          symbol: 'META',
          sector: 'Comm',
          target_weight_pct: 10,
          entry_trigger_price: 550,
          chase_limit_price: 577.5,
          stop_loss_price: 515,
          target_price_1: 620,
          reason: '실적 임박',
          evidence_refs: ['koala:event'],
          days_to_earnings: 2,
        },
        {
          action: 'NEW_BUY',
          symbol: 'GEV',
          sector: 'Ind',
          target_weight_pct: 10,
          entry_trigger_price: 300,
          chase_limit_price: 315,
          stop_loss_price: 280,
          target_price_1: 340,
          reason: '근거 미제출',
          evidence_refs: [],
        },
      ],
    });

    const decision = evaluateConstitution({
      plan,
      portfolio,
      livePrices: { AAPL: 210, MSFT: 425, META: 555, GEV: 301 },
      now: new Date('2026-12-04T15:00:00Z'),
    });

    expect(decision.approvedOrders).toHaveLength(0);
    expect(decision.skippedOrders.map((v) => v.code)).toEqual([
      'SKIP_AVERAGING_DOWN',
      'SKIP_CHASE',
      'SKIP_EARNINGS',
      'SKIP_NO_EVIDENCE',
    ]);
  });

  it('R8 & R9 & R10: 만료된 계획은 거절되고 킬스위치·중복 주문 키는 매수를 차단한다', () => {
    const expired = evaluateConstitution({
      plan: makePlan({ valid_until: '2020-01-01T00:00:00Z' }),
      portfolio: makePortfolio(),
      livePrices: { NVDA: 141 },
      now: new Date('2026-12-04T15:00:00Z'),
    });
    expect(expired.accepted).toBe(false);
    expect(expired.rejectReason).toBe('PLAN_EXPIRED');

    const killed = evaluateConstitution({
      plan: makePlan(),
      portfolio: makePortfolio(),
      livePrices: { NVDA: 141 },
      now: new Date('2026-12-04T15:00:00Z'),
      killSwitch: true,
    });
    expect(killed.approvedOrders).toHaveLength(0);
    expect(killed.skippedOrders.some((v) => v.rule === 'R10')).toBe(true);

    const dupKey = buildClientOrderId('2026-12-04-us-01', 'NVDA', 'BUY');
    const dup = evaluateConstitution({
      plan: makePlan(),
      portfolio: makePortfolio(),
      livePrices: { NVDA: 141 },
      now: new Date('2026-12-04T15:00:00Z'),
      existingClientOrderIds: new Set([dupKey]),
    });
    expect(dup.approvedOrders).toHaveLength(0);
    expect(dup.skippedOrders[0]?.code).toBe('SKIP_DUPLICATE');
  });
});
