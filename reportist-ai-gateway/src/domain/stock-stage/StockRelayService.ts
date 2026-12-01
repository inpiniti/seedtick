// StockRelayService.ts - 12동물 주식 분석 릴레이 (SSE + 모델 페일오버)

import { proxyService } from '../proxy/ProxyService.ts';
import { KOREAN_ANIMAL, SPECIALISTS } from './specialists.ts';
import type {
  Anchor,
  LlmCall,
  LlmClient,
  Market,
  ModelPolicy,
  RelayEvent,
  RelayRequest,
  Verdict,
} from './types.ts';

const FETCH_TIMEOUT_MS = 2500;
const DEFAULT_ANALYZER_URL = 'http://127.0.0.1:8000';
const DEEPSEEK_MODEL = 'opencode/deepseek-v4.1-flash-free';
const HY4_MODEL = 'opencode/hy4-flash-free';

const MODEL_CHAINS: Record<ModelPolicy, readonly string[]> = {
  fast: [HY4_MODEL],
  deep: [DEEPSEEK_MODEL, HY4_MODEL, 'opencode/flint-40b-free'],
  auto: [HY4_MODEL, 'opencode/flint-40b-free', DEEPSEEK_MODEL],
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
  return model === HY4_MODEL ? 'none' : 'low';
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
    this.timeoutMs = options.timeoutMs ?? 8000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private async defaultLlm(call: LlmCall): Promise<string> {
    const result = await proxyService.chat(
      {
        model: call.model,
        messages: call.messages.map((message) => ({
          role: message.role,
          content: message.content,
        })),
        temperature: 0.4,
        reasoning_effort: call.reasoningEffort,
        stream: false,
      },
      undefined,
      { textOnlyModels: true, deadlineMs: this.timeoutMs, signal: call.signal }
    );
    if ('error' in result) {
      throw new Error(result.error.message);
    }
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
    let resolved: Record<string, unknown> = {};
    try {
      const resolveUrl = `${this.analyzerBaseUrl}/api/tools/stock/resolve?q=${encodeURIComponent(query)}`;
      resolved = asRecord(await this.fetchJson(resolveUrl));
    } catch {
      resolved = {};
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
      const controller = new AbortController();
      const startedAt = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const text = await Promise.race([
          this.llm({
            model,
            messages,
            signal: controller.signal,
            reasoningEffort: reasoningEffortFor(model),
          }),
          new Promise<never>((resolve, reject) => {
            void resolve;
            timer = setTimeout(() => {
              controller.abort();
              reject(new Error('릴레이 모델 응답 시간 초과'));
            }, this.timeoutMs);
          }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
        return { text, model, elapsedMs: Date.now() - startedAt, degraded };
      } catch {
        if (timer !== undefined) clearTimeout(timer);
        controller.abort();
        if (model === DEEPSEEK_MODEL) degraded = true;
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

    yield {
      type: 'meta',
      query: req.query,
      symbol,
      market,
      policy,
      total: SPECIALISTS.length,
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

      previousSpeaker = specialist.role;
      relayContext.push(parsed.handoffNote);
      if (specialist.order === 12) {
        summary = parsed.summary ?? parsed.handoffNote;
      }
    }

    yield { type: 'done', summary, steps: SPECIALISTS.length };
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
