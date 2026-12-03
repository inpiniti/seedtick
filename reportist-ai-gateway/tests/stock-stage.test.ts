// tests/stock-stage.test.ts - 12동물 주식 릴레이 서비스 테스트

import { afterEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { proxyService } from '../src/domain/proxy/ProxyService.ts';
import { RelayLlmError, StockRelayService } from '../src/domain/stock-stage/StockRelayService.ts';
import {
  KOREAN_ANIMAL,
  SPECIALISTS,
  SPECIALIST_BY_ID,
} from '../src/domain/stock-stage/specialists.ts';
import type { LlmClient, RelayEvent, RelayStepEvent } from '../src/domain/stock-stage/types.ts';
import type { ChatRequest } from '../src/domain/types.ts';

const EXPECTED_IDS = [
  'rabbit',
  'dog',
  'owl',
  'raccoon',
  'cat',
  'fox',
  'squirrel',
  'koala',
  'bear',
  'hedgehog',
  'elephant',
  'penguin',
];

function parseObject(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function makeFetchImpl(): typeof fetch {
  const impl = async (input: string | URL | Request): Promise<Response> => {
    const url = String(input);
    let payload: unknown = { available: false };
    if (url.includes('/resolve')) {
      payload = {
        query: '삼성전자',
        symbol: '005930',
        market: 'KR',
        name: '삼성전자',
        current_price: 70000,
        change_rate: 1.2,
        available: true,
        note: '',
      };
    } else if (url.includes('/catalysts')) {
      payload = { symbol: '005930', news: [], keywords: ['반도체'], available: true };
    } else if (url.includes('/intraday')) {
      payload = {
        symbol: '005930',
        interval: '1m',
        gap_pct: 0.4,
        orb: { high: 1, low: 2, range_pct: 1.1, broken_high: true, broken_low: false },
        rvol: 1.4,
        turnover: 1000,
        upper_wick_ratio: 0.2,
        flow: '유입',
        candles: [],
        available: true,
        note: '',
      };
    } else if (url.includes('/regime')) {
      payload = { market: 'KR', indices: [], tone: '보합', summary: '관망', available: true };
    } else if (url.includes('/technicals')) {
      payload = {
        symbol: '005930',
        base_candle: '양봉',
        ma_alignment: '정배열',
        vwap: 69000,
        supports: [68000],
        resistances: [71000],
        rr: 2.1,
        last_close: 70000,
        available: true,
      };
    } else if (url.includes('/risk')) {
      payload = {
        symbol: '005930',
        market_cap: 1,
        operating_income: 2,
        debt: 3,
        cash: 4,
        warnings: [],
      };
    }
    return new Response(JSON.stringify(payload), { status: 200 });
  };
  return impl as unknown as typeof fetch;
}

const HOT_MOVERS_TOP_PICK = {
  symbol: '005930.KS',
  name: '삼성전자',
  market: 'KR',
  change_rate: 3.2,
  reason: '거래대금 급증과 반도체 모멘텀',
};

function makeAutoFetchImpl(): typeof fetch {
  const base = makeFetchImpl();
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (url.includes('/hot-movers')) {
      return new Response(
        JSON.stringify({
          market: 'KR',
          candidates: [
            {
              ...HOT_MOVERS_TOP_PICK,
              turnover: 1200000,
              has_news: true,
              score: 98,
            },
          ],
          topPick: HOT_MOVERS_TOP_PICK,
          available: true,
          summary: '삼성전자가 오늘의 주도주입니다.',
        }),
        { status: 200 }
      );
    }
    return base(input, init);
  };
  return impl as unknown as typeof fetch;
}

function stepEvents(events: RelayEvent[]): RelayStepEvent[] {
  return events.filter((event): event is RelayStepEvent => event.type === 'step');
}

async function collect(req: Parameters<StockRelayService['relay']>[0], service: StockRelayService) {
  const events: RelayEvent[] = [];
  for await (const event of service.relay(req)) {
    events.push(event);
  }
  return events;
}

afterEach(() => {
  mock.restore();
});

async function readStream(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

describe('SPECIALISTS 정의', () => {
  it('12명이 정해진 순서와 id로 구성된다', () => {
    expect(SPECIALISTS.length).toBe(12);
    expect(SPECIALISTS.map((specialist) => specialist.order)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(SPECIALISTS.map((specialist) => specialist.id)).toEqual(EXPECTED_IDS);
    expect(
      SPECIALISTS.every(
        (specialist, index) =>
          specialist.species === specialist.id && specialist.order === index + 1
      )
    ).toBe(true);
    expect(SPECIALISTS[11]?.tools).toEqual([]);
    expect(SPECIALIST_BY_ID.rabbit?.role).toBe('재료·뉴스·테마 헌터');
    expect(Object.keys(KOREAN_ANIMAL).length).toBe(12);
  });

  it('모든 프롬프트가 JSON 규칙과 매매 금지 규칙을 포함한다', () => {
    for (const specialist of SPECIALISTS) {
      expect(specialist.systemPrompt).toContain('Strict JSON');
      expect(specialist.systemPrompt).toContain('140자');
      expect(specialist.systemPrompt).toContain('금지');
    }
    expect(SPECIALISTS[11]?.systemPrompt).toContain('summary');
  });
});

describe('StockRelayService.prefetch', () => {
  it('resolve 결과와 도구 데이터를 수집한다', async () => {
    const service = new StockRelayService({
      fetchImpl: makeFetchImpl(),
      llm: () => Promise.resolve('{}'),
    });
    const result = await service.prefetch('삼성전자', 'KR');

    expect(result.resolved.symbol).toBe('005930');
    expect(result.resolved.market).toBe('KR');
    expect(result.tools.resolve_symbol).toEqual(expect.objectContaining({ symbol: '005930' }));
    expect(result.tools.get_catalysts).toEqual(expect.objectContaining({ symbol: '005930' }));
    expect(result.tools.get_market_regime).toEqual(expect.objectContaining({ market: 'KR' }));
    expect(result.tools.get_technical_levels).toEqual(expect.objectContaining({ rr: 2.1 }));
    expect(result.tools.get_fundamental_risks).toEqual(
      expect.objectContaining({ symbol: '005930' })
    );
  });
});

describe('StockRelayService.relay', () => {
  it('meta + 12 step + done 이벤트를 순서대로 생성한다', async () => {
    const contexts: number[] = [];
    const llm: LlmClient = (call) => {
      const payload = parseObject(call.messages[1]?.content ?? '{}');
      const specialist = parseObject(JSON.stringify(payload.specialist ?? {}));
      const order = typeof specialist.order === 'number' ? specialist.order : 0;
      const context = payload.relayContext;
      contexts.push(Array.isArray(context) ? context.length : -1);
      const verdict = order % 3 === 1 ? '우호' : order % 3 === 2 ? '경계' : '중립';
      return Promise.resolve(
        JSON.stringify({
          line: `${order}번 발언`,
          handoffNote: `${order}번 인계 메모`,
          verdict,
          summary: '원칙 3줄 요약',
        })
      );
    };
    const service = new StockRelayService({ llm, fetchImpl: makeFetchImpl(), timeoutMs: 100 });
    const events = await collect({ query: '삼성전자', market: 'KR', policy: 'fast' }, service);
    const steps = stepEvents(events);

    expect(events.length).toBe(14);
    expect(events[0]).toMatchObject({
      type: 'meta',
      query: '삼성전자',
      symbol: '005930',
      market: 'KR',
      policy: 'fast',
      total: 12,
    });
    expect(events[13]).toMatchObject({ type: 'done', summary: '원칙 3줄 요약', steps: 12 });
    expect(steps.length).toBe(12);
    expect(steps[0]?.animal).toBe('토끼');
    expect(steps[11]?.animal).toBe('펭귄');
    expect(steps[0]?.anchor).toBe('left');
    expect(steps[1]?.anchor).toBe('right');
    expect(steps[2]?.anchor).toBe('center');
    expect(steps[11]?.anchor).toBe('center');
    expect(steps[0]?.addressee).toBe('');
    expect(steps[1]?.addressee).toBe('토끼');
    expect(steps[11]?.addressee).toBe('코끼리');
    expect(contexts).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('AUTO 요청이 오늘의 주도주를 자동 발굴해 릴레이를 시작한다', async () => {
    const llm: LlmClient = () =>
      Promise.resolve(JSON.stringify({ line: '발언', handoffNote: '메모', verdict: '중립' }));
    const service = new StockRelayService({
      llm,
      fetchImpl: makeAutoFetchImpl(),
      timeoutMs: 100,
    });
    const events = await collect({ query: 'AUTO', market: 'AUTO', policy: 'fast' }, service);
    const meta = events[0];

    expect(meta?.type).toBe('meta');
    if (meta?.type === 'meta') {
      expect(meta.autoPicked).toBe(true);
      expect(meta.pickReason).toContain('거래대금 급증');
      expect(meta.symbol).toBe('005930.KS');
    }
    expect(stepEvents(events).length).toBe(12);
    expect(events.length).toBe(14);
    expect(events[13]).toMatchObject({ type: 'done', steps: 12 });
  });

  it('deepseek 타임아웃 후 다음 모델로 넘어가고 세션에서 제외한다', async () => {
    const calls: string[] = [];
    const llm: LlmClient = (call) => {
      calls.push(call.model);
      if (call.model === 'opencode/deepseek-v4.1-flash-free') {
        return new Promise<string>(() => {});
      }
      return Promise.resolve(
        JSON.stringify({ line: '대체 모델 발언', handoffNote: '대체 근거', verdict: '중립' })
      );
    };
    const service = new StockRelayService({ llm, fetchImpl: makeFetchImpl(), timeoutMs: 20 });
    const steps = stepEvents(
      await collect({ query: '삼성전자', market: 'KR', policy: 'deep' }, service)
    );

    expect(steps.length).toBe(12);
    expect(steps.every((step) => step.model === 'opencode/hy4-flash-free')).toBe(true);
    expect(calls.filter((model) => model === 'opencode/deepseek-v4.1-flash-free').length).toBe(1);
    expect(calls.length).toBe(13);
  });

  it('모든 LLM이 실패해도 결정론적 대사로 12단계를 완료한다', async () => {
    const llm: LlmClient = () => Promise.reject(new Error('LLM 실패'));
    const service = new StockRelayService({ llm, fetchImpl: makeFetchImpl(), timeoutMs: 10 });
    const events = await collect({ query: '삼성전자', policy: 'fast' }, service);
    const steps = stepEvents(events);

    expect(steps.length).toBe(12);
    expect(steps.every((step) => step.line.includes('판단을 보류합니다'))).toBe(true);
    expect(steps.every((step) => step.verdict === '중립' && step.anchor === 'center')).toBe(true);
    expect(steps.every((step) => step.model === 'local-fallback')).toBe(true);
    expect(events[13]).toMatchObject({ type: 'done', steps: 12 });
  });

  it('자동 폴백은 model 없이 고속 비추론 옵션으로 호출하고 실제 모델을 기록한다', async () => {
    const seen: Array<{
      model: string | undefined;
      options: unknown;
      maxTokens: number | undefined;
    }> = [];
    spyOn(proxyService, 'chat').mockImplementation((async (
      request: ChatRequest,
      _key?: string,
      options?: Record<string, unknown>
    ) => {
      seen.push({ model: request.model, options, maxTokens: request.max_tokens });
      if (request.model?.startsWith('opencode/')) {
        return {
          error: {
            code: 'GATEWAY_OPENCODE_EXHAUSTED',
            message: 'quota exhausted',
            type: 'gateway_error',
            attempts: [{ errorCategory: 'daily_exhausted' }],
          },
        };
      }
      return {
        id: 'test',
        object: 'chat.completion',
        model: 'nvidia/nemotron-3.5-lightning:free',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: JSON.stringify({ line: '고속 발언', handoffNote: '메모', verdict: '중립' }),
            },
            finish_reason: 'stop',
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      };
    }) as unknown as typeof proxyService.chat);

    const service = new StockRelayService({ fetchImpl: makeFetchImpl(), timeoutMs: 1000 });
    const steps = stepEvents(
      await collect({ query: '삼성전자', market: 'KR', policy: 'fast' }, service)
    );
    const autoCall = seen.find((call) => call.model === undefined);

    expect(steps[0]?.model).toBe('nvidia/nemotron-3.5-lightning:free');
    expect(autoCall).toBeDefined();
    expect(autoCall?.maxTokens).toBe(600);
    expect(autoCall?.options).toMatchObject({
      outputLanguage: 'ko',
      textOnlyModels: false,
      preferFastNonReasoning: true,
    });
  });

  it('일일 소진 실패는 같은 모델을 두 번 호출하지 않는다', async () => {
    const calls: string[] = [];
    const llm: LlmClient = (call) => {
      calls.push(call.model);
      throw new RelayLlmError('quota exhausted', 'daily_exhausted');
    };
    const service = new StockRelayService({ llm, fetchImpl: makeFetchImpl(), timeoutMs: 100 });

    await collect({ query: '삼성전자', policy: 'fast' }, service);

    expect(calls.length).toBe(24);
    expect(calls.slice(0, 2)).toEqual(['opencode/hy4-flash-free', 'auto']);
  });

  it('LLM이 알려준 실제 모델을 스텝 이벤트에 남긴다', async () => {
    const llm: LlmClient = (call) => {
      call.onModel?.('nvidia/nemotron-3.5-lightning:free');
      return Promise.resolve(
        JSON.stringify({ line: '발언', handoffNote: '메모', verdict: '중립' })
      );
    };
    const service = new StockRelayService({ llm, fetchImpl: makeFetchImpl(), timeoutMs: 100 });
    const steps = stepEvents(
      await collect({ query: '삼성전자', market: 'KR', policy: 'fast' }, service)
    );

    expect(steps.every((step) => step.model === 'nvidia/nemotron-3.5-lightning:free')).toBe(true);
  });
});

describe('StockRelayService.movers', () => {
  it('fetch 실패 시 안전한 빈 응답을 반환한다', async () => {
    const service = new StockRelayService({
      fetchImpl: (() => Promise.reject(new Error('네트워크 오류'))) as unknown as typeof fetch,
    });

    expect(await service.movers('AUTO')).toEqual({
      market: 'KR',
      candidates: [],
      topPick: null,
      available: false,
      summary: '주도주 데이터를 가져오지 못했습니다.',
    });
  });

  it('정상 응답에서 주도주 후보와 추천 종목을 반환한다', async () => {
    const service = new StockRelayService({ fetchImpl: makeAutoFetchImpl() });
    const result = await service.movers('KR');

    expect(result.market).toBe('KR');
    expect(result.available).toBe(true);
    expect(result.candidates.length).toBe(1);
    expect(result.topPick?.symbol).toBe('005930.KS');
    expect(result.summary).toContain('주도주');
  });
});

describe('StockRelayService.stream', () => {
  it('SSE 데이터 라인과 [DONE]을 전송한다', async () => {
    const llm: LlmClient = () =>
      Promise.resolve(JSON.stringify({ line: '발언', handoffNote: '메모', verdict: '중립' }));
    const service = new StockRelayService({ llm, fetchImpl: makeFetchImpl(), timeoutMs: 100 });
    const text = await readStream(service.stream({ query: '삼성전자', policy: 'fast' }));

    expect(text).toContain('data: {');
    expect(text).toContain('data: [DONE]\n\n');
    expect(text.match(/data: \{"type":"step"/g)?.length).toBe(12);
  });
});
