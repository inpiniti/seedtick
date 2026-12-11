// tests/swing-committee.test.ts - 19동물 AI 스윙 위원회 서비스 및 라우트 테스트

import { describe, expect, it } from 'bun:test';
import { app } from '../src/app.ts';
import { SwingCommitteeService } from '../src/domain/stock-stage/SwingCommitteeService.ts';
import {
  DEEPSEEK_MODEL,
  HY4_MODEL,
  RelayLlmError,
  extractJsonArray,
} from '../src/domain/stock-stage/llmFailover.ts';
import { assembleSwingPlan, deriveSeasonSummary } from '../src/domain/stock-stage/swingBuilders.ts';
import {
  SWING_SPECIALISTS,
  SWING_SPECIALIST_BY_ID,
} from '../src/domain/stock-stage/swingSpecialists.ts';
import { SwingStorage } from '../src/domain/stock-stage/swingStorage.ts';
import type {
  SwingEvent,
  SwingPlanEvent,
  SwingStepEvent,
} from '../src/domain/stock-stage/swingTypes.ts';
import type { LlmClient } from '../src/domain/stock-stage/types.ts';
import { authHeader } from './test-auth.ts';

function makeMockAnalyzerFetch(
  options: { seasonMode?: 'BOOM' | 'ICE_AGE'; blackout?: boolean } = {}
): typeof fetch {
  const seasonMode = options.seasonMode ?? 'BOOM';
  const isIceAge = seasonMode === 'ICE_AGE';

  const impl = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    let payload: unknown = { available: true };

    if (url.includes('/api/tools/swing/market/stage')) {
      payload = {
        market: 'US',
        available: true,
        indices: [
          {
            symbol: 'SPY',
            name: 'S&P 500',
            close: isIceAge ? 460 : 590,
            stage_hint: isIceAge ? 4 : 2,
            ma_alignment: isIceAge ? '역배열' : '정배열',
            slope_200d: isIceAge ? -0.4 : 0.6,
            drawdown_52w_pct: isIceAge ? -16.5 : -1.8,
          },
        ],
      };
    } else if (url.includes('/api/tools/swing/market/distribution')) {
      payload = {
        market: 'US',
        available: true,
        distribution_days_25d: isIceAge ? 7 : 2,
        ftd_detected: !isIceAge,
        status_hint: isIceAge ? '조정' : '확인된 상승',
      };
    } else if (url.includes('/api/tools/swing/market/breadth')) {
      payload = {
        market: 'US',
        available: true,
        above_ma50_pct: isIceAge ? 22 : 68,
        above_ma200_pct: isIceAge ? 31 : 72,
        new_high_52w_count: isIceAge ? 4 : 45,
        new_low_52w_count: isIceAge ? 62 : 6,
        index_vs_breadth_divergence: 'none',
      };
    } else if (url.includes('/api/tools/swing/market/macro')) {
      payload = {
        us10y: 4.15,
        yield_spread_10y2y: 0.2,
        dxy_trend: 'flat',
        usdkrw: 1380,
        available: true,
      };
    } else if (url.includes('/api/tools/swing/market/calendar')) {
      payload = { days: 10, high_impact_within_3d: false, events: [], available: true };
    } else if (url.includes('/api/tools/swing/market/sentiment')) {
      payload = {
        market: 'US',
        vix: isIceAge ? 32.4 : 15.2,
        vix_ratio_vs_ma20: isIceAge ? 1.35 : 0.92,
        fear_greed_zone: isIceAge ? 'extreme_fear' : 'greed',
        rsi_spy_14: isIceAge ? 34 : 58,
        available: true,
      };
    } else if (url.includes('/api/tools/swing/sectors')) {
      payload = {
        market: 'US',
        available: true,
        sectors: [
          { etf: 'XLK', name: 'Technology', ret_1w: 2.1, ret_1m: 6.5, rs_vs_spy_1m: 3.2, rank: 1 },
          { etf: 'XLF', name: 'Financials', ret_1w: 1.4, ret_1m: 4.1, rs_vs_spy_1m: 1.1, rank: 2 },
          { etf: 'XLI', name: 'Industrials', ret_1w: 0.9, ret_1m: 3.4, rs_vs_spy_1m: 0.8, rank: 3 },
        ],
      };
    } else if (url.includes('/api/tools/swing/scan')) {
      payload = {
        market: 'US',
        season: seasonMode,
        watchlist_only: isIceAge,
        available: true,
        candidates: [
          {
            symbol: 'NVDA',
            name: 'NVIDIA',
            sector: 'Technology',
            close: 142.5,
            rs_rank_120d: 94,
            trend_template_score: 8,
            dist_52w_high_pct: -2.4,
            setup_hint: 'VCP 피벗 인접',
          },
          {
            symbol: 'MSFT',
            name: 'Microsoft',
            sector: 'Technology',
            close: 452.0,
            rs_rank_120d: 82,
            trend_template_score: 7,
            dist_52w_high_pct: -4.1,
            setup_hint: '플랫 베이스',
          },
        ],
      };
    } else if (url.includes('/api/tools/stock/resolve')) {
      payload = { symbol: 'NVDA', market: 'US', name: 'NVIDIA', available: true };
    } else if (url.includes('/patterns')) {
      payload = {
        symbol: 'NVDA',
        pattern_type: 'VCP',
        base_quality: 'A',
        contractions_count: 3,
        pivot_price: 143.0,
        available: true,
      };
    } else if (url.includes('/ma-candles')) {
      payload = {
        symbol: 'NVDA',
        close: 142.5,
        ma_alignment: '정배열',
        mtf_aligned: true,
        overextended: false,
        available: true,
      };
    } else if (url.includes('/levels')) {
      payload = {
        symbol: 'NVDA',
        last_close: 142.5,
        atr_14: 4.2,
        natr_14: 2.95,
        supports: [135.0, 129.0],
        resistances: [160.0],
        available: true,
      };
    } else if (url.includes('/volume')) {
      payload = {
        symbol: 'NVDA',
        pocket_pivot_5d: true,
        up_down_vol_ratio: 1.45,
        supply_verdict: '매집',
        available: true,
      };
    } else if (url.includes('/fundamentals')) {
      payload = {
        symbol: 'NVDA',
        eps_accelerating: true,
        roe_pct: 48,
        risk_flags: [],
        available: true,
      };
    } else if (url.includes('/guru')) {
      payload = { symbol: 'NVDA', buy_votes: 8, hold_votes: 2, sell_votes: 0, available: true };
    } else if (url.includes('/events')) {
      payload = {
        symbol: 'NVDA',
        days_to_earnings: options.blackout ? 2 : 28,
        earnings_blackout: options.blackout === true,
        minefield_flags: [],
        available: true,
      };
    } else if (url.includes('/calc/risk-reward')) {
      payload = {
        symbol: 'NVDA',
        suggested_stop_price: 134.5,
        stop_loss_pct: 5.61,
        hard_cap_stop_price: 131.1,
        effective_stop_price: 134.5,
        target_1: 162.0,
        target_2: 175.0,
        rr_ratio: 2.44,
        passed: true,
      };
    } else if (url.includes('/portfolio/state')) {
      payload = {
        account_id: 'default',
        mode: 'SHADOW',
        synced_at: new Date().toISOString(),
        is_stale: false,
        total_equity_usd: 10000,
        total_equity_krw: 13800000,
        cash_usd: 10000,
        cash_krw: 13800000,
        fx_rate: 1380,
        current_exposure_pct: 0,
        holdings: [],
        available: true,
      };
    } else if (url.includes('/calc/sizing')) {
      payload = {
        clamped_exposure_pct: isIceAge ? 0 : 75,
        allocations: isIceAge
          ? []
          : [
              {
                symbol: 'NVDA',
                sector: 'Technology',
                action: 'NEW_BUY',
                weight_pct: 15,
                order_usd: 1500,
                risk_at_stop_pct: 0.75,
              },
            ],
        sector_weights: { Technology: isIceAge ? 0 : 15 },
        violations: [],
      };
    } else if (url.includes('/history/decisions')) {
      payload = { days: 10, decisions: [], season_flip_count_10d: 0, available: true };
    } else if (url.includes('/history/performance')) {
      payload = {
        days: 30,
        return_pct: 4.8,
        mdd_pct: -2.1,
        win_rate_pct: 62.5,
        avg_r: 2.1,
        loss_streak: 0,
        available: true,
      };
    } else if (url.includes('/journal/trades')) {
      payload = { days: 14, closed_trades: [], open_trades: [], available: true };
    } else if (url.includes('/journal/agent-accuracy')) {
      payload = { days: 30, agents: [], season_accuracy: 0.8, available: true };
    }

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  return impl as unknown as typeof fetch;
}

async function readSse(
  stream: ReadableStream<Uint8Array>
): Promise<{ events: SwingEvent[]; sawDone: boolean }> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const events: SwingEvent[] = [];
  let sawDone = false;

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx = buffer.indexOf('\n\n');
    while (idx >= 0) {
      const chunk = buffer.slice(0, idx).trim();
      buffer = buffer.slice(idx + 2);
      if (chunk.startsWith('data:')) {
        const raw = chunk.slice(5).trim();
        if (raw === '[DONE]') sawDone = true;
        else events.push(JSON.parse(raw) as SwingEvent);
      }
      idx = buffer.indexOf('\n\n');
    }
  }
  return { events, sawDone };
}

describe('19동물 AI 스윙 위원회 명세 및 헌법 조립', () => {
  it('19명의 스윙 전문가와 5개 데스크 구성을 정확히 정의한다', () => {
    expect(SWING_SPECIALISTS).toHaveLength(19);
    expect(SWING_SPECIALISTS.map((s) => s.order)).toEqual(
      Array.from({ length: 19 }, (_, i) => i + 1)
    );
    expect(SWING_SPECIALIST_BY_ID.turtle?.desk).toBe('risk');
    expect(SWING_SPECIALIST_BY_ID.eagle?.desk).toBe('decision');
    expect(SWING_SPECIALIST_BY_ID.beaver?.desk).toBe('decision');
  });

  it('4계절 판정 규칙에 따라 ICE_AGE와 BOOM을 정확히 분류한다', () => {
    const boom = deriveSeasonSummary({
      stage: { indices: [{ stage_hint: 2 }] },
      distribution: { distribution_days_25d: 2, ftd_detected: true },
      breadth: { above_ma50_pct: 66, above_ma200_pct: 70, index_vs_breadth_divergence: 'none' },
      macro: {},
      calendar: { high_impact_within_3d: false },
      sentiment: { vix: 15, vix_ratio_vs_ma20: 0.9, rsi_spy_14: 58 },
    });
    expect(boom.market_season).toBe('BOOM');

    const iceAge = deriveSeasonSummary({
      stage: { indices: [{ stage_hint: 4 }] },
      distribution: { distribution_days_25d: 7, ftd_detected: false },
      breadth: { above_ma50_pct: 20, above_ma200_pct: 28, index_vs_breadth_divergence: 'bearish' },
      macro: {},
      calendar: { high_impact_within_3d: true },
      sentiment: { vix: 33, vix_ratio_vs_ma20: 1.4, rsi_spy_14: 32 },
    });
    expect(iceAge.market_season).toBe('ICE_AGE');
  });

  it('assembleSwingPlan은 계절 비중 클램핑과 -8% 하드 스톱·어닝 블랙아웃을 강제한다', () => {
    const iceSeason = deriveSeasonSummary({
      stage: { indices: [{ stage_hint: 4 }] },
      distribution: { distribution_days_25d: 7 },
      breadth: {},
      macro: {},
      calendar: {},
      sentiment: { vix: 31 },
    });
    const clampedPlan = assembleSwingPlan({
      planId: 'test-ice',
      usDate: '2026-12-04',
      market: 'US',
      mode: 'SHADOW',
      seasonSummary: iceSeason,
      targetSymbol: 'NVDA',
      targetSector: 'Technology',
      penguinResult: { market_season: 'ICE_AGE', target_equity_exposure_pct: 95 },
      candidates: [],
      levelsTool: { last_close: 100 },
      patternsTool: {},
      eventsTool: { earnings_blackout: false },
      hedgehogTool: { passed: true, effective_stop_price: 94, target_1: 120 },
      sizingTool: { allocations: [{ action: 'NEW_BUY', weight_pct: 15 }] },
      holdings: [],
      holdingHealthTool: {},
    });
    expect(clampedPlan.target_equity_exposure_pct).toBeLessThanOrEqual(15);
    expect(clampedPlan.orders).toHaveLength(0);

    const boomSeason = deriveSeasonSummary({
      stage: { indices: [{ stage_hint: 2 }] },
      distribution: { distribution_days_25d: 1 },
      breadth: { above_ma50_pct: 70, above_ma200_pct: 75 },
      macro: {},
      calendar: {},
      sentiment: { vix: 14 },
    });
    const boomPlan = assembleSwingPlan({
      planId: 'test-boom',
      usDate: '2026-12-04',
      market: 'US',
      mode: 'SHADOW',
      seasonSummary: boomSeason,
      targetSymbol: 'NVDA',
      targetSector: 'Technology',
      penguinResult: { market_season: 'BOOM', target_equity_exposure_pct: 80 },
      candidates: [],
      levelsTool: { last_close: 100 },
      patternsTool: {},
      eventsTool: { earnings_blackout: false, days_to_earnings: 20 },
      hedgehogTool: { passed: true, effective_stop_price: 85, target_1: 120, rr_ratio: 2.5 },
      sizingTool: { allocations: [{ action: 'NEW_BUY', weight_pct: 15 }] },
      holdings: [],
      holdingHealthTool: {},
    });
    expect(boomPlan.orders).toHaveLength(1);
    expect(boomPlan.orders[0]?.stop_loss_price).toBeGreaterThanOrEqual(92);
    expect(boomPlan.orders[0]?.chase_limit_price).toBe(105);
    expect(boomPlan.orders[0]?.evidence_refs.length).toBeGreaterThan(0);
  });
});

describe('SwingCommitteeService 오케스트레이션 및 페일오버', () => {
  it('Desk A~E 18단계를 SSE로 스트리밍하고 유효한 SwingPlan을 저장한다', async () => {
    const llm: LlmClient = async (call) => {
      call.onModel?.(HY4_MODEL);
      return JSON.stringify({
        verdict: '우호',
        confidence: 0.81,
        line: '데이터 근거가 양호해서 스윙 진입 후보로 추천해요.',
        handoffNote: '팩트에 기반해 다음 데스크로 넘겨요.',
        evidence: ['SPY Stage 2', 'NVDA RS 94'],
        result: { market_season: 'BOOM', target_equity_exposure_pct: 75 },
      });
    };
    const storage = new SwingStorage();
    const service = new SwingCommitteeService({
      analyzerBaseUrl: 'http://mock-analyzer',
      llm,
      fetchImpl: makeMockAnalyzerFetch({ seasonMode: 'BOOM' }),
      storage,
    });

    const { events, sawDone } = await readSse(
      service.streamDeliberation({ query: 'NVDA', market: 'US', mode: 'SHADOW', policy: 'auto' })
    );

    expect(sawDone).toBe(true);
    expect(events[0]?.type).toBe('meta');
    const stepEvents = events.filter((e): e is SwingStepEvent => e.type === 'step');
    expect(stepEvents).toHaveLength(18);
    expect(stepEvents[0]?.species).toBe('owl');
    expect(stepEvents[17]?.species).toBe('penguin');

    const planEvent = events.find((e): e is SwingPlanEvent => e.type === 'plan');
    expect(planEvent).toBeDefined();
    expect(planEvent?.plan.market_season).toBe('BOOM');
    expect(planEvent?.plan.orders).toHaveLength(1);
    expect(planEvent?.plan.orders[0]?.symbol).toBe('NVDA');

    const latest = await service.getLatestPlan();
    expect(latest.plan?.plan_id).toBe(planEvent?.plan.plan_id);
    expect(latest.logs).toHaveLength(18);
  });

  it('includeWeeklyReview가 true이면 19번 비버까지 19단계를 방출한다', async () => {
    const llm: LlmClient = async () =>
      JSON.stringify({ verdict: '중립', confidence: 0.7, line: '점검 완료예요.', result: {} });
    const service = new SwingCommitteeService({
      analyzerBaseUrl: 'http://mock-analyzer',
      llm,
      fetchImpl: makeMockAnalyzerFetch({ seasonMode: 'ICE_AGE' }),
    });

    const { events } = await readSse(
      service.streamDeliberation({ query: 'AUTO', market: 'US', includeWeeklyReview: true })
    );
    const steps = events.filter((e): e is SwingStepEvent => e.type === 'step');
    expect(steps).toHaveLength(19);
    expect(steps[18]?.species).toBe('beaver');
  });

  it('LLM 장애 시에도 local-fallback으로 18단계 심의를 중단 없이 완주한다', async () => {
    const failingLlm: LlmClient = async (call) => {
      if (call.model === DEEPSEEK_MODEL) {
        throw new RelayLlmError('429 exhausted', 'daily_exhausted');
      }
      throw new RelayLlmError('network down', 'upstream_error');
    };
    const service = new SwingCommitteeService({
      analyzerBaseUrl: 'http://mock-analyzer',
      llm: failingLlm,
      fetchImpl: makeMockAnalyzerFetch({ seasonMode: 'BOOM', blackout: true }),
    });

    const { events, sawDone } = await readSse(
      service.streamDeliberation({ query: 'NVDA', policy: 'deep' })
    );
    expect(sawDone).toBe(true);
    const steps = events.filter((e): e is SwingStepEvent => e.type === 'step');
    expect(steps).toHaveLength(18);
    expect(steps[0]?.model).toBe('local-fallback');

    const planEvent = events.find((e): e is SwingPlanEvent => e.type === 'plan');
    // 어닝 블랙아웃이므로 신규 매수 주문이 생성되지 않아야 함
    expect(planEvent?.plan.orders).toHaveLength(0);
  });

  it('대시보드와 비버 주간 복기 API가 구조화된 응답을 반환한다', async () => {
    const llm: LlmClient = async () =>
      JSON.stringify({
        verdict: '우호',
        confidence: 0.75,
        line: '주간 복기 완료했어요.',
        result: {},
      });
    const service = new SwingCommitteeService({
      analyzerBaseUrl: 'http://mock-analyzer',
      llm,
      fetchImpl: makeMockAnalyzerFetch({ seasonMode: 'BOOM' }),
    });

    const dashboard = await service.getDashboardOverview('US');
    expect(dashboard.analyzer_available).toBe(true);
    expect(dashboard.season.market_season).toBe('BOOM');
    expect(dashboard.candidates.length).toBeGreaterThan(0);

    const review = await service.runWeeklyReview('auto', 14);
    expect(review.step.species).toBe('beaver');
    expect(review.days).toBe(14);
  });

  it('extractJsonArray는 코드블록·앞뒤 설명이 붙은 배열도 파싱한다', () => {
    const parsed = extractJsonArray(
      '설명입니다\n```json\n[{"verdict":"우호"},{"verdict":"중립"}]\n```\n끝'
    );
    expect(parsed).toHaveLength(2);
    expect(parsed?.[0]?.verdict).toBe('우호');
    expect(extractJsonArray('배열이 없는 응답')).toBeNull();
  });

  it('Desk A·C 배치 호출로도 18단계 순서와 역할별 의견이 유지된다', async () => {
    let batchCalls = 0;
    const llm: LlmClient = async (call) => {
      call.onModel?.(call.model);
      const system = call.messages[0]?.content ?? '';
      if (!system.includes('JSON 배열')) {
        return JSON.stringify({ verdict: '우호', confidence: 0.8, line: '개별 의견', result: {} });
      }
      batchCalls += 1;
      const user = call.messages[1]?.content ?? '';
      const count = user.match(/\[\d+\] /g)?.length ?? 0;
      return JSON.stringify(
        Array.from({ length: count }, (_, i) => ({
          verdict: '중립',
          confidence: 0.6,
          line: `일괄 의견 ${i + 1}`,
          handoffNote: `인계 ${i + 1}`,
          evidence: [],
          result: {},
        }))
      );
    };
    const service = new SwingCommitteeService({
      analyzerBaseUrl: 'http://mock-analyzer',
      llm,
      fetchImpl: makeMockAnalyzerFetch({ seasonMode: 'BOOM' }),
    });

    const { events } = await readSse(
      service.streamDeliberation({ query: 'NVDA', market: 'US', policy: 'auto' })
    );
    const steps = events.filter((e): e is SwingStepEvent => e.type === 'step');

    expect(batchCalls).toBe(2);
    expect(steps).toHaveLength(18);
    expect(steps.slice(0, 5).map((s) => s.line)).toEqual([
      '일괄 의견 1',
      '일괄 의견 2',
      '일괄 의견 3',
      '일괄 의견 4',
      '일괄 의견 5',
    ]);
    expect(steps.slice(7, 13).map((s) => s.line)).toEqual([
      '일괄 의견 1',
      '일괄 의견 2',
      '일괄 의견 3',
      '일괄 의견 4',
      '일괄 의견 5',
      '일괄 의견 6',
    ]);
    expect(steps[17]?.species).toBe('penguin');
  });

  it('세션 중 실패한 모델은 이후 심의 호출에서 다시 시도하지 않는다', async () => {
    const attempted: string[] = [];
    const llm: LlmClient = async (call) => {
      attempted.push(call.model);
      if (call.model === DEEPSEEK_MODEL) {
        throw new RelayLlmError('429 exhausted', 'daily_exhausted');
      }
      call.onModel?.(HY4_MODEL);
      return JSON.stringify({ verdict: '우호', confidence: 0.8, line: '정상 응답', result: {} });
    };
    const service = new SwingCommitteeService({
      analyzerBaseUrl: 'http://mock-analyzer',
      llm,
      fetchImpl: makeMockAnalyzerFetch({ seasonMode: 'BOOM' }),
    });

    const { events } = await readSse(
      service.streamDeliberation({ query: 'NVDA', market: 'US', policy: 'deep' })
    );
    const steps = events.filter((e): e is SwingStepEvent => e.type === 'step');

    expect(steps).toHaveLength(18);
    expect(attempted.filter((model) => model === DEEPSEEK_MODEL)).toHaveLength(1);
  });
});

describe('HTTP /v1/swing 라우트 계약', () => {
  it('GET /v1/swing/specialists 와 /v1/swing/plans/latest 가 정상 응답한다', async () => {
    const specRes = await app.handle(
      new Request('http://localhost/v1/swing/specialists', { headers: authHeader() })
    );
    expect(specRes.status).toBe(200);
    const specBody = (await specRes.json()) as {
      specialists: Array<{ id: string }>;
      desks: Array<{ id: string }>;
      seasons: Array<{ season: string }>;
    };
    expect(specBody.specialists).toHaveLength(19);
    expect(specBody.desks).toHaveLength(5);
    expect(specBody.seasons).toHaveLength(4);

    const latestRes = await app.handle(
      new Request('http://localhost/v1/swing/plans/latest', { headers: authHeader() })
    );
    expect(latestRes.status).toBe(200);
  });
});
