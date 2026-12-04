// engine/shadowLedger.ts - SWING_MODE=SHADOW 가상 원장 (실제 시세 기반 체결·손절 추적)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  ExecutionAction,
  ExecutionRecord,
  PortfolioHolding,
  PortfolioSnapshot,
} from '../types.ts';

export interface ShadowPositionState {
  symbol: string;
  sector: string;
  qty: number;
  avgPrice: number;
  lastPrice: number;
  entryDate: string;
  activeStopPrice: number | null;
}

export interface ShadowLedgerState {
  accountId: string;
  cashUsd: number;
  fxRate: number;
  dailyStartEquityUsd: number;
  positions: Record<string, ShadowPositionState>;
  executions: ExecutionRecord[];
}

export interface ShadowLedgerOptions {
  accountId?: string;
  initialEquityUsd?: number;
  fxRate?: number;
  stateFilePath?: string | null;
}

function daysBetween(startIsoDate: string, endDate: Date): number {
  const startMs = Date.parse(startIsoDate);
  if (Number.isNaN(startMs)) return 0;
  return Math.max(0, Math.floor((endDate.getTime() - startMs) / 86_400_000));
}

export class ShadowLedger {
  private state: ShadowLedgerState;
  private readonly stateFilePath: string | null;

  constructor(options: ShadowLedgerOptions = {}) {
    this.stateFilePath =
      options.stateFilePath === undefined ? 'data/shadow_ledger.json' : options.stateFilePath;
    const initialCash = options.initialEquityUsd ?? 10_000;
    this.state = {
      accountId: options.accountId ?? 'default',
      cashUsd: initialCash,
      fxRate: options.fxRate ?? 1350,
      dailyStartEquityUsd: initialCash,
      positions: {},
      executions: [],
    };
    this.load();
  }

  private load(): void {
    if (!this.stateFilePath) return;
    try {
      const raw = readFileSync(this.stateFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<ShadowLedgerState>;
      if (typeof parsed.cashUsd === 'number') {
        this.state = {
          accountId: parsed.accountId ?? this.state.accountId,
          cashUsd: parsed.cashUsd,
          fxRate: parsed.fxRate ?? this.state.fxRate,
          dailyStartEquityUsd: parsed.dailyStartEquityUsd ?? parsed.cashUsd,
          positions: parsed.positions ?? {},
          executions: Array.isArray(parsed.executions) ? parsed.executions : [],
        };
      }
    } catch {
      // 최초 실행 시 초기 상태 유지
    }
  }

  private save(): void {
    if (!this.stateFilePath) return;
    try {
      mkdirSync(dirname(this.stateFilePath), { recursive: true });
      writeFileSync(this.stateFilePath, JSON.stringify(this.state, null, 2), 'utf-8');
    } catch (error) {
      console.warn('[ShadowLedger] 상태 저장 실패:', error);
    }
  }

  hasClientOrderId(clientOrderId: string): boolean {
    return this.state.executions.some((item) => item.client_order_id === clientOrderId);
  }

  getExistingClientOrderIds(): Set<string> {
    return new Set(this.state.executions.map((item) => item.client_order_id));
  }

  updateStopPrice(symbol: string, stopPrice: number): void {
    const pos = this.state.positions[symbol.toUpperCase()];
    if (!pos) return;
    pos.activeStopPrice = stopPrice;
    this.save();
  }

  applyBuy(params: {
    planId: string | null;
    usDate: string;
    symbol: string;
    sector: string;
    usdAmount: number;
    fillPrice: number;
    stopPrice: number;
    action: 'NEW_BUY' | 'PYRAMID_ADD';
    clientOrderId: string;
    reason: string;
    now?: Date;
  }): ExecutionRecord | null {
    const sym = params.symbol.toUpperCase();
    if (this.hasClientOrderId(params.clientOrderId)) return null;
    if (params.fillPrice <= 0 || params.usdAmount <= 0) return null;

    const spendUsd = Math.min(this.state.cashUsd, params.usdAmount);
    if (spendUsd < 1) return null;

    const qty = Number((spendUsd / params.fillPrice).toFixed(6));
    const existing = this.state.positions[sym];
    if (existing) {
      const totalQty = existing.qty + qty;
      const weightedCost = existing.avgPrice * existing.qty + params.fillPrice * qty;
      existing.avgPrice = Number((weightedCost / totalQty).toFixed(4));
      existing.qty = Number(totalQty.toFixed(6));
      existing.lastPrice = params.fillPrice;
      existing.activeStopPrice = params.stopPrice > 0 ? params.stopPrice : existing.activeStopPrice;
    } else {
      this.state.positions[sym] = {
        symbol: sym,
        sector: params.sector || 'Other',
        qty,
        avgPrice: params.fillPrice,
        lastPrice: params.fillPrice,
        entryDate: params.usDate,
        activeStopPrice: params.stopPrice > 0 ? params.stopPrice : null,
      };
    }

    this.state.cashUsd = Number((this.state.cashUsd - spendUsd).toFixed(2));
    const executedAt = (params.now ?? new Date()).toISOString();
    const record: ExecutionRecord = {
      plan_id: params.planId,
      us_date: params.usDate,
      mode: 'SHADOW',
      symbol: sym,
      side: 'BUY',
      action: params.action,
      requested_usd: Number(spendUsd.toFixed(2)),
      filled_qty: qty,
      filled_price: params.fillPrice,
      order_id: `shadow-${params.clientOrderId}`,
      client_order_id: params.clientOrderId,
      reason: params.reason,
      executed_at: executedAt,
    };
    this.state.executions.push(record);
    this.save();
    return record;
  }

  applySell(params: {
    planId: string | null;
    usDate: string;
    symbol: string;
    sellRatio: number;
    fillPrice: number;
    action: ExecutionAction;
    clientOrderId: string;
    reason: string;
    now?: Date;
  }): ExecutionRecord | null {
    const sym = params.symbol.toUpperCase();
    if (this.hasClientOrderId(params.clientOrderId)) return null;
    const existing = this.state.positions[sym];
    if (!existing || existing.qty <= 0 || params.fillPrice <= 0) return null;

    const ratio = Math.min(1, Math.max(0, params.sellRatio));
    const sellQty = ratio >= 0.999 ? existing.qty : Number((existing.qty * ratio).toFixed(6));
    const proceedsUsd = Number((sellQty * params.fillPrice).toFixed(2));

    this.state.cashUsd = Number((this.state.cashUsd + proceedsUsd).toFixed(2));
    const remainingQty = Number((existing.qty - sellQty).toFixed(6));
    if (remainingQty <= 0.000001) {
      delete this.state.positions[sym];
    } else {
      existing.qty = remainingQty;
      existing.lastPrice = params.fillPrice;
    }

    const executedAt = (params.now ?? new Date()).toISOString();
    const record: ExecutionRecord = {
      plan_id: params.planId,
      us_date: params.usDate,
      mode: 'SHADOW',
      symbol: sym,
      side: 'SELL',
      action: params.action,
      requested_usd: proceedsUsd,
      filled_qty: sellQty,
      filled_price: params.fillPrice,
      order_id: `shadow-${params.clientOrderId}`,
      client_order_id: params.clientOrderId,
      reason: params.reason,
      executed_at: executedAt,
    };
    this.state.executions.push(record);
    this.save();
    return record;
  }

  buildSnapshot(
    livePrices: Record<string, number> = {},
    fxRate?: number,
    now: Date = new Date()
  ): PortfolioSnapshot {
    if (fxRate && fxRate > 0) {
      this.state.fxRate = fxRate;
    }

    let holdingsMarketUsd = 0;
    const rawItems: Array<{
      pos: ShadowPositionState;
      lastPrice: number;
      marketValue: number;
    }> = [];

    for (const pos of Object.values(this.state.positions)) {
      const px = livePrices[pos.symbol] ?? pos.lastPrice ?? pos.avgPrice;
      pos.lastPrice = px;
      const mv = pos.qty * px;
      holdingsMarketUsd += mv;
      rawItems.push({ pos, lastPrice: px, marketValue: mv });
    }

    const totalEquityUsd = Number((this.state.cashUsd + holdingsMarketUsd).toFixed(2));
    const totalEquityKrw = Math.round(totalEquityUsd * this.state.fxRate);
    const cashUsd = Number(this.state.cashUsd.toFixed(2));
    const cashKrw = Math.round(cashUsd * this.state.fxRate);

    const holdings: PortfolioHolding[] = rawItems.map(({ pos, lastPrice, marketValue }) => {
      const pnlPct =
        pos.avgPrice > 0
          ? Number((((lastPrice - pos.avgPrice) / pos.avgPrice) * 100).toFixed(2))
          : 0;
      const weightPct =
        totalEquityUsd > 0 ? Number(((marketValue / totalEquityUsd) * 100).toFixed(2)) : 0;
      return {
        symbol: pos.symbol,
        sector: pos.sector,
        qty: pos.qty,
        avg_price: pos.avgPrice,
        last_price: lastPrice,
        pnl_pct: pnlPct,
        weight_pct: weightPct,
        entry_date: pos.entryDate,
        holding_days: daysBetween(pos.entryDate, now),
        active_stop_price: pos.activeStopPrice,
      };
    });

    const exposurePct =
      totalEquityUsd > 0 ? Number(((holdingsMarketUsd / totalEquityUsd) * 100).toFixed(2)) : 0;

    return {
      account_id: this.state.accountId,
      mode: 'SHADOW',
      synced_at: now.toISOString(),
      total_equity_usd: totalEquityUsd,
      total_equity_krw: totalEquityKrw,
      cash_usd: cashUsd,
      cash_krw: cashKrw,
      fx_rate: this.state.fxRate,
      exposure_pct: exposurePct,
      holdings,
      daily_start_equity_usd: this.state.dailyStartEquityUsd,
    };
  }
}
