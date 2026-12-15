// SupabaseKeyStore.ts - Supabase(gateway_api_keys)에서 제공사 키를 읽어 인메모리 캐시로 제공한다.
// 게이트웨이 런타임은 이 스토어의 동기 캐시만 읽고, 신선도(TTL)가 만료되면 백그라운드에서 갱신한다.
// Supabase에 해당 제공사 키가 한 건도 없으면 env 폴백 키를 그대로 쓴다 (마이그레이션 단계 호환).

import { env } from '../../config/env.ts';
import type { LLMProvider } from '../types.ts';

export interface StoredKeyEntry {
  provider: LLMProvider;
  apiKey: string;
  alias: string | null;
  hash: string;
}

export interface KeyStoreOptions {
  supabaseUrl?: string;
  supabaseServiceKey?: string;
  fetchImpl?: typeof fetch;
  fallback?: Array<{ provider: LLMProvider; keys: string[] }>;
  /** 명시하지 않으면 Supabase 설정 + 테스트 환경 아님으로 판정한다. */
  enabled?: boolean;
  ttlMs?: number;
}

const DEFAULT_TTL_MS = 60_000;

function hashOf(apiKey: string): string {
  return apiKey.slice(-8);
}

function sameKeys(a: StoredKeyEntry[], b: StoredKeyEntry[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((entry, i) => entry.apiKey === b[i].apiKey && entry.alias === b[i].alias);
}

export class SupabaseKeyStore {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly enabled: boolean;
  private readonly ttlMs: number;
  private readonly cache = new Map<LLMProvider, StoredKeyEntry[]>();
  private lastFetchAt = 0;
  private inflight: Promise<boolean> | null = null;
  private warned = false;

  constructor(options: KeyStoreOptions = {}) {
    this.baseUrl = (options.supabaseUrl ?? env.supabaseUrl).replace(/\/+$/, '');
    this.serviceKey = options.supabaseServiceKey ?? env.supabaseServiceKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
    this.enabled =
      options.enabled ??
      (Boolean(this.baseUrl && this.serviceKey) && process.env.NODE_ENV !== 'test');

    const fallback = options.fallback ?? [
      { provider: 'openrouter' as LLMProvider, keys: env.openrouterKeys },
      { provider: 'kilo' as LLMProvider, keys: env.kiloKeys },
      { provider: 'cline' as LLMProvider, keys: env.clineKeys },
      { provider: 'gemini' as LLMProvider, keys: env.geminiKeys },
      { provider: 'opencode' as LLMProvider, keys: env.opencodeKeys },
    ];
    for (const pool of fallback) {
      this.cache.set(
        pool.provider,
        pool.keys.map((apiKey) => ({
          provider: pool.provider,
          apiKey,
          alias: null,
          hash: hashOf(apiKey),
        }))
      );
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getKeys(provider: LLMProvider): string[] {
    return (this.cache.get(provider) ?? []).map((entry) => entry.apiKey);
  }

  getEntries(provider: LLMProvider): StoredKeyEntry[] {
    return [...(this.cache.get(provider) ?? [])];
  }

  getProviders(): LLMProvider[] {
    return Array.from(this.cache.keys());
  }

  getAlias(provider: LLMProvider, hash: string): string | null {
    return this.cache.get(provider)?.find((entry) => entry.hash === hash)?.alias ?? null;
  }

  /** TTL이 만료됐을 때만 갱신한다. 동시 호출은 하나의 요청으로 합친다. */
  async refreshIfStale(): Promise<boolean> {
    if (!this.enabled) return false;
    if (Date.now() - this.lastFetchAt < this.ttlMs) return false;
    return this.refresh();
  }

  /** Supabase에서 키를 다시 읽어 캐시를 교체한다. 바뀐 제공사가 있으면 true를 반환한다. */
  async refresh(): Promise<boolean> {
    if (!this.enabled) return false;
    if (this.inflight) return this.inflight;
    this.inflight = this.doRefresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async doRefresh(): Promise<boolean> {
    this.lastFetchAt = Date.now();
    try {
      const res = await this.fetchImpl(
        `${this.baseUrl}/rest/v1/gateway_api_keys?select=provider,alias,api_key&enabled=eq.true&order=created_at.asc`,
        {
          headers: {
            apikey: this.serviceKey,
            Authorization: `Bearer ${this.serviceKey}`,
            Accept: 'application/json',
          },
        }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json()) as Array<{
        provider?: unknown;
        alias?: unknown;
        api_key?: unknown;
      }>;
      const grouped = new Map<LLMProvider, StoredKeyEntry[]>();
      for (const row of rows) {
        if (typeof row.provider !== 'string' || typeof row.api_key !== 'string') continue;
        const provider = row.provider as LLMProvider;
        const entry: StoredKeyEntry = {
          provider,
          apiKey: row.api_key,
          alias: typeof row.alias === 'string' && row.alias.trim() ? row.alias : null,
          hash: hashOf(row.api_key),
        };
        const list = grouped.get(provider) ?? [];
        list.push(entry);
        grouped.set(provider, list);
      }

      let changed = false;
      for (const [provider, entries] of grouped) {
        if (!sameKeys(this.cache.get(provider) ?? [], entries)) changed = true;
        this.cache.set(provider, entries);
      }
      return changed;
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        console.warn(
          `[Gateway] Supabase 키 로드 실패, env 폴백 키를 사용해요: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      return false;
    }
  }
}
