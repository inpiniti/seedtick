// StockRelayService.ts - 12동물 주식 분석 릴레이 (SSE + 모델 페일오버)

import { proxyService } from '../proxy/ProxyService.ts';
import { KOREAN_ANIMAL, SPECIALISTS } from './specialists.ts';
import type {
  Anchor,
  LlmCall,
  LlmClient,
  Market,
  ModelPolicy,
  MoversCandidate,
  MoversResponse,
  MoversTopPick,
  RelayEvent,
  RelayRequest,
  Verdict,
} from './types.ts';

const FETCH_TIMEOUT_MS = 2500;
const LOCAL_ANALYZER_URL = 'http://127.0.0.1:8000';
/** Vercel 등 서버리스에서는 localhost Analyzer가 없으므로 배포된 HF Space를 기본으로 쓴다. */
const DEPLOYED_ANALYZER_URL = 'https://younginpiniti-coin-bridge.hf.space';
const DEFAULT_ANALYZER_URL = process.env.VERCEL ? DEPLOYED_ANALYZER_URL : LOCAL_ANALYZER_URL;
const DEEPSEEK_MODEL = 'opencode/deepseek-v4.1-flash-free';
const HY4_MODEL = 'opencode/hy4-flash-free';
// OpenCode 무료 쿼터가 소진되면 브릿지는 429/502만 반환한다. 특정 모델을 하드코딩하면
// 제공사에서 내려갔을 때 404만 반복하므로 게이트웨이 자동 선택에 맡긴다.
const AUTO_MODEL = 'auto';

const MODEL_CHAINS: Record<ModelPolicy, readonly string[]> = {
  fast: [HY4_MODEL, AUTO_MODEL],
  deep: [DEEPSEEK_MODEL, HY4_MODEL, 'opencode/flint-40b-free', AUTO_MODEL],
  auto: [HY4_MODEL, 'opencode/flint-40b-free', DEEPSEEK_MODEL, AUTO_MODEL],
};

const ANCHOR_BY_VERDICT: Record<Verdict, Anchor> = {
  우호: 'left',
  중립: 'center',
  경계: 'right',
};

export interface StockRelayServiceOptions {
  analyzerBaseUrl?: string;
  llm?: LlmClient;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

interface AttemptResult {
  text: string;
  model: string;
  elapsedMs: number;
  degraded: boolean;
}

interface ParsedStage {
  line: string;
  handoffNote: string;
  verdict: Verdict;
  summary?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function pickString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function firstSentence(text: string): string {
  const match = /^[^.!?。]*[.!?。]?/.exec(text);
  return (match?.[0] ?? text).trim().slice(0, 160);
}

function reasoningEffortFor(model: string): 'none' | 'low' {
  // 자동 폴백은 빠른 비추론 모델을 우선 선택하므로 추론을 끄고,
  // 추론 필수 모델은 게이트웨이가 파라미터를 제거해 처리한다.
  return model === HY4_MODEL || model === AUTO_MODEL ? 'none' : 'low';
}

/** 키/모델 문제로 즉시 떨어진 실패는 같은 모델을 두 번 호출하지 않는다. */
const NO_RETRY_CATEGORIES = new Set([
  'daily_exhausted',
  'model_not_found',
  'forbidden',
  'unauthorized',
  'reasoning_mandatory',
  'reasoning_exhausted',
]);

export class RelayLlmError extends Error {
  readonly category?: string;

  constructor(message: string, category?: string) {
    super(message);
    this.name = 'RelayLlmError';
    this.category = category;
  }
}

function parseMoversResponse(value: unknown, market: 'KR' | 'US'): MoversResponse {
  const record = asRecord(value);
  const topPickRecord = asRecord(record.topPick);
  const topSymbol = pickString(topPickRecord, 'symbol');
  const topName = pickString(topPickRecord, 'name');
  const topPick: MoversTopPick | null =
    topSymbol && topName
      ? {
          symbol: topSymbol,
          name: topName,
          market: pickString(topPickRecord, 'market') ?? market,
          change_rate:
            typeof topPickRecord.change_rate === 'number' ? topPickRecord.change_rate : null,
          reason: pickString(topPickRecord, 'reason') ?? '',
        }
      : null;
  const candidates: MoversCandidate[] = Array.isArray(record.candidates)
    ? record.candidates.flatMap((entry) => {
        const candidate = asRecord(entry);
        const symbol = pickString(candidate, 'symbol');
        const name = pickString(candidate, 'name');
        if (!symbol || !name) return [];
        return [
          {
            symbol,
            name,
            change_rate: typeof candidate.change_rate === 'number' ? candidate.change_rate : null,
            turnover: typeof candidate.turnover === 'number' ? candidate.turnover : null,
            has_news: candidate.has_news === true,
            score: typeof candidate.score === 'number' ? candidate.score : 0,
            reason: pickString(candidate, 'reason') ?? '',
          },
        ];
      })
    : [];
  return {
    market,
    candidates,
    topPick,
    available: record.available === true,
    summary: pickString(record, 'summary') ?? '',
  };
}

function profileHint(profile: RelayRequest['profile']): string {
  switch (profile) {
    case 'beginner':
      return '초보자도 이해할 수 있도록 쉽고 짧게 설명하세요.';
    case 'active':
      return '빠른 판단에 필요한 핵심만 짚어주세요.';
    case 'office':
      return '장 마감 후 복기 관점으로 정리해주세요.';
    default:
      return '';
  }
}

function parseStage(text: string, fallback: string): ParsedStage {
  const fallbackLine = fallback.slice(0, 160);
  let candidate = text.trim();
  if (candidate.startsWith('```')) {
    candidate = candidate.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const value: unknown = JSON.parse(candidate.slice(start, end + 1));
      const record = asRecord(value);
      const verdictValue = pickString(record, 'verdict');
      const verdict: Verdict =
        verdictValue === '우호' || verdictValue === '경계' || verdictValue === '중립'
          ? verdictValue
          : '중립';
      const line = pickString(record, 'line') ?? fallbackLine;
      const handoffNote = pickString(record, 'handoffNote') ?? firstSentence(line);
      const summary = pickString(record, 'summary');
      return {
        line: line.slice(0, 160),
        handoffNote: handoffNote.slice(0, 160),
        verdict,
        ...(summary ? { summary: summary.slice(0, 400) } : {}),
      };
    } catch {
      // JSON이 아니면 아래에서 원문을 대사로 사용한다.
    }
  }
  const rawLine = text.trim().slice(0, 160) || fallbackLine;
  return { line: rawLine, handoffNote: firstSentence(rawLine), verdict: '중립' };
}

export class StockRelayService {
  private readonly analyzerBaseUrl: string;
  private readonly llm: LlmClient;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: StockRelayServiceOptions = {}) {
    this.analyzerBaseUrl =
      options.analyzerBaseUrl ?? process.env.STOCK_ANALYZER_URL ?? DEFAULT_ANALYZER_URL;
    this.llm = options.llm ?? ((call) => this.defaultLlm(call));
    // OpenCode 브릿지는 동시 요청 시 10~20초까지 걸릴 수 있다. 8초는 첫 실패 후
    // 나머지 11단계가 전부 로컬 폴백으로 떨어지는 원인이 되었다.
    this.timeoutMs =
      options.timeoutMs ?? (Number(process.env.STOCK_RELAY_TIMEOUT_MS ?? 12_000) || 12_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async defaultLlm(call: LlmCall): Promise<string> {
    const result = await proxyService.chat(
      {
        // 'auto'는 게이트웨이 자동 선택을 뜻하는 센티넬이다. model을 비워
        // 1~3초 만에 응답하는 고속 무료 모델이 후보가 되게 한다.
        model: call.model === AUTO_MODEL ? undefined : call.model,
        messages: call.messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        temperature: 0.4,
        reasoning_effort: call.reasoningEffort,
        max_tokens: 600,
        stream: false,
      },
      undefined,
      {
        // 멀티모달 고속 모델도 허용하되 한국어 출력 가드는 유지한다.
        outputLanguage: 'ko',
        textOnlyModels: false,
        preferFastNonReasoning: true,
        deadlineMs: this.timeoutMs,
        signal: call.signal,
      }
    );
    if ('error' in result) {
      const attempts = result.error.attempts ?? [];
      throw new RelayLlmError(result.error.message, attempts.at(-1)?.errorCategory);
    }
    call.onModel?.(result.model || call.model);
    const content = result.choices[0]?.message?.content;
    return typeof content === 'string' ? content : '';
  }

  private async fetchJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(url, { signal: controller.signal });
      if (!response.ok) {
        throw new Error(`analyzer HTTP ${response.status}`);
      }
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  private toolPath(tool: string, symbol: string, market: string): string {
    const encodedSymbol = encodeURIComponent(symbol);
    switch (tool) {
      case 'get_catalysts':
        return `${this.analyzerBaseUrl}/api/tools/stock/${encodedSymbol}/catalysts`;
      case 'get_intraday_flow':
        return `${this.analyzerBaseUrl}/api/tools/stock/${encodedSymbol}/intraday`;
      case 'get_market_regime':
        return `${this.analyzerBaseUrl}/api/tools/market/regime?market=${encodeURIComponent(market)}`;
      case 'get_technical_levels':
        return `${this.analyzerBaseUrl}/api/tools/stock/${encodedSymbol}/technicals`;
      case 'get_fundamental_risks':
        return `${this.analyzerBaseUrl}/api/tools/stock/${encodedSymbol}/risk`;
      default:
        return '';
    }
  }

  async prefetch(
    query: string,
    market: Market
  ): Promise<{ resolved: Record<string, unknown>; tools: Record<string, unknown> }> {
    const neededTools = [...new Set(SPECIALISTS.flatMap((specialist) => specialist.tools))];
    const trimmedQuery = query.trim();
    const isAuto = !trimmedQuery || trimmedQuery.toUpperCase() === 'AUTO';
    const moversMarket: 'KR' | 'US' = market === 'US' ? 'US' : 'KR';
    let resolved: Record<string, unknown> = {};
    let moversPayload: MoversResponse | undefined;

    if (isAuto) {
      // 빈 질의 또는 AUTO: 애널라이저의 주도주 발굴 결과를 먼저 확인한다.
      try {
        const moversUrl = `${this.analyzerBaseUrl}/api/tools/market/hot-movers?market=${moversMarket}`;
        const parsed = parseMoversResponse(await this.fetchJson(moversUrl), moversMarket);
        moversPayload = parsed;
        const topPick = parsed.topPick;
        if (topPick) {
          resolved = {
            query: topPick.name,
            symbol: topPick.symbol,
            market: topPick.market,
            name: topPick.name,
            available: true,
            autoPicked: true,
            pickReason: topPick.reason,
          };
        }
      } catch {
        moversPayload = undefined;
      }

      // 발굴 결과가 없으면 대표 종목으로 릴레이를 완성한다.
      if (!pickString(resolved, 'symbol')) {
        const fallbackQuery = moversMarket === 'US' ? 'NVDA' : '하이닉스';
        try {
          const resolveUrl = `${this.analyzerBaseUrl}/api/tools/stock/resolve?q=${encodeURIComponent(fallbackQuery)}`;
          resolved = asRecord(await this.fetchJson(resolveUrl));
        } catch {
          resolved = {};
        }
        resolved = {
          ...resolved,
          query: fallbackQuery,
          autoPicked: true,
          pickReason: '자동 발굴 결과가 없어 대표 종목으로 시작합니다.',
        };
        if (!pickString(resolved, 'symbol')) resolved.symbol = fallbackQuery;
        if (!pickString(resolved, 'market')) resolved.market = moversMarket;
      }
    } else {
      try {
        const resolveUrl = `${this.analyzerBaseUrl}/api/tools/stock/resolve?q=${encodeURIComponent(query)}`;
        resolved = asRecord(await this.fetchJson(resolveUrl));
      } catch {
        resolved = {};
      }
    }

    const symbol = pickString(resolved, 'symbol') ?? query;
    const resolvedMarket = pickString(resolved, 'market');
    const regimeMarket = resolvedMarket ?? (market === 'AUTO' ? 'US' : market);

    // resolve는 위에서 이미 호출했으므로 나머지 도구만 병렬로 호출한다.
    const toolsToFetch = neededTools.filter((tool) => tool !== 'resolve_symbol');
    const settled = await Promise.allSettled(
      toolsToFetch.map((tool) => this.fetchJson(this.toolPath(tool, symbol, regimeMarket)))
    );
    const tools: Record<string, unknown> = { resolve_symbol: resolved };
    if (moversPayload !== undefined) tools.hot_movers = moversPayload;
    toolsToFetch.forEach((tool, index) => {
      const result = settled[index];
      tools[tool] = result?.status === 'fulfilled' ? result.value : null;
    });
    return { resolved, tools };
  }

  private buildMessages(
    specialist: (typeof SPECIALISTS)[number],
    toolData: Record<string, unknown>,
    relayContext: string[],
    previousSpeaker: string,
    symbol: string,
    market: string,
    profile: RelayRequest['profile']
  ): Array<{ role: string; content: string }> {
    const currentDate = new Date().toISOString().slice(0, 10);
    const system = `${specialist.systemPrompt}\n\n현재 날짜: ${currentDate}\n${profileHint(profile)}`;
    const user = JSON.stringify({
      specialist: {
        order: specialist.order,
        id: specialist.id,
        species: specialist.species,
        role: specialist.role,
        book: specialist.book,
        tools: specialist.tools,
      },
      toolData: JSON.stringify(toolData)?.slice(0, 6000) ?? '{}',
      relayContext,
      previousSpeaker,
      symbol,
      market,
    });
    return [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ];
  }

  private fallbackLine(specialist: (typeof SPECIALISTS)[number]): string {
    const animal = KOREAN_ANIMAL[specialist.id] ?? specialist.id;
    return `${animal}은(는) 자료 응답이 없어 판단을 보류합니다. 근거가 없으면 중립으로 넘깁니다.`;
  }

  private async callWithFailover(
    messages: Array<{ role: string; content: string }>,
    policy: ModelPolicy,
    specialist: (typeof SPECIALISTS)[number],
    skipDeepseek: boolean
  ): Promise<AttemptResult> {
    let degraded = skipDeepseek;
    const chain = MODEL_CHAINS[policy].filter(
      (model) => !(skipDeepseek && model === DEEPSEEK_MODEL)
    );

    for (const model of chain) {
      let responseModel = model;
      // 언어 가드/일시 키 쿨다운처럼 즉시 떨어지는 실패는 한 번 다시 시도한다.
      // 타임아웃까지 기다린 실패와 키/모델 단위 실패는 재시도하지 않는다.
      for (let attempt = 0; attempt < 2; attempt++) {
        const controller = new AbortController();
        const startedAt = Date.now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let timedOut = false;
        try {
          const text = await Promise.race([
            this.llm({
              model,
              messages,
              signal: controller.signal,
              reasoningEffort: reasoningEffortFor(model),
              onModel: (actual) => {
                responseModel = actual;
              },
            }),
            new Promise<never>((resolve, reject) => {
              void resolve;
              timer = setTimeout(() => {
                timedOut = true;
                controller.abort();
                reject(new Error('릴레이 모델 응답 시간 초과'));
              }, this.timeoutMs);
            }),
          ]);
          if (timer !== undefined) clearTimeout(timer);
          return { text, model: responseModel, elapsedMs: Date.now() - startedAt, degraded };
        } catch (error) {
          const failedFast = Date.now() - startedAt < 2000;
          const category = error instanceof RelayLlmError ? error.category : undefined;
          const noRetry = category !== undefined && NO_RETRY_CATEGORIES.has(category);
          if (timer !== undefined) clearTimeout(timer);
          controller.abort();
          if (noRetry || timedOut || !failedFast || attempt === 1) {
            if (model === DEEPSEEK_MODEL) degraded = true;
            break;
          }
        }
      }
    }

    return {
      text: this.fallbackLine(specialist),
      model: 'local-fallback',
      elapsedMs: 0,
      degraded,
    };
  }

  async *relay(req: RelayRequest): AsyncGenerator<RelayEvent> {
    const policy = req.policy ?? 'auto';
    const prefetch = await this.prefetch(req.query, req.market ?? 'AUTO');
    const symbol = pickString(prefetch.resolved, 'symbol') ?? req.query;
    const market = pickString(prefetch.resolved, 'market') ?? req.market ?? 'AUTO';
    const autoPicked = prefetch.resolved.autoPicked === true;
    const pickReason = pickString(prefetch.resolved, 'pickReason');

    yield {
      type: 'meta',
      query: req.query,
      symbol,
      market,
      policy,
      total: SPECIALISTS.length,
      autoPicked,
      pickReason,
    };

    const relayContext: string[] = [];
    let previousSpeaker = '';
    let sessionDegraded = false;
    let summary = '';

    for (const specialist of SPECIALISTS) {
      const toolData: Record<string, unknown> = {};
      for (const tool of specialist.tools) {
        toolData[tool] = prefetch.tools[tool] ?? null;
      }
      const messages = this.buildMessages(
        specialist,
        toolData,
        relayContext,
        previousSpeaker,
        symbol,
        market,
        req.profile
      );
      const attempt = await this.callWithFailover(messages, policy, specialist, sessionDegraded);
      sessionDegraded = attempt.degraded;
      const parsed = parseStage(attempt.text, this.fallbackLine(specialist));
      const anchor: Anchor = specialist.order === 12 ? 'center' : ANCHOR_BY_VERDICT[parsed.verdict];

      yield {
        type: 'step',
        order: specialist.order,
        animal: KOREAN_ANIMAL[specialist.id] ?? specialist.id,
        species: specialist.id,
        role: specialist.role,
        book: specialist.book,
        tool: specialist.tools[0] ?? 'all relay notes',
        line: parsed.line,
        anchor,
        addressee: previousSpeaker,
        handoffNote: parsed.handoffNote,
        verdict: parsed.verdict,
        model: attempt.model,
        elapsedMs: attempt.elapsedMs,
      };

      // addressee는 프론트의 TO| 역할 라벨과 맞추기 위해 동물 이름으로 전달한다.
      previousSpeaker = KOREAN_ANIMAL[specialist.id] ?? specialist.id;
      relayContext.push(parsed.handoffNote);
      if (specialist.order === 12) {
        summary = parsed.summary ?? parsed.handoffNote;
      }
    }

    yield { type: 'done', summary, steps: SPECIALISTS.length };
  }

  async movers(market: string): Promise<MoversResponse> {
    const normalizedMarket: 'KR' | 'US' = market === 'US' ? 'US' : 'KR';
    const empty = (): MoversResponse => ({
      market: normalizedMarket,
      candidates: [],
      topPick: null,
      available: false,
      summary: '주도주 데이터를 가져오지 못했습니다.',
    });
    try {
      const moversUrl = `${this.analyzerBaseUrl}/api/tools/market/hot-movers?market=${normalizedMarket}`;
      return parseMoversResponse(await this.fetchJson(moversUrl), normalizedMarket);
    } catch {
      return empty();
    }
  }

  stream(req: RelayRequest): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    return new ReadableStream<Uint8Array>({
      start: async (controller) => {
        try {
          for await (const event of this.relay(req)) {
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          }
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } catch (error) {
          const message = error instanceof Error ? error.message : '릴레이 중 오류가 발생했습니다.';
          const payload: RelayEvent = { type: 'error', message };
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } finally {
          controller.close();
        }
      },
    });
  }
}
