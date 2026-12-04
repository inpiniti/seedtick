// SwingCommitteeService.ts - 19동물 5개 데스크 AI 스윙 위원회 오케스트레이터

import {
  ANCHOR_BY_VERDICT,
  DEFAULT_ANALYZER_URL,
  asRecord,
  callLlmWithFailover,
  defaultGatewayLlm,
  extractJsonArray,
  extractJsonRecord,
  fetchJsonWithTimeout,
  pickNumber,
  pickString,
} from './llmFailover.ts';
import {
  assembleSwingPlan,
  buildSpecialistFallback,
  deriveSeasonSummary,
  getUsTradingDateIso,
  normalizeStepResult,
  pickAddressee,
  round2,
} from './swingBuilders.ts';
import {
  SWING_KOREAN_ANIMAL,
  SWING_SPECIALISTS,
  SWING_SPECIALIST_BY_ID,
} from './swingSpecialists.ts';
import { SwingStorage } from './swingStorage.ts';
import {
  SEASON_META,
  type SwingCandidateSummary,
  type SwingCommitteeServiceOptions,
  type SwingDashboardOverview,
  type SwingDeliberationRequest,
  type SwingEvent,
  type SwingHoldingItem,
  type SwingPlan,
  type SwingPortfolioSummary,
  type SwingSeasonSummary,
  type SwingSectorSummary,
  type SwingStepEvent,
  type WeeklyReviewResponse,
} from './swingTypes.ts';
import type { LlmClient, ModelPolicy, TraderProfile } from './types.ts';

const FETCH_TIMEOUT_MS = 4500;

function profileInstruction(profile?: TraderProfile): string {
  switch (profile) {
    case 'beginner':
      return '용어를 쉽게 풀어 해요체로 설명하세요.';
    case 'active':
      return '핵심 숫자와 타점 판단만 간결히 말하세요.';
    case 'office':
      return '장 마감 후 비중·리스크 관리 관점으로 정리하세요.';
    default:
      return '';
  }
}

function summarizeRecord(value: unknown, maxChars = 1600): string {
  try {
    return JSON.stringify(value).slice(0, maxChars);
  } catch {
    return '{}';
  }
}

function parseCandidateList(raw: unknown): SwingCandidateSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const rec = asRecord(item);
    const symbol = pickString(rec, 'symbol');
    if (!symbol) return [];
    return [
      {
        symbol,
        name: pickString(rec, 'name') ?? symbol,
        sector: pickString(rec, 'sector') ?? 'Unknown',
        close: pickNumber(rec, 'close') ?? 0,
        rs_rank_120d: pickNumber(rec, 'rs_rank_120d'),
        trend_template_score: pickNumber(rec, 'trend_template_score') ?? 0,
        dist_52w_high_pct: pickNumber(rec, 'dist_52w_high_pct'),
        natr_14: pickNumber(rec, 'natr_14'),
        factor_score: pickNumber(rec, 'factor_score') ?? undefined,
        setup_hint: pickString(rec, 'setup_hint') ?? '관찰',
      },
    ];
  });
}

function parsePortfolioSummary(raw: unknown, accountId: string): SwingPortfolioSummary {
  const rec = asRecord(raw);
  const rawHoldings = Array.isArray(rec.holdings) ? rec.holdings : [];
  const holdings: SwingHoldingItem[] = rawHoldings.flatMap((item) => {
    const h = asRecord(item);
    const symbol = pickString(h, 'symbol');
    if (!symbol) return [];
    return [
      {
        symbol,
        sector: pickString(h, 'sector') ?? 'Unknown',
        qty: pickNumber(h, 'qty') ?? 0,
        avg_price: pickNumber(h, 'avg_price') ?? 0,
        last_price: pickNumber(h, 'last_price') ?? 0,
        pnl_pct: pickNumber(h, 'pnl_pct') ?? 0,
        weight_pct: pickNumber(h, 'weight_pct') ?? 0,
        entry_date: pickString(h, 'entry_date') ?? '',
        holding_days: pickNumber(h, 'holding_days') ?? 0,
        active_stop_price: pickNumber(h, 'active_stop_price'),
      },
    ];
  });
  const mode = rec.mode === 'LIVE' ? 'LIVE' : 'SHADOW';
  return {
    account_id: pickString(rec, 'account_id') ?? accountId,
    mode,
    synced_at: pickString(rec, 'synced_at') ?? null,
    is_stale: rec.is_stale !== false,
    total_equity_usd: pickNumber(rec, 'total_equity_usd') ?? 10000,
    total_equity_krw: pickNumber(rec, 'total_equity_krw') ?? 13800000,
    cash_usd: pickNumber(rec, 'cash_usd') ?? 10000,
    cash_krw: pickNumber(rec, 'cash_krw') ?? 13800000,
    fx_rate: pickNumber(rec, 'fx_rate') ?? 1380,
    current_exposure_pct: pickNumber(rec, 'current_exposure_pct') ?? 0,
    holdings,
    available: rec.available === true,
  };
}

export class SwingCommitteeService {
  private readonly analyzerBaseUrl: string;
  private readonly llm: LlmClient;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly storage: SwingStorage;

  constructor(options: SwingCommitteeServiceOptions & { storage?: SwingStorage } = {}) {
    this.analyzerBaseUrl = (
      options.analyzerBaseUrl ??
      process.env.STOCK_ANALYZER_URL ??
      DEFAULT_ANALYZER_URL
    ).replace(/\/+$/, '');
    this.timeoutMs =
      options.timeoutMs ?? (Number(process.env.STOCK_RELAY_TIMEOUT_MS ?? 12_000) || 12_000);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.llm = options.llm ?? ((call) => defaultGatewayLlm(call, this.timeoutMs, 650));
    this.storage = options.storage ?? new SwingStorage({ fetchImpl: this.fetchImpl });
  }

  private async getTool(path: string): Promise<Record<string, unknown>> {
    try {
      const data = await fetchJsonWithTimeout(
        this.fetchImpl,
        `${this.analyzerBaseUrl}${path}`,
        {},
        FETCH_TIMEOUT_MS
      );
      return asRecord(data);
    } catch {
      return {};
    }
  }

  private async postTool(path: string, body: unknown): Promise<Record<string, unknown>> {
    try {
      const data = await fetchJsonWithTimeout(
        this.fetchImpl,
        `${this.analyzerBaseUrl}${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
        FETCH_TIMEOUT_MS
      );
      return asRecord(data);
    } catch {
      return {};
    }
  }

  private async evaluateSpecialist(params: {
    species: string;
    symbol: string;
    market: 'US' | 'KR';
    seasonSummary: SwingSeasonSummary;
    toolData: Record<string, unknown>;
    focusSectors?: string[];
    priorNotes: string[];
    policy: ModelPolicy;
    profile?: TraderProfile;
    skipDeepseek: boolean;
    skipModels?: Set<string>;
    targetSymbolInEvent?: string;
  }): Promise<{ step: SwingStepEvent; usedDeepseekFailed: boolean; failedModels: string[] }> {
    const spec = SWING_SPECIALIST_BY_ID[params.species];
    if (!spec) {
      throw new Error(`Unknown swing specialist: ${params.species}`);
    }
    const fallback = buildSpecialistFallback({
      species: params.species,
      symbol: params.symbol,
      seasonSummary: params.seasonSummary,
      toolData: params.toolData,
      focusSectors: params.focusSectors,
    });

    const userPrompt = [
      `시장: ${params.market} | 대상 종목: ${params.symbol}`,
      `오늘 계절 예비 판정: ${params.seasonSummary.emoji} ${params.seasonSummary.ko_label} (${params.seasonSummary.market_season})`,
      `도구 팩트 데이터(toolFact): ${summarizeRecord(params.toolData)}`,
      params.priorNotes.length > 0
        ? `앞선 데스크 인계 메모: ${params.priorNotes.slice(-4).join(' / ')}`
        : '',
      profileInstruction(params.profile),
    ]
      .filter(Boolean)
      .join('\n');

    const attempt = await callLlmWithFailover({
      llm: this.llm,
      messages: [
        { role: 'system', content: spec.systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      policy: params.policy,
      timeoutMs: this.timeoutMs,
      skipDeepseek: params.skipDeepseek,
      skipModels: params.skipModels,
      fallbackText: fallback.line,
    });

    const parsed = attempt.model === 'local-fallback' ? null : extractJsonRecord(attempt.text);
    const normalized = normalizeStepResult(params.species, attempt.text, fallback, {
      parsed,
      targetSymbol: params.targetSymbolInEvent,
    });

    const step: SwingStepEvent = {
      type: 'step',
      order: spec.order,
      desk: spec.desk,
      deskLabel: spec.deskLabel,
      animal: SWING_KOREAN_ANIMAL[spec.species] ?? spec.species,
      species: spec.species,
      role: spec.role,
      book: spec.book,
      tool: spec.tools.join(', ') || 'synthesis',
      ...(params.targetSymbolInEvent ? { targetSymbol: params.targetSymbolInEvent } : {}),
      line: normalized.line,
      anchor: ANCHOR_BY_VERDICT[normalized.verdict],
      addressee: pickAddressee(spec.species, spec.desk),
      handoffNote: normalized.handoffNote,
      verdict: normalized.verdict,
      confidence: normalized.confidence,
      evidence: normalized.evidence,
      result: normalized.result,
      model: attempt.model,
      elapsedMs: attempt.elapsedMs,
      ...(attempt.degraded ? { degraded: true } : {}),
    };

    return { step, usedDeepseekFailed: attempt.degraded, failedModels: attempt.failedModels };
  }

  /** 데스크 단위 배치 호출: N마리 역할을 한 번의 LLM 호출로 심의하고 개별 step으로 되돌린다. */
  private async evaluateDesk(params: {
    species: string[];
    symbol: string;
    market: 'US' | 'KR';
    seasonSummary: SwingSeasonSummary;
    toolDataBySpecies: Record<string, Record<string, unknown>>;
    focusSectors?: string[];
    priorNotes: string[];
    policy: ModelPolicy;
    profile?: TraderProfile;
    skipModels: Set<string>;
    targetSymbols?: Record<string, string>;
  }): Promise<{
    steps: SwingStepEvent[];
    failedModels: string[];
    degraded: boolean;
  }> {
    const specs = params.species.map((species) => SWING_SPECIALIST_BY_ID[species]);
    if (specs.some((spec) => !spec)) {
      throw new Error(`Unknown swing specialist in desk: ${params.species.join(',')}`);
    }

    const common = [
      `시장: ${params.market} | 대상 종목: ${params.symbol}`,
      `오늘 계절 예비 판정: ${params.seasonSummary.emoji} ${params.seasonSummary.ko_label} (${params.seasonSummary.market_season})`,
      params.priorNotes.length > 0
        ? `앞선 데스크 인계 메모: ${params.priorNotes.slice(-4).join(' / ')}`
        : '',
      profileInstruction(params.profile),
    ]
      .filter(Boolean)
      .join('\n');

    const roleBlocks = specs.map((spec, index) => {
      const species = params.species[index] ?? '';
      const toolData = params.toolDataBySpecies[species] ?? {};
      return [
        `[${index + 1}] ${species} (${spec?.deskLabel ?? species}) / ${spec?.role ?? ''}`,
        `역할 지시: ${spec?.systemPrompt ?? ''}`,
        `도구 팩트: ${summarizeRecord(toolData)}`,
        params.focusSectors?.length ? `주도 섹터 후보: ${params.focusSectors.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    });

    const systemPrompt = [
      '당신은 AI 스윙 위원회의 여러 전문가를 순서대로 연기합니다.',
      '각 역할의 지시를 모두 반영해 아래 JSON 배열로만 답하세요. 다른 텍스트는 쓰지 마세요.',
      `반드시 ${specs.length}개의 객체를 포함하고 순서는 제시된 번호와 같아야 합니다.`,
      '각 객체 필드: verdict("우호"|"중립"|"경계"), confidence(0~1), line(한국어 한 문장), handoffNote, evidence(근거 문자열 배열), result(역할별 구조화 결과 객체).',
      '앞선 역할의 판단을 다음 역할이 인계받아 더 날카롭게 심의하세요.',
    ].join('\n');

    const fallbackText = JSON.stringify(
      params.species.map((species) =>
        buildSpecialistFallback({
          species,
          symbol: params.symbol,
          seasonSummary: params.seasonSummary,
          toolData: params.toolDataBySpecies[species] ?? {},
          focusSectors: params.focusSectors,
        })
      )
    );

    const attempt = await callLlmWithFailover({
      llm: this.llm,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: `${common}\n\n${roleBlocks.join('\n\n')}` },
      ],
      policy: params.policy,
      timeoutMs: this.timeoutMs,
      skipDeepseek: false,
      skipModels: params.skipModels,
      fallbackText,
    });

    const array = extractJsonArray(attempt.text);
    const single = array === null ? extractJsonRecord(attempt.text) : null;
    const steps = params.species.flatMap((species, index) => {
      const spec = SWING_SPECIALIST_BY_ID[species];
      if (!spec) return [];
      const parsed = array?.[index] ?? (single && array === null ? single : null);
      const fallback = buildSpecialistFallback({
        species,
        symbol: params.symbol,
        seasonSummary: params.seasonSummary,
        toolData: params.toolDataBySpecies[species] ?? {},
        focusSectors: params.focusSectors,
      });
      const normalized = normalizeStepResult(species, attempt.text, fallback, {
        parsed,
        targetSymbol: params.targetSymbols?.[species],
      });
      const targetSymbol = params.targetSymbols?.[species];
      return [
        {
          type: 'step' as const,
          order: spec.order,
          desk: spec.desk,
          deskLabel: spec.deskLabel,
          animal: SWING_KOREAN_ANIMAL[spec.species] ?? spec.species,
          species: spec.species,
          role: spec.role,
          book: spec.book,
          tool: spec.tools.join(', ') || 'synthesis',
          ...(targetSymbol ? { targetSymbol } : {}),
          line: normalized.line,
          anchor: ANCHOR_BY_VERDICT[normalized.verdict],
          addressee: pickAddressee(spec.species, spec.desk),
          handoffNote: normalized.handoffNote,
          verdict: normalized.verdict,
          confidence: normalized.confidence,
          evidence: normalized.evidence,
          result: normalized.result,
          model: attempt.model,
          elapsedMs: attempt.elapsedMs,
          ...(attempt.degraded ? { degraded: true } : {}),
        },
      ];
    });

    return { steps, failedModels: attempt.failedModels, degraded: attempt.degraded };
  }

  async getLatestPlan(): Promise<{ plan: SwingPlan | null; logs: SwingStepEvent[] }> {
    return this.storage.getLatestPlan();
  }

  async getDashboardOverview(
    market: 'US' | 'KR' = 'US',
    accountId = 'default'
  ): Promise<SwingDashboardOverview> {
    const usDate = getUsTradingDateIso();
    const [
      stage,
      distribution,
      breadth,
      macro,
      calendar,
      sentiment,
      sectorsRaw,
      portfolioRaw,
      latest,
    ] = await Promise.all([
      this.getTool(`/api/tools/swing/market/stage?market=${market}`),
      this.getTool(`/api/tools/swing/market/distribution?market=${market}`),
      this.getTool(`/api/tools/swing/market/breadth?market=${market}`),
      this.getTool('/api/tools/swing/market/macro'),
      this.getTool('/api/tools/swing/market/calendar?days=10'),
      this.getTool(`/api/tools/swing/market/sentiment?market=${market}`),
      this.getTool(`/api/tools/swing/sectors?market=${market}`),
      this.getTool(`/api/tools/swing/portfolio/state?account_id=${encodeURIComponent(accountId)}`),
      this.storage.getLatestPlan(),
    ]);

    const season = deriveSeasonSummary({
      stage,
      distribution,
      breadth,
      macro,
      calendar,
      sentiment,
    });
    const sectors: SwingSectorSummary[] = Array.isArray(sectorsRaw.sectors)
      ? sectorsRaw.sectors.slice(0, 6).flatMap((item, idx) => {
          const rec = asRecord(item);
          const etf = pickString(rec, 'etf');
          if (!etf) return [];
          return [
            {
              etf,
              name: pickString(rec, 'name') ?? etf,
              ret_1w: pickNumber(rec, 'ret_1w'),
              ret_1m: pickNumber(rec, 'ret_1m'),
              rs_vs_spy_1m: pickNumber(rec, 'rs_vs_spy_1m'),
              rank: pickNumber(rec, 'rank') ?? idx + 1,
            },
          ];
        })
      : [];
    const focusSectors = sectors.slice(0, 3).map((s) => s.etf);

    const scanRaw = await this.getTool(
      `/api/tools/swing/scan?market=${market}&season=${season.market_season}&focus_sectors=${encodeURIComponent(focusSectors.join(','))}&limit=8`
    );

    const analyzerAvailable =
      stage.available === true ||
      sectorsRaw.available === true ||
      scanRaw.available === true ||
      breadth.available === true;

    return {
      market,
      us_date: usDate,
      season,
      focus_sectors: focusSectors,
      sectors,
      candidates: parseCandidateList(scanRaw.candidates),
      portfolio: parsePortfolioSummary(portfolioRaw, accountId),
      latest_plan: latest.plan,
      latest_logs: latest.logs,
      analyzer_available: analyzerAvailable,
    };
  }

  async runWeeklyReview(policy: ModelPolicy = 'auto', days = 14): Promise<WeeklyReviewResponse> {
    const [journal, accuracy, performance, latest] = await Promise.all([
      this.getTool(`/api/tools/swing/journal/trades?days=${days}`),
      this.getTool('/api/tools/swing/journal/agent-accuracy?days=30'),
      this.getTool('/api/tools/swing/history/performance?days=30'),
      this.storage.getLatestPlan(),
    ]);

    const fallbackSeason: SwingSeasonSummary = latest.plan
      ? {
          market_season: latest.plan.market_season,
          ko_label: SEASON_META[latest.plan.market_season].koLabel,
          emoji: SEASON_META[latest.plan.market_season].emoji,
          confidence: latest.plan.season_confidence,
          exposure_min_pct: SEASON_META[latest.plan.market_season].exposureMinPct,
          exposure_max_pct: SEASON_META[latest.plan.market_season].exposureMaxPct,
          distribution_days_25d: null,
          breadth_above_ma50_pct: null,
          vix: null,
          spy_stage: null,
          reasons: latest.plan.summary_3lines,
        }
      : {
          market_season: 'THAW',
          ko_label: SEASON_META.THAW.koLabel,
          emoji: SEASON_META.THAW.emoji,
          confidence: 0.65,
          exposure_min_pct: 20,
          exposure_max_pct: 50,
          distribution_days_25d: null,
          breadth_above_ma50_pct: null,
          vix: null,
          spy_stage: null,
          reasons: ['최근 저장된 플랜이 없어 기본 해빙기 기준으로 복기해요.'],
        };

    const { step } = await this.evaluateSpecialist({
      species: 'beaver',
      symbol: 'PORTFOLIO',
      market: latest.plan?.market ?? 'US',
      seasonSummary: fallbackSeason,
      toolData: { journal, accuracy, performance },
      priorNotes: latest.plan?.summary_3lines ?? [],
      policy,
      skipDeepseek: false,
    });

    return {
      plan_id: latest.plan?.plan_id ?? null,
      days,
      step,
      journal,
      accuracy,
      performance,
    };
  }

  streamDeliberation(req: SwingDeliberationRequest): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    const market: 'US' | 'KR' = req.market === 'KR' ? 'KR' : 'US';
    const mode = req.mode === 'LIVE' ? 'LIVE' : 'SHADOW';
    const policy: ModelPolicy = req.policy ?? 'auto';
    const profile = req.profile;
    const rawQuery = (req.query ?? '').trim();
    const isAutoQuery = !rawQuery || rawQuery.toUpperCase() === 'AUTO';
    const accountId = req.accountId ?? 'default';
    const includeWeeklyReview = req.includeWeeklyReview === true;
    const totalExpected = includeWeeklyReview
      ? SWING_SPECIALISTS.length
      : SWING_SPECIALISTS.length - 1;

    return new ReadableStream<Uint8Array>({
      start: async (controller) => {
        const emit = (event: SwingEvent) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        };

        try {
          const usDate = getUsTradingDateIso();
          const planId = `swing-${usDate}-${crypto.randomUUID().slice(0, 8)}`;
          let skipDeepseek = false;
          // 이번 심의 세션에서 한 번이라도 실패한 모델은 이후 호출에서 제외한다.
          const skipModels = new Set<string>();
          const rememberFailedModels = (models: string[]) => {
            for (const model of models) skipModels.add(model);
          };
          const logs: SwingStepEvent[] = [];
          const priorNotes: string[] = [];

          // 1) Desk A 데이터 6종 병렬 수집 및 예비 계절 판정
          const [
            stage,
            distribution,
            breadth,
            macro,
            calendar,
            sentiment,
            sectorsTool,
            portfolioRaw,
          ] = await Promise.all([
            this.getTool(`/api/tools/swing/market/stage?market=${market}`),
            this.getTool(`/api/tools/swing/market/distribution?market=${market}`),
            this.getTool(`/api/tools/swing/market/breadth?market=${market}`),
            this.getTool('/api/tools/swing/market/macro'),
            this.getTool('/api/tools/swing/market/calendar?days=10'),
            this.getTool(`/api/tools/swing/market/sentiment?market=${market}`),
            this.getTool(`/api/tools/swing/sectors?market=${market}`),
            this.getTool(
              `/api/tools/swing/portfolio/state?account_id=${encodeURIComponent(accountId)}`
            ),
          ]);

          const seasonSummary = deriveSeasonSummary({
            stage,
            distribution,
            breadth,
            macro,
            calendar,
            sentiment,
          });
          const portfolio = parsePortfolioSummary(portfolioRaw, accountId);

          // 2) Desk B 대상 종목/후보 먼저 확정 (meta 이벤트에 targetSymbol 명시 위함)
          const rawSectors = Array.isArray(sectorsTool.sectors) ? sectorsTool.sectors : [];
          const defaultFocus = rawSectors
            .slice(0, 3)
            .map((s) => pickString(asRecord(s), 'etf') ?? '')
            .filter(Boolean);

          const [resolvedQuery, scanTool] = await Promise.all([
            isAutoQuery
              ? Promise.resolve<Record<string, unknown>>({})
              : this.getTool(`/api/tools/stock/resolve?q=${encodeURIComponent(rawQuery)}`),
            this.getTool(
              `/api/tools/swing/scan?market=${market}&season=${seasonSummary.market_season}&focus_sectors=${encodeURIComponent(defaultFocus.join(','))}&limit=12`
            ),
          ]);

          const candidates = parseCandidateList(scanTool.candidates);
          const resolvedSymbol = !isAutoQuery
            ? (pickString(resolvedQuery, 'symbol') ?? rawQuery.toUpperCase())
            : '';
          const fallbackSymbol = market === 'US' ? 'NVDA' : '005930';
          const targetSymbol = resolvedSymbol || candidates[0]?.symbol || fallbackSymbol;
          const targetSector =
            candidates.find((c) => c.symbol === targetSymbol)?.sector ?? 'Technology';

          emit({
            type: 'meta',
            plan_id: planId,
            market,
            query: rawQuery || 'AUTO',
            targetSymbol,
            mode,
            policy,
            total: totalExpected,
            us_date: usDate,
          });
          emit({ type: 'season', data: seasonSummary });

          // 3) Desk A (1~5)를 한 번의 LLM 호출로 심의하고 순서대로 송출
          const deskASpecies = ['owl', 'polar-bear', 'deer', 'panda', 'frog'];
          const deskA = await this.evaluateDesk({
            species: deskASpecies,
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolDataBySpecies: {
              owl: stage,
              'polar-bear': distribution,
              deer: breadth,
              panda: { ...macro, ...calendar },
              frog: sentiment,
            },
            priorNotes,
            policy,
            profile,
            skipModels,
          });
          rememberFailedModels(deskA.failedModels);
          if (deskA.degraded) skipDeepseek = true;
          for (const step of deskA.steps) {
            logs.push(step);
            priorNotes.push(`${step.animal}: ${step.handoffNote}`);
            emit(step);
          }

          // 4) Desk B (6 토끼 -> 7 강아지)
          const rabbitRes = await this.evaluateSpecialist({
            species: 'rabbit',
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolData: sectorsTool,
            focusSectors: defaultFocus,
            priorNotes,
            policy,
            profile,
            skipDeepseek,
            skipModels,
          });
          rememberFailedModels(rabbitRes.failedModels);
          if (rabbitRes.usedDeepseekFailed) skipDeepseek = true;
          logs.push(rabbitRes.step);
          priorNotes.push(`토끼: ${rabbitRes.step.handoffNote}`);
          emit(rabbitRes.step);

          const focusFromRabbit = Array.isArray(rabbitRes.step.result.focus_sectors)
            ? rabbitRes.step.result.focus_sectors.map((s) => String(s)).filter(Boolean)
            : defaultFocus;

          const dogRes = await this.evaluateSpecialist({
            species: 'dog',
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolData: { ...scanTool, focus_sectors: focusFromRabbit, target_symbol: targetSymbol },
            focusSectors: focusFromRabbit,
            priorNotes,
            policy,
            profile,
            skipDeepseek,
            skipModels,
            targetSymbolInEvent: targetSymbol,
          });
          rememberFailedModels(dogRes.failedModels);
          if (dogRes.usedDeepseekFailed) skipDeepseek = true;

          const taggedCandidates = candidates.map((c) => ({
            ...c,
            selected: c.symbol === targetSymbol,
          }));
          emit({
            type: 'candidates',
            market,
            season: seasonSummary.market_season,
            watchlist_only:
              seasonSummary.market_season === 'ICE_AGE' || scanTool.watchlist_only === true,
            focus_sectors: focusFromRabbit,
            targetSymbol,
            candidates: taggedCandidates,
          });
          logs.push(dogRes.step);
          priorNotes.push(`강아지: ${dogRes.step.handoffNote}`);
          emit(dogRes.step);

          // 5) Desk C (8~13) 데이터 병렬 조회 후 6마리 배치 평가
          const encSym = encodeURIComponent(targetSymbol);
          const [
            patternsTool,
            maTool,
            levelsTool,
            volumeTool,
            fundamentalTool,
            guruTool,
            eventsTool,
          ] = await Promise.all([
            this.getTool(`/api/tools/swing/stock/${encSym}/patterns`),
            this.getTool(`/api/tools/swing/stock/${encSym}/ma-candles`),
            this.getTool(`/api/tools/swing/stock/${encSym}/levels`),
            this.getTool(`/api/tools/swing/stock/${encSym}/volume`),
            this.getTool(`/api/tools/swing/stock/${encSym}/fundamentals`),
            this.getTool(`/api/tools/swing/stock/${encSym}/guru`),
            this.getTool(`/api/tools/swing/stock/${encSym}/events`),
          ]);

          const deskCSpecies = ['cat', 'raccoon', 'squirrel', 'fox', 'bear', 'koala'];
          const deskC = await this.evaluateDesk({
            species: deskCSpecies,
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolDataBySpecies: {
              cat: patternsTool,
              raccoon: maTool,
              squirrel: levelsTool,
              fox: volumeTool,
              bear: { fundamental: fundamentalTool, guru: guruTool },
              koala: eventsTool,
            },
            priorNotes,
            policy,
            profile,
            skipModels,
            targetSymbols: Object.fromEntries(deskCSpecies.map((s) => [s, targetSymbol])),
          });
          rememberFailedModels(deskC.failedModels);
          if (deskC.degraded) skipDeepseek = true;
          for (const step of deskC.steps) {
            logs.push(step);
            priorNotes.push(`${step.animal}: ${step.handoffNote}`);
            emit(step);
          }

          // 6) Desk D (14 고슴도치 -> 15 거북이 -> 16 코끼리 순차)
          const entryPrice =
            pickNumber(levelsTool, 'last_close') ??
            pickNumber(patternsTool, 'pivot_price') ??
            pickNumber(maTool, 'close') ??
            candidates.find((c) => c.symbol === targetSymbol)?.close ??
            100;

          const hedgehogTool = await this.postTool('/api/tools/swing/calc/risk-reward', {
            symbol: targetSymbol,
            entry_price: entryPrice,
            pivot_price: pickNumber(patternsTool, 'pivot_price'),
            supports: Array.isArray(levelsTool.supports) ? levelsTool.supports : [],
            resistances: Array.isArray(levelsTool.resistances) ? levelsTool.resistances : [],
            atr_14: pickNumber(levelsTool, 'atr_14'),
          });

          const hedgehogRes = await this.evaluateSpecialist({
            species: 'hedgehog',
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolData: hedgehogTool,
            priorNotes,
            policy,
            profile,
            skipDeepseek,
            skipModels,
            targetSymbolInEvent: targetSymbol,
          });
          rememberFailedModels(hedgehogRes.failedModels);
          if (hedgehogRes.usedDeepseekFailed) skipDeepseek = true;
          logs.push(hedgehogRes.step);
          priorNotes.push(`고슴도치: ${hedgehogRes.step.handoffNote}`);
          emit(hedgehogRes.step);

          const stopLossPct = pickNumber(hedgehogTool, 'stop_loss_pct') ?? 6;
          const natr14 = pickNumber(levelsTool, 'natr_14') ?? 3;
          const sizingTool = await this.postTool('/api/tools/swing/calc/sizing', {
            equity_usd: portfolio.total_equity_usd || 10000,
            season: seasonSummary.market_season,
            target_exposure_pct: round2(
              (seasonSummary.exposure_min_pct + seasonSummary.exposure_max_pct) / 2
            ),
            candidates: [
              {
                symbol: targetSymbol,
                sector: targetSector,
                entry_price: entryPrice,
                stop_loss_pct: stopLossPct,
                natr_14: natr14,
              },
            ],
            holdings: portfolio.holdings,
          });

          const turtleRes = await this.evaluateSpecialist({
            species: 'turtle',
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolData: { portfolio, sizing: sizingTool },
            priorNotes,
            policy,
            profile,
            skipDeepseek,
            skipModels,
            targetSymbolInEvent: targetSymbol,
          });
          rememberFailedModels(turtleRes.failedModels);
          if (turtleRes.usedDeepseekFailed) skipDeepseek = true;
          logs.push(turtleRes.step);
          priorNotes.push(`거북이: ${turtleRes.step.handoffNote}`);
          emit(turtleRes.step);

          const firstHolding = portfolio.holdings[0];
          const holdingHealthTool = firstHolding
            ? await this.getTool(
                `/api/tools/swing/holding/${encodeURIComponent(firstHolding.symbol)}/health?entry_price=${firstHolding.avg_price}&entry_date=${encodeURIComponent(firstHolding.entry_date)}`
              )
            : {};

          const elephantRes = await this.evaluateSpecialist({
            species: 'elephant',
            symbol: firstHolding?.symbol ?? targetSymbol,
            market,
            seasonSummary,
            toolData: { portfolio, health: holdingHealthTool },
            priorNotes,
            policy,
            profile,
            skipDeepseek,
            skipModels,
            ...(firstHolding ? { targetSymbolInEvent: firstHolding.symbol } : {}),
          });
          rememberFailedModels(elephantRes.failedModels);
          if (elephantRes.usedDeepseekFailed) skipDeepseek = true;
          logs.push(elephantRes.step);
          priorNotes.push(`코끼리: ${elephantRes.step.handoffNote}`);
          emit(elephantRes.step);

          // 7) Desk E (17 독수리 -> 18 펭귄 -> 선택 19 비버)
          const [decisionsHist, perfHist] = await Promise.all([
            this.getTool('/api/tools/swing/history/decisions?days=10'),
            this.getTool('/api/tools/swing/history/performance?days=30'),
          ]);
          const eagleRes = await this.evaluateSpecialist({
            species: 'eagle',
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolData: { decisions: decisionsHist, performance: perfHist },
            priorNotes,
            policy,
            profile,
            skipDeepseek,
            skipModels,
            targetSymbolInEvent: targetSymbol,
          });
          rememberFailedModels(eagleRes.failedModels);
          if (eagleRes.usedDeepseekFailed) skipDeepseek = true;
          logs.push(eagleRes.step);
          priorNotes.push(`독수리: ${eagleRes.step.handoffNote}`);
          emit(eagleRes.step);

          const penguinRes = await this.evaluateSpecialist({
            species: 'penguin',
            symbol: targetSymbol,
            market,
            seasonSummary,
            toolData: {
              season: seasonSummary,
              targetSymbol,
              hedgehog: hedgehogTool,
              sizing: sizingTool,
              events: eventsTool,
              eagle: eagleRes.step.result,
            },
            priorNotes,
            policy,
            profile,
            skipDeepseek,
            skipModels,
            targetSymbolInEvent: targetSymbol,
          });
          rememberFailedModels(penguinRes.failedModels);
          logs.push(penguinRes.step);
          emit(penguinRes.step);

          if (includeWeeklyReview) {
            const [journal, accuracy] = await Promise.all([
              this.getTool('/api/tools/swing/journal/trades?days=14'),
              this.getTool('/api/tools/swing/journal/agent-accuracy?days=30'),
            ]);
            const beaverRes = await this.evaluateSpecialist({
              species: 'beaver',
              symbol: targetSymbol,
              market,
              seasonSummary,
              toolData: { journal, accuracy, performance: perfHist },
              priorNotes,
              policy,
              profile,
              skipDeepseek,
              skipModels,
            });
            rememberFailedModels(beaverRes.failedModels);
            logs.push(beaverRes.step);
            emit(beaverRes.step);
          }

          const plan = assembleSwingPlan({
            planId,
            usDate,
            market,
            mode,
            seasonSummary,
            targetSymbol,
            targetSector,
            penguinResult: penguinRes.step.result,
            candidates: taggedCandidates,
            levelsTool,
            patternsTool,
            eventsTool,
            hedgehogTool,
            sizingTool,
            holdings: portfolio.holdings,
            holdingHealthTool,
          });

          await this.storage.saveDeliberation(plan, logs);
          emit({ type: 'plan', plan });
          emit({
            type: 'done',
            plan_id: plan.plan_id,
            market_season: plan.market_season,
            summary: plan.summary_3lines[0] ?? '위원회 심의를 완료했어요.',
            steps: logs.length,
          });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } catch (error) {
          emit({
            type: 'error',
            message: error instanceof Error ? error.message : '스윙 심의 중 오류가 발생했어요.',
          });
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        } finally {
          controller.close();
        }
      },
    });
  }
}
