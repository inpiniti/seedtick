// toss/tossClient.ts - 토스증권 Open API 클라이언트 (laya-fine-tuning/toss_broker.py 이식)

import type { UsSessionDetails } from '../types.ts';
import type { TossAuthManager } from './authManager.ts';
import { parseSessionDetails } from './marketCalendar.ts';

export class TossApiError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly raw: string;

  constructor(statusCode: number, code: string, message: string, raw = '') {
    super(`HTTP ${statusCode} [${code}]: ${message}`);
    this.name = 'TossApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.raw = raw;
  }
}

export interface TossBrokerHoldingRaw {
  symbol: string;
  quantity: number;
  avgPrice: number;
  currentPrice?: number;
  evalAmountUsd?: number;
  sector?: string;
}

export interface TossOrderRaw {
  orderId?: string;
  clientOrderId?: string;
  symbol?: string;
  side?: string;
  status?: string;
  filledQuantity?: string | number;
  filledPrice?: string | number;
}

export interface TossOrderResult {
  orderId: string | null;
  clientOrderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  filledQty: number;
  filledPrice: number;
  raw: Record<string, unknown>;
}

export interface TossClientOptions {
  authManager: TossAuthManager;
  restUrl?: string;
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toNum(value: unknown, fallback = 0): number {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    return toNum(obj.usd ?? obj.amount ?? obj.value, fallback);
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function truncateDecimals(quantityStr: string, maxDecimals = 6): string {
  const trimmed = quantityStr.trim();
  if (!trimmed.includes('.')) return trimmed;
  const [whole, frac = ''] = trimmed.split('.', 2);
  const sliced = frac.slice(0, maxDecimals);
  return sliced.length > 0 ? `${whole}.${sliced}` : whole || '0';
}

export class TossClient {
  private readonly authManager: TossAuthManager;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: TossClientOptions) {
    this.authManager = options.authManager;
    const rawBase =
      options.proxyUrl?.trim() || options.restUrl?.trim() || 'https://openapi.tossinvest.com';
    this.baseUrl = rawBase.replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 12_000;
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    body?: Record<string, unknown>,
    retriedAfter401 = false
  ): Promise<Record<string, unknown>> {
    const token = await this.authManager.getAccessToken();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'X-Tossinvest-Account': this.authManager.getAccountSeq(),
        Accept: 'application/json',
      };
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }

      const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const rawText = await response.text();
      if (response.status === 401 && !retriedAfter401 && this.authManager.hasCredentials()) {
        await this.authManager.refreshAccessToken();
        return this.request(method, path, body, true);
      }

      if (!response.ok) {
        let code = 'http-error';
        let message = rawText;
        try {
          const parsed = asRecord(JSON.parse(rawText));
          const errObj = asRecord(parsed.error);
          if (typeof errObj.code === 'string') code = errObj.code;
          if (typeof errObj.message === 'string') message = errObj.message;
        } catch {
          // JSON 에러가 아니면 원문 문자열 사용
        }
        throw new TossApiError(response.status, code, message, rawText);
      }

      if (!rawText) return {};
      return asRecord(JSON.parse(rawText));
    } finally {
      clearTimeout(timer);
    }
  }

  async getHoldings(): Promise<TossBrokerHoldingRaw[]> {
    const res = await this.request('GET', '/api/v1/holdings');
    const result = res.result ?? res;
    const rawList = Array.isArray(result)
      ? result
      : Array.isArray(asRecord(result).holdings)
        ? (asRecord(result).holdings as unknown[])
        : Array.isArray(asRecord(result).items)
          ? (asRecord(result).items as unknown[])
          : [];

    const holdings: TossBrokerHoldingRaw[] = [];
    for (const item of rawList) {
      const rec = asRecord(item);
      const symbol = String(rec.symbol ?? rec.ticker ?? '')
        .trim()
        .toUpperCase();
      const quantity = toNum(rec.quantity ?? rec.qty ?? rec.holdingQuantity);
      const avgPrice = toNum(
        rec.averagePurchasePrice ?? rec.avgPrice ?? rec.averagePrice ?? rec.purchasePrice
      );
      const rawCurrent = rec.lastPrice ?? rec.currentPrice;
      const rawEval =
        rec.marketValue !== undefined ? asRecord(rec.marketValue).amount : rec.evalAmountUsd;
      if (!symbol || quantity <= 0) continue;
      holdings.push({
        symbol,
        quantity,
        avgPrice,
        currentPrice: rawCurrent !== undefined ? toNum(rawCurrent) : undefined,
        evalAmountUsd: rawEval !== undefined ? toNum(rawEval) : undefined,
        sector: typeof rec.sector === 'string' ? rec.sector : undefined,
      });
    }
    return holdings;
  }

  async getBuyingPower(currency: 'USD' | 'KRW' = 'USD'): Promise<number> {
    const res = await this.request('GET', `/api/v1/buying-power?currency=${currency}`);
    const result = asRecord(res.result ?? res);
    return toNum(result.cashBuyingPower, 0);
  }

  async getSellableQuantity(symbol: string): Promise<string> {
    const res = await this.request(
      'GET',
      `/api/v1/sellable-quantity?symbol=${encodeURIComponent(symbol)}`
    );
    const result = asRecord(res.result ?? res);
    return String(result.sellableQuantity ?? '0');
  }

  async getExchangeRate(): Promise<number> {
    const res = await this.request(
      'GET',
      '/api/v1/exchange-rate?baseCurrency=USD&quoteCurrency=KRW'
    );
    const result = asRecord(res.result ?? res);
    return toNum(result.rate, 1350);
  }

  async getPrices(symbols: string[]): Promise<Record<string, number>> {
    const clean = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
    const prices: Record<string, number> = {};
    for (let i = 0; i < clean.length; i += 30) {
      const chunk = clean.slice(i, i + 30).join(',');
      const res = await this.request('GET', `/api/v1/prices?symbols=${encodeURIComponent(chunk)}`);
      const result = res.result;
      if (Array.isArray(result)) {
        for (const item of result) {
          const rec = asRecord(item);
          const sym = typeof rec.symbol === 'string' ? rec.symbol.trim().toUpperCase() : '';
          const px = rec.lastPrice;
          if (sym && px !== undefined && px !== null) {
            const parsed = Number(px);
            if (Number.isFinite(parsed) && parsed > 0) {
              prices[sym] = parsed;
            }
          }
        }
      }
      if (i + 30 < clean.length) {
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    }
    return prices;
  }

  async getUsCalendar(dateUs: string): Promise<UsSessionDetails | null> {
    try {
      const res = await this.request(
        'GET',
        `/api/v1/market-calendar/US?date=${encodeURIComponent(dateUs)}`
      );
      return parseSessionDetails(res);
    } catch (error) {
      console.warn(`[TossClient] 미국장 달력 조회 실패(${dateUs}):`, error);
      return null;
    }
  }

  async getOpenOrders(): Promise<TossOrderRaw[]> {
    const res = await this.request('GET', '/api/v1/orders?status=OPEN');
    const result = asRecord(res.result ?? res);
    const orders = result.orders;
    return Array.isArray(orders) ? (orders as TossOrderRaw[]) : [];
  }

  async getClosedOrders(limit = 20): Promise<TossOrderRaw[]> {
    const res = await this.request('GET', `/api/v1/orders?status=CLOSED&limit=${limit}`);
    const result = asRecord(res.result ?? res);
    const orders = result.orders;
    return Array.isArray(orders) ? (orders as TossOrderRaw[]) : [];
  }

  async placeFractionalBuy(
    symbol: string,
    usdAmount: number,
    clientOrderId: string
  ): Promise<TossOrderResult> {
    const payload = {
      clientOrderId: clientOrderId.slice(0, 36),
      symbol: symbol.toUpperCase(),
      side: 'BUY',
      orderType: 'MARKET',
      orderAmount: usdAmount.toFixed(2),
    };
    const res = await this.request('POST', '/api/v1/orders', payload);
    const result = asRecord(res.result ?? res);
    return {
      orderId: typeof result.orderId === 'string' ? result.orderId : null,
      clientOrderId: payload.clientOrderId,
      symbol: payload.symbol,
      side: 'BUY',
      filledQty: toNum(result.filledQuantity ?? result.quantity, 0),
      filledPrice: toNum(result.filledPrice ?? result.averagePrice, 0),
      raw: result,
    };
  }

  async placeFractionalSell(
    symbol: string,
    quantityStr: string,
    clientOrderId: string
  ): Promise<TossOrderResult> {
    const truncated = truncateDecimals(quantityStr, 6);
    const payload = {
      clientOrderId: clientOrderId.slice(0, 36),
      symbol: symbol.toUpperCase(),
      side: 'SELL',
      orderType: 'MARKET',
      quantity: truncated,
    };
    const res = await this.request('POST', '/api/v1/orders', payload);
    const result = asRecord(res.result ?? res);
    return {
      orderId: typeof result.orderId === 'string' ? result.orderId : null,
      clientOrderId: payload.clientOrderId,
      symbol: payload.symbol,
      side: 'SELL',
      filledQty: toNum(result.filledQuantity ?? truncated, toNum(truncated, 0)),
      filledPrice: toNum(result.filledPrice ?? result.averagePrice, 0),
      raw: result,
    };
  }
}
