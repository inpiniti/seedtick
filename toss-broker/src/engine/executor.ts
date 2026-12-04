// engine/executor.ts - SwingPlan 소비 → 리스크 헌법 검증 → 매도/매수 집행 → 로그 업로드

import { evaluateConstitution } from '../risk/constitution.ts';
import type { SupabaseSync } from '../storage/supabaseSync.ts';
import { getUsDateFromDt } from '../toss/marketCalendar.ts';
import type { TossClient } from '../toss/tossClient.ts';
import type {
  ConstitutionDecision,
  ExecutionMode,
  ExecutionRecord,
  PortfolioHolding,
  PortfolioSnapshot,
  SwingPlan,
} from '../types.ts';
import type { ShadowLedger } from './shadowLedger.ts';

export interface ExecutorOptions {
  mode: ExecutionMode;
  accountId: string;
  liveCapitalCapPct: number;
  killSwitch: boolean;
  tossClient: TossClient;
  supabaseSync: SupabaseSync;
  shadowLedger: ShadowLedger;
  sellToBuyDelayMs?: number;
  discordWebhookUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface ExecutePlanResult {
  dryRun: boolean;
  planId: string;
  mode: ExecutionMode;
  decision: ConstitutionDecision;
  executions: ExecutionRecord[];
}

export class SwingExecutor {
  private readonly tossClient: TossClient;
  private readonly supabaseSync: SupabaseSync;
  private readonly shadowLedger: ShadowLedger;
  private readonly sellToBuyDelayMs: number;
  private readonly discordWebhookUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly accountId: string;
  private readonly liveCapitalCapPct: number;

  private mode: ExecutionMode;
  private killSwitch: boolean;
  private lastPortfolio: PortfolioSnapshot | null = null;
  private activeStops: Record<string, number> = {};

  constructor(options: ExecutorOptions) {
    this.mode = options.mode;
    this.accountId = options.accountId;
    this.liveCapitalCapPct = options.liveCapitalCapPct;
    this.killSwitch = options.killSwitch;
    this.tossClient = options.tossClient;
    this.supabaseSync = options.supabaseSync;
    this.shadowLedger = options.shadowLedger;
    this.sellToBuyDelayMs = options.sellToBuyDelayMs ?? 3000;
    this.discordWebhookUrl = options.discordWebhookUrl ?? '';
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  getMode(): ExecutionMode {
    return this.mode;
  }

  isKillSwitchEnabled(): boolean {
    return this.killSwitch;
  }

  setKillSwitch(enabled: boolean): void {
    this.killSwitch = enabled;
    console.warn(`[Executor] 킬 스위치 상태 변경: ${enabled ? 'ENABLED' : 'DISABLED'}`);
  }

  getActiveStops(): Record<string, number> {
    return { ...this.activeStops };
  }

  getLastPortfolio(): PortfolioSnapshot | null {
    return this.lastPortfolio;
  }

  async notifyDiscord(title: string, body: string): Promise<void> {
    if (!this.discordWebhookUrl) return;
    try {
      await this.fetchImpl(this.discordWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: `**[toss-broker] ${title}**\n${body}` }),
      });
    } catch (error) {
      console.warn('[Executor] Discord 알림 전송 실패:', error);
    }
  }

  async fetchLivePricesSafe(symbols: string[]): Promise<Record<string, number>> {
    if (symbols.length === 0) return {};
    try {
      return await this.tossClient.getPrices(symbols);
    } catch (error) {
      console.warn('[Executor] 실시간 시세 조회 실패 (보유/계획 가격 폴백 사용):', error);
      return {};
    }
  }

  async syncPortfolioSnapshot(extraSymbols: string[] = []): Promise<PortfolioSnapshot> {
    const now = new Date();
    if (this.mode === 'SHADOW') {
      const existingSnapshot = this.shadowLedger.buildSnapshot();
      const syms = [
        ...new Set([
          ...existingSnapshot.holdings.map((h) => h.symbol),
          ...extraSymbols.map((s) => s.toUpperCase()),
        ]),
      ];
      const livePrices = await this.fetchLivePricesSafe(syms);
      let fxRate: number | undefined;
      try {
        fxRate = await this.tossClient.getExchangeRate();
      } catch {
        fxRate = undefined;
      }
      const snapshot = this.shadowLedger.buildSnapshot(livePrices, fxRate, now);
      this.lastPortfolio = snapshot;
      await this.supabaseSync.savePortfolioSnapshot(snapshot);
      return snapshot;
    }

    // LIVE 모드: 토스 실계좌 잔고·예수금·환율 조회
    const [rawHoldings, cashUsd, cashKrw, fxRate] = await Promise.all([
      this.tossClient.getHoldings(),
      this.tossClient.getBuyingPower('USD'),
      this.tossClient.getBuyingPower('KRW').catch(() => 0),
      this.tossClient.getExchangeRate().catch(() => 1350),
    ]);

    const syms = [
      ...new Set([
        ...rawHoldings.map((h) => h.symbol),
        ...extraSymbols.map((s) => s.toUpperCase()),
      ]),
    ];
    const prices = await this.fetchLivePricesSafe(syms);
    const prevSnapshot = await this.supabaseSync.fetchLatestPortfolioSnapshot(
      this.accountId,
      'LIVE'
    );
    const prevMap = new Map<string, PortfolioHolding>(
      (prevSnapshot?.holdings ?? []).map((h) => [h.symbol.toUpperCase(), h])
    );

    let holdingsUsd = 0;
    const preHoldings = rawHoldings.map((h) => {
      const lastPrice = prices[h.symbol] ?? h.currentPrice ?? h.avgPrice;
      const marketValue = h.evalAmountUsd ?? h.quantity * lastPrice;
      holdingsUsd += marketValue;
      return { raw: h, lastPrice, marketValue };
    });

    const totalEquityUsd = Number((cashUsd + holdingsUsd).toFixed(2));
    const holdings: PortfolioHolding[] = preHoldings.map(({ raw, lastPrice, marketValue }) => {
      const prev = prevMap.get(raw.symbol);
      const pnlPct =
        raw.avgPrice > 0
          ? Number((((lastPrice - raw.avgPrice) / raw.avgPrice) * 100).toFixed(2))
          : 0;
      const weightPct =
        totalEquityUsd > 0 ? Number(((marketValue / totalEquityUsd) * 100).toFixed(2)) : 0;
      return {
        symbol: raw.symbol,
        sector: raw.sector ?? prev?.sector ?? 'Other',
        qty: raw.quantity,
        avg_price: raw.avgPrice,
        last_price: lastPrice,
        pnl_pct: pnlPct,
        weight_pct: weightPct,
        entry_date: prev?.entry_date ?? getUsDateFromDt(now),
        holding_days: prev?.holding_days ?? 0,
        active_stop_price: this.activeStops[raw.symbol] ?? prev?.active_stop_price ?? null,
      };
    });

    const snapshot: PortfolioSnapshot = {
      account_id: this.accountId,
      mode: 'LIVE',
      synced_at: now.toISOString(),
      total_equity_usd: totalEquityUsd,
      total_equity_krw: Math.round(totalEquityUsd * fxRate),
      cash_usd: Number(cashUsd.toFixed(2)),
      cash_krw: Math.round(cashKrw),
      fx_rate: fxRate,
      exposure_pct:
        totalEquityUsd > 0 ? Number(((holdingsUsd / totalEquityUsd) * 100).toFixed(2)) : 0,
      holdings,
      daily_start_equity_usd: prevSnapshot?.total_equity_usd ?? totalEquityUsd,
    };
    this.lastPortfolio = snapshot;
    await this.supabaseSync.savePortfolioSnapshot(snapshot);
    return snapshot;
  }

  async executePlan(
    planInput?: SwingPlan | null,
    options: { dryRun?: boolean; planId?: string; now?: Date } = {}
  ): Promise<ExecutePlanResult> {
    const dryRun = options.dryRun ?? true;
    const now = options.now ?? new Date();

    const plan =
      planInput ??
      (options.planId
        ? await this.supabaseSync.fetchPlanById(options.planId)
        : await this.supabaseSync.fetchLatestPendingPlan(this.mode));

    if (!plan) {
      throw new Error('실행 가능한 PENDING 상태의 SwingPlan이 없습니다.');
    }

    const planSymbols = plan.orders.map((o) => o.symbol.toUpperCase());
    const portfolio = await this.syncPortfolioSnapshot(planSymbols);
    const allSymbols = [...new Set([...portfolio.holdings.map((h) => h.symbol), ...planSymbols])];
    const livePrices = await this.fetchLivePricesSafe(allSymbols);

    // LIVE 모드에서는 미체결 주문 키도 조회해 중복 발주 방지
    const existingIds = new Set<string>([
      ...(await this.supabaseSync.fetchExistingClientOrderIds()),
      ...this.shadowLedger.getExistingClientOrderIds(),
    ]);
    const openOrderClientIds = new Set<string>();
    if (this.mode === 'LIVE') {
      try {
        const openOrders = await this.tossClient.getOpenOrders();
        for (const o of openOrders) {
          if (typeof o.clientOrderId === 'string' && o.clientOrderId) {
            openOrderClientIds.add(o.clientOrderId);
          }
        }
      } catch (error) {
        console.warn('[Executor] 미체결 주문 조회 실패:', error);
      }
    }

    const recentSeasons = await this.supabaseSync.fetchRecentSeasons(5);
    const previousSeason = recentSeasons[0]?.market_season ?? null;

    const decision = evaluateConstitution({
      plan: { ...plan, mode: this.mode },
      portfolio,
      livePrices,
      now,
      previousSeason,
      recentSeasons: recentSeasons.slice(1),
      existingClientOrderIds: existingIds,
      openOrderClientIds,
      killSwitch: this.killSwitch,
      liveCapitalCapPct: this.liveCapitalCapPct,
    });

    if (!decision.accepted) {
      if (!dryRun) {
        await this.supabaseSync.updatePlanStatus(plan.plan_id, 'REJECTED', decision.rejectReason);
      }
      return {
        dryRun,
        planId: plan.plan_id,
        mode: this.mode,
        decision,
        executions: [],
      };
    }

    if (dryRun) {
      return {
        dryRun: true,
        planId: plan.plan_id,
        mode: this.mode,
        decision,
        executions: [],
      };
    }

    // 손절선 갱신
    for (const [sym, stopPx] of Object.entries(decision.updatedStops)) {
      this.activeStops[sym] = stopPx;
      if (this.mode === 'SHADOW') {
        this.shadowLedger.updateStopPrice(sym, stopPx);
      }
    }

    const executions: ExecutionRecord[] = [];
    const sellOrders = decision.approvedOrders.filter((o) => o.side === 'SELL');
    const buyOrders = decision.approvedOrders.filter((o) => o.side === 'BUY');
    const usDate = plan.us_date || getUsDateFromDt(now);

    for (const order of sellOrders) {
      const rec = await this.executeSingleSell(
        plan.plan_id,
        usDate,
        order,
        portfolio,
        livePrices,
        now
      );
      if (rec) {
        executions.push(rec);
        await this.supabaseSync.saveExecution(rec);
      }
    }

    if (sellOrders.length > 0 && buyOrders.length > 0 && this.sellToBuyDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.sellToBuyDelayMs));
    }

    for (const order of buyOrders) {
      const rec = await this.executeSingleBuy(plan.plan_id, usDate, order, livePrices, now);
      if (rec) {
        executions.push(rec);
        await this.supabaseSync.saveExecution(rec);
      }
    }

    await this.supabaseSync.updatePlanStatus(plan.plan_id, 'CONSUMED');
    await this.syncPortfolioSnapshot();

    if (decision.skippedOrders.some((v) => v.rule === 'R10')) {
      await this.notifyDiscord('R10 비상 차단 발동', `plan=${plan.plan_id} 신규 매수 차단됨`);
    }

    return {
      dryRun: false,
      planId: plan.plan_id,
      mode: this.mode,
      decision,
      executions,
    };
  }

  private async executeSingleSell(
    planId: string,
    usDate: string,
    order: ConstitutionDecision['approvedOrders'][number],
    portfolio: PortfolioSnapshot,
    livePrices: Record<string, number>,
    now: Date
  ): Promise<ExecutionRecord | null> {
    const holding = portfolio.holdings.find((h) => h.symbol === order.symbol);
    const refPrice = livePrices[order.symbol] ?? holding?.last_price ?? holding?.avg_price ?? 0;

    if (this.mode === 'SHADOW') {
      return this.shadowLedger.applySell({
        planId,
        usDate,
        symbol: order.symbol,
        sellRatio: order.sellQuantityRatio ?? 1.0,
        fillPrice: refPrice,
        action: order.action,
        clientOrderId: order.clientOrderId,
        reason: order.reason,
        now,
      });
    }

    const sellableStr = await this.tossClient.getSellableQuantity(order.symbol);
    const sellableQty = Number(sellableStr);
    if (!Number.isFinite(sellableQty) || sellableQty <= 0) return null;

    const ratio = order.sellQuantityRatio ?? 1.0;
    const qtyToSell = ratio >= 0.999 ? sellableStr : (sellableQty * ratio).toFixed(6);
    const res = await this.tossClient.placeFractionalSell(
      order.symbol,
      qtyToSell,
      order.clientOrderId
    );
    return {
      plan_id: planId,
      us_date: usDate,
      mode: 'LIVE',
      symbol: order.symbol,
      side: 'SELL',
      action: order.action,
      requested_usd: order.requestedUsd,
      filled_qty: res.filledQty || Number(qtyToSell),
      filled_price: res.filledPrice || refPrice,
      order_id: res.orderId,
      client_order_id: res.clientOrderId,
      reason: order.reason,
      executed_at: now.toISOString(),
    };
  }

  private async executeSingleBuy(
    planId: string,
    usDate: string,
    order: ConstitutionDecision['approvedOrders'][number],
    livePrices: Record<string, number>,
    now: Date
  ): Promise<ExecutionRecord | null> {
    const refPrice = livePrices[order.symbol] ?? 0;
    if (this.mode === 'SHADOW') {
      if (refPrice <= 0) return null;
      return this.shadowLedger.applyBuy({
        planId,
        usDate,
        symbol: order.symbol,
        sector: order.sector,
        usdAmount: order.requestedUsd,
        fillPrice: refPrice,
        stopPrice: order.effectiveStopPrice,
        action: order.action === 'PYRAMID_ADD' ? 'PYRAMID_ADD' : 'NEW_BUY',
        clientOrderId: order.clientOrderId,
        reason: order.reason,
        now,
      });
    }

    const res = await this.tossClient.placeFractionalBuy(
      order.symbol,
      order.requestedUsd,
      order.clientOrderId
    );
    return {
      plan_id: planId,
      us_date: usDate,
      mode: 'LIVE',
      symbol: order.symbol,
      side: 'BUY',
      action: order.action,
      requested_usd: order.requestedUsd,
      filled_qty: res.filledQty,
      filled_price: res.filledPrice || refPrice,
      order_id: res.orderId,
      client_order_id: res.clientOrderId,
      reason: order.reason,
      executed_at: now.toISOString(),
    };
  }
}
