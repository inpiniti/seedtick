// engine/stopMonitor.ts - 장중 30초 간격 손절 감시 루프 (LLM 0%, 100% 결정론)

import { buildClientOrderId, enforceHardStopFloor } from '../risk/constitution.ts';
import type { SupabaseSync } from '../storage/supabaseSync.ts';
import { getUsDateFromDt, isInRegularSession } from '../toss/marketCalendar.ts';
import type { TossClient } from '../toss/tossClient.ts';
import type { ExecutionMode, ExecutionRecord, UsSessionDetails } from '../types.ts';
import type { SwingExecutor } from './executor.ts';
import type { ShadowLedger } from './shadowLedger.ts';

export interface StopTriggerResult {
  symbol: string;
  triggerPrice: number;
  stopPrice: number;
  execution: ExecutionRecord | null;
}

export class StopMonitor {
  private readonly mode: ExecutionMode;
  private readonly tossClient: TossClient;
  private readonly supabaseSync: SupabaseSync;
  private readonly shadowLedger: ShadowLedger;
  private readonly executor: SwingExecutor;
  private readonly requireRegularSession: boolean;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sessionCache: { usDate: string; session: UsSessionDetails | null } | null = null;

  constructor(params: {
    mode: ExecutionMode;
    tossClient: TossClient;
    supabaseSync: SupabaseSync;
    shadowLedger: ShadowLedger;
    executor: SwingExecutor;
    requireRegularSession?: boolean;
  }) {
    this.mode = params.mode;
    this.tossClient = params.tossClient;
    this.supabaseSync = params.supabaseSync;
    this.shadowLedger = params.shadowLedger;
    this.executor = params.executor;
    this.requireRegularSession = params.requireRegularSession ?? true;
  }

  async checkOnce(now: Date = new Date()): Promise<StopTriggerResult[]> {
    // 장외에는 토스 API를 호출하지 않는다 (정규장 30초 감시만 허용).
    if (this.requireRegularSession) {
      const usDate = getUsDateFromDt(now);
      if (this.sessionCache?.usDate !== usDate) {
        this.sessionCache = { usDate, session: await this.tossClient.getUsCalendar(usDate) };
      }
      if (!isInRegularSession(this.sessionCache.session, now)) return [];
    }

    const portfolio = await this.executor.syncPortfolioSnapshot();
    if (portfolio.holdings.length === 0) return [];

    const symbols = portfolio.holdings.map((h) => h.symbol);
    const livePrices = await this.executor.fetchLivePricesSafe(symbols);
    const usDate = getUsDateFromDt(now);
    const activeStops = this.executor.getActiveStops();
    const triggered: StopTriggerResult[] = [];

    for (const holding of portfolio.holdings) {
      const currentPrice = livePrices[holding.symbol] ?? holding.last_price;
      if (!Number.isFinite(currentPrice) || currentPrice <= 0) continue;

      const configuredStop = activeStops[holding.symbol] ?? holding.active_stop_price ?? 0;
      const effectiveStop = enforceHardStopFloor(configuredStop, holding.avg_price);
      if (currentPrice > effectiveStop) continue;

      const clientOrderId = buildClientOrderId(`stop-${usDate}`, holding.symbol, 'SELL');
      const reason = `장중 손절 발동: 현재가 $${currentPrice.toFixed(2)} <= 손절선 $${effectiveStop.toFixed(2)}`;

      let execution: ExecutionRecord | null = null;
      if (this.mode === 'SHADOW') {
        execution = this.shadowLedger.applySell({
          planId: null,
          usDate,
          symbol: holding.symbol,
          sellRatio: 1.0,
          fillPrice: currentPrice,
          action: 'STOP_LOSS',
          clientOrderId,
          reason,
          now,
        });
      } else {
        const sellable = await this.tossClient.getSellableQuantity(holding.symbol);
        if (Number(sellable) > 0) {
          const res = await this.tossClient.placeFractionalSell(
            holding.symbol,
            sellable,
            clientOrderId
          );
          execution = {
            plan_id: null,
            us_date: usDate,
            mode: 'LIVE',
            symbol: holding.symbol,
            side: 'SELL',
            action: 'STOP_LOSS',
            requested_usd: Number((Number(sellable) * currentPrice).toFixed(2)),
            filled_qty: res.filledQty || Number(sellable),
            filled_price: res.filledPrice || currentPrice,
            order_id: res.orderId,
            client_order_id: res.clientOrderId,
            reason,
            executed_at: now.toISOString(),
          };
        }
      }

      if (execution) {
        await this.supabaseSync.saveExecution(execution);
        await this.executor.notifyDiscord(`손절 청산 (${holding.symbol})`, reason);
      }

      triggered.push({
        symbol: holding.symbol,
        triggerPrice: currentPrice,
        stopPrice: effectiveStop,
        execution,
      });
    }

    return triggered;
  }

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.checkOnce().catch((error) => {
        console.error('[StopMonitor] 손절 감시 중 오류:', error);
      });
    }, intervalMs);
    console.info(`[StopMonitor] 장중 손절 감시 시작 (${intervalMs / 1000}초 간격)`);
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}
