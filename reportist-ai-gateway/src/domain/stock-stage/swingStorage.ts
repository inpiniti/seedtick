// swingStorage.ts - SwingPlan · 19동물 심의 로그 저장소 (Supabase PostgREST + 인메모리 폴백)

import { loadEnv } from '../../config/env.ts';
import { asRecord } from './llmFailover.ts';
import { SWING_KOREAN_ANIMAL, SWING_SPECIALIST_BY_ID } from './swingSpecialists.ts';
import type { DeskId, SwingPlan, SwingStepEvent } from './swingTypes.ts';
import type { Anchor, Verdict } from './types.ts';

interface StoredRecord {
  plan: SwingPlan;
  logs: SwingStepEvent[];
}

export interface SwingStorageOptions {
  supabaseUrl?: string;
  supabaseServiceKey?: string;
  fetchImpl?: typeof fetch;
}

const MEMORY_MAX_PLANS = 20;

export class SwingStorage {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly memoryPlans: StoredRecord[] = [];

  constructor(options: SwingStorageOptions = {}) {
    const env = loadEnv();
    this.baseUrl = (options.supabaseUrl ?? env.supabaseUrl).replace(/\/+$/, '');
    this.serviceKey = options.supabaseServiceKey ?? env.supabaseServiceKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.serviceKey);
  }

  private headers(prefer?: string): Record<string, string> {
    const headers: Record<string, string> = {
      apikey: this.serviceKey,
      Authorization: `Bearer ${this.serviceKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (prefer) headers.Prefer = prefer;
    return headers;
  }

  async saveDeliberation(plan: SwingPlan, logs: SwingStepEvent[]): Promise<void> {
    this.memoryPlans.unshift({ plan, logs: [...logs] });
    if (this.memoryPlans.length > MEMORY_MAX_PLANS) {
      this.memoryPlans.length = MEMORY_MAX_PLANS;
    }

    if (!this.isConfigured()) return;

    try {
      const planRow = {
        plan_id: plan.plan_id,
        us_date: plan.us_date,
        market: plan.market,
        mode: plan.mode,
        season: plan.market_season,
        confidence: plan.season_confidence,
        target_exposure_pct: plan.target_equity_exposure_pct,
        plan_json: plan,
        status: plan.status ?? 'PENDING',
        reject_reason: plan.reject_reason ?? null,
        updated_at: new Date().toISOString(),
      };

      const planRes = await this.fetchImpl(
        `${this.baseUrl}/rest/v1/swing_plans?on_conflict=plan_id`,
        {
          method: 'POST',
          headers: this.headers('resolution=merge-duplicates,return=minimal'),
          body: JSON.stringify(planRow),
        }
      );

      if (!planRes.ok || logs.length === 0) return;

      const logRows = logs.map((step) => ({
        plan_id: plan.plan_id,
        desk: step.desk,
        agent_id: step.species,
        symbol: step.targetSymbol ?? null,
        verdict: step.verdict,
        confidence: step.confidence,
        line: step.line,
        handoff_note: step.handoffNote,
        evidence_json: step.evidence,
        result_json: step.result,
        model: step.model,
        elapsed_ms: Math.max(0, Math.round(step.elapsedMs)),
      }));

      await this.fetchImpl(`${this.baseUrl}/rest/v1/swing_deliberation_logs`, {
        method: 'POST',
        headers: this.headers('return=minimal'),
        body: JSON.stringify(logRows),
      });
    } catch {
      // Supabase 장애로 SSE 스트림 자체가 실패하면 안 되므로 인메모리 저장만 유지한다.
    }
  }

  async getLatestPlan(): Promise<{ plan: SwingPlan | null; logs: SwingStepEvent[] }> {
    const cached = this.memoryPlans[0];
    if (!this.isConfigured()) {
      return cached ? { plan: cached.plan, logs: cached.logs } : { plan: null, logs: [] };
    }

    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}/rest/v1/swing_plans?select=plan_json,status,reject_reason&order=created_at.desc&limit=1`,
        { headers: this.headers() }
      );
      if (!res.ok) {
        return cached ? { plan: cached.plan, logs: cached.logs } : { plan: null, logs: [] };
      }
      const rows = (await res.json()) as Array<{
        plan_json?: unknown;
        status?: SwingPlan['status'];
        reject_reason?: string | null;
      }>;
      const first = rows[0];
      if (!first || !first.plan_json || typeof first.plan_json !== 'object') {
        return cached ? { plan: cached.plan, logs: cached.logs } : { plan: null, logs: [] };
      }
      const plan = first.plan_json as SwingPlan;
      if (first.status) plan.status = first.status;
      if (first.reject_reason !== undefined) plan.reject_reason = first.reject_reason;

      const logs = await this.fetchLogsByPlanId(plan.plan_id);
      return { plan, logs: logs.length > 0 ? logs : (cached?.logs ?? []) };
    } catch {
      return cached ? { plan: cached.plan, logs: cached.logs } : { plan: null, logs: [] };
    }
  }

  private async fetchLogsByPlanId(planId: string): Promise<SwingStepEvent[]> {
    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}/rest/v1/swing_deliberation_logs?select=*&plan_id=eq.${encodeURIComponent(planId)}&order=id.asc`,
        { headers: this.headers() }
      );
      if (!res.ok) return [];
      const rows = (await res.json()) as Array<Record<string, unknown>>;
      return rows.map((row) => {
        const species = typeof row.agent_id === 'string' ? row.agent_id : 'penguin';
        const specialist = SWING_SPECIALIST_BY_ID[species];
        const verdict: Verdict =
          row.verdict === '우호' || row.verdict === '중립' || row.verdict === '경계'
            ? row.verdict
            : '중립';
        const anchor: Anchor =
          verdict === '우호' ? 'left' : verdict === '경계' ? 'right' : 'center';
        const desk: DeskId =
          row.desk === 'market' ||
          row.desk === 'discovery' ||
          row.desk === 'review' ||
          row.desk === 'risk' ||
          row.desk === 'decision'
            ? row.desk
            : (specialist?.desk ?? 'decision');
        return {
          type: 'step',
          order: specialist?.order ?? 18,
          desk,
          deskLabel: specialist?.deskLabel ?? 'E. 심의·복기',
          animal: SWING_KOREAN_ANIMAL[species] ?? species,
          species,
          role: specialist?.role ?? species,
          book: specialist?.book ?? 'AI 스윙 위원회',
          tool: specialist?.tools[0] ?? 'supabase_log',
          targetSymbol: typeof row.symbol === 'string' ? row.symbol : undefined,
          line: typeof row.line === 'string' ? row.line : '',
          anchor,
          addressee: '펭귄',
          handoffNote: typeof row.handoff_note === 'string' ? row.handoff_note : '',
          verdict,
          confidence: typeof row.confidence === 'number' ? row.confidence : 0.6,
          evidence: Array.isArray(row.evidence_json)
            ? row.evidence_json.map((item) => String(item))
            : [],
          result: asRecord(row.result_json),
          model: typeof row.model === 'string' ? row.model : 'stored',
          elapsedMs: typeof row.elapsed_ms === 'number' ? row.elapsed_ms : 0,
        };
      });
    } catch {
      return [];
    }
  }
}
