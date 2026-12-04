// storage/supabaseSync.ts - Supabase PostgREST 계약 저장소 연동 (로컬/테스트 오프라인 폴백 포함)

import type {
  ExecutionMode,
  ExecutionRecord,
  MarketSeason,
  PortfolioSnapshot,
  SeasonHistoryPoint,
  SwingPlan,
  SwingPlanStatus,
} from '../types.ts';

export interface SupabaseSyncOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export class SupabaseSync {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: SupabaseSyncOptions) {
    this.baseUrl = options.supabaseUrl.replace(/\/+$/, '');
    this.serviceKey = options.serviceRoleKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.serviceKey);
  }

  private headers(prefer?: string): Record<string, string> {
    const h: Record<string, string> = {
      apikey: this.serviceKey,
      Authorization: `Bearer ${this.serviceKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (prefer) {
      h.Prefer = prefer;
    }
    return h;
  }

  private async restGet(path: string): Promise<unknown> {
    if (!this.isConfigured()) return null;
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/rest/v1/${path}`, {
        method: 'GET',
        headers: this.headers(),
      });
      if (!response.ok) {
        console.warn(`[SupabaseSync] GET ${path} 실패: HTTP ${response.status}`);
        return null;
      }
      return await response.json();
    } catch (error) {
      console.warn(`[SupabaseSync] GET ${path} 예외:`, error);
      return null;
    }
  }

  private async restWrite(
    method: 'POST' | 'PATCH',
    path: string,
    body: unknown,
    prefer = 'return=minimal'
  ): Promise<boolean> {
    if (!this.isConfigured()) return false;
    try {
      const response = await this.fetchImpl(`${this.baseUrl}/rest/v1/${path}`, {
        method,
        headers: this.headers(prefer),
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        console.warn(`[SupabaseSync] ${method} ${path} 실패: HTTP ${response.status} ${text}`);
        return false;
      }
      return true;
    } catch (error) {
      console.warn(`[SupabaseSync] ${method} ${path} 예외:`, error);
      return false;
    }
  }

  async fetchLatestPendingPlan(mode?: ExecutionMode): Promise<SwingPlan | null> {
    const modeFilter = mode ? `&mode=eq.${mode}` : '';
    const raw = await this.restGet(
      `swing_plans?status=eq.PENDING${modeFilter}&order=created_at.desc&limit=1`
    );
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const row = asRecord(raw[0]);
    const planJson = asRecord(row.plan_json);
    if (typeof planJson.plan_id !== 'string') return null;
    return {
      ...(planJson as unknown as SwingPlan),
      status: (row.status as SwingPlanStatus | undefined) ?? 'PENDING',
      reject_reason: typeof row.reject_reason === 'string' ? row.reject_reason : null,
    };
  }

  async fetchPlanById(planId: string): Promise<SwingPlan | null> {
    const raw = await this.restGet(`swing_plans?plan_id=eq.${encodeURIComponent(planId)}&limit=1`);
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const row = asRecord(raw[0]);
    const planJson = asRecord(row.plan_json);
    if (typeof planJson.plan_id !== 'string') return null;
    return {
      ...(planJson as unknown as SwingPlan),
      status: (row.status as SwingPlanStatus | undefined) ?? 'PENDING',
      reject_reason: typeof row.reject_reason === 'string' ? row.reject_reason : null,
    };
  }

  async updatePlanStatus(
    planId: string,
    status: SwingPlanStatus,
    rejectReason?: string
  ): Promise<boolean> {
    return this.restWrite('PATCH', `swing_plans?plan_id=eq.${encodeURIComponent(planId)}`, {
      status,
      reject_reason: rejectReason ?? null,
      updated_at: new Date().toISOString(),
    });
  }

  async fetchRecentSeasons(limit = 5): Promise<SeasonHistoryPoint[]> {
    const raw = await this.restGet(
      `swing_plans?select=us_date,season&order=us_date.desc,created_at.desc&limit=${limit}`
    );
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((entry) => {
      const rec = asRecord(entry);
      const usDate = typeof rec.us_date === 'string' ? rec.us_date : '';
      const season = rec.season as MarketSeason | undefined;
      if (!usDate || !season) return [];
      return [{ us_date: usDate, market_season: season }];
    });
  }

  async fetchLatestPortfolioSnapshot(
    accountId: string,
    mode: ExecutionMode
  ): Promise<PortfolioSnapshot | null> {
    const raw = await this.restGet(
      `swing_portfolio_snapshots?account_id=eq.${encodeURIComponent(accountId)}&mode=eq.${mode}&order=synced_at.desc&limit=1`
    );
    if (!Array.isArray(raw) || raw.length === 0) return null;
    const row = asRecord(raw[0]);
    return {
      account_id: String(row.account_id ?? accountId),
      mode,
      synced_at: String(row.synced_at ?? new Date().toISOString()),
      total_equity_usd: Number(row.total_equity_usd ?? 0),
      total_equity_krw: Number(row.total_equity_krw ?? 0),
      cash_usd: Number(row.cash_usd ?? 0),
      cash_krw: Number(row.cash_krw ?? 0),
      fx_rate: Number(row.fx_rate ?? 1350),
      exposure_pct: Number(row.exposure_pct ?? 0),
      holdings: Array.isArray(row.holdings_json)
        ? (row.holdings_json as PortfolioSnapshot['holdings'])
        : [],
    };
  }

  async savePortfolioSnapshot(snapshot: PortfolioSnapshot): Promise<boolean> {
    return this.restWrite('POST', 'swing_portfolio_snapshots', {
      account_id: snapshot.account_id,
      mode: snapshot.mode,
      synced_at: snapshot.synced_at,
      total_equity_usd: snapshot.total_equity_usd,
      total_equity_krw: snapshot.total_equity_krw,
      cash_usd: snapshot.cash_usd,
      cash_krw: snapshot.cash_krw,
      fx_rate: snapshot.fx_rate,
      exposure_pct: snapshot.exposure_pct,
      holdings_json: snapshot.holdings,
    });
  }

  async fetchExistingClientOrderIds(limit = 100): Promise<Set<string>> {
    const raw = await this.restGet(
      `swing_executions?select=client_order_id&order=executed_at.desc&limit=${limit}`
    );
    const ids = new Set<string>();
    if (!Array.isArray(raw)) return ids;
    for (const entry of raw) {
      const id = asRecord(entry).client_order_id;
      if (typeof id === 'string' && id) ids.add(id);
    }
    return ids;
  }

  async saveExecution(record: ExecutionRecord): Promise<boolean> {
    return this.restWrite(
      'POST',
      'swing_executions?on_conflict=client_order_id',
      record,
      'resolution=ignore-duplicates,return=minimal'
    );
  }
}
