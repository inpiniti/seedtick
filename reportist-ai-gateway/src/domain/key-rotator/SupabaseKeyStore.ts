// SupabaseKeyStore.ts - Supabase(gateway_api_keys)에서 제공사 키를 읽어 인메모리 캐시로 제공한다.
// 게이트웨이 런타임은 이 스토어의 동기 캐시만 읽고, 신선도(TTL)가 만료되면 백그라운드에서 갱신한다.
// 키의 출처는 DB뿐이다 (env 폴백은 없다). DB에 행이 없는 제공사는 빈 풀이다.
// 테스트는 enabled:false + initialKeys로 DB 행을 시뮬레이션하며, 운영 환경에서는 항상 DB를 읽는다.

import { env } from '../../config/env.ts';
import type { LLMProvider } from '../types.ts';

export interface StoredKeyEntry {
  provider: LLMProvider;
  apiKey: string;
  alias: string | null;
  hash: string;
}

const ALL_PROVIDERS: LLMProvider[] = [
  'openrouter',
  'kilo',
  'cline',
  'gemini',
  'opencode',
  'orcarouter',
  'vaaya',
  'sandbase',
  'tokenharbor',
  'moonmath',
  'naga',
  'xkiro',
  'huggingface',
];

export interface KeyStoreOptions {
  supabaseUrl?: string;
  supabaseServiceKey?: string;
  fetchImpl?: typeof fetch;
  /** 테스트 전용 시드 (DB에서 이미 로드된 행을 시뮬레이션). 운영에서는 쓰지 않는다. */
  initialKeys?: Array<{ provider: LLMProvider; keys: string[] }>;
  /** 명시하지 않으면 Supabase 설정 유무로 판정한다 (테스트 환경에서는 실제 DB를 치지 않도록 끈다). */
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

    // 출처는 DB뿐이므로 처음에는 전 제공사가 빈 풀이다.
    // initialKeys는 비활성화(테스트 시뮬레이션)일 때만 시드로 쓴다. 활성화 상태에서는 무시하고 DB 행으로만 채운다.
    for (const provider of ALL_PROVIDERS) {
      this.cache.set(provider, []);
    }
    for (const pool of this.enabled ? [] : (options.initialKeys ?? [])) {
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
      // DB에 행이 없는 제공사는 빈 풀로 비운다 (env 폴백 없음).
      for (const provider of this.cache.keys()) {
        if (grouped.has(provider)) continue;
        if ((this.cache.get(provider) ?? []).length > 0) changed = true;
        this.cache.set(provider, []);
      }
      return changed;
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        console.warn(
          `[Gateway] Supabase 키 로드 실패, 기존 키 캐시를 유지해요: ${error instanceof Error ? error.message : String(error)}`
        );
      }
      return false;
    }
  }
}
