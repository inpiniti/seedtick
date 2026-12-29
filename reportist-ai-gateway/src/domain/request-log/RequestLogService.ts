// RequestLogService.ts - 요청 attempt 로그를 인메모리 링 버퍼에 쌓고 Supabase에 best-effort로 적재한다.
// 로그 기록 실패가 본 요청을 깨뜨리면 안 되므로 모든 오류를 삼킨다 (첫 실패만 한 번 경고).

import { env } from '../../config/env.ts';

export interface RequestLogEntry {
  ts: string;
  provider: string;
  modelId: string;
  keyHash: string | null;
  keyAlias: string | null;
  status: 'success' | 'failure';
  httpStatus: number | null;
  category: string | null;
  latencyMs: number | null;
  source: string;
  detail: string | null;
}

export interface RequestLogOptions {
  supabaseUrl?: string;
  supabaseServiceKey?: string;
  fetchImpl?: typeof fetch;
  /** 명시하지 않으면 Supabase 설정 + 테스트 환경 아님으로 판정한다. */
  persistEnabled?: boolean;
  maxBuffer?: number;
  /**
   * 인증 실패(401) 로그를 Supabase에 다시 적재하기까지의 최소 간격(ms, 기본 10분).
   * 공개 URL을 향한 주기적 무인증 프로브가 로그 테이블을 가득 채우지 않게 한다.
   * 0 이하이면 매 요청마다 적재한다.
   */
  authLogMinIntervalMs?: number;
}

const DEFAULT_MAX_BUFFER = 500;
const DEFAULT_AUTH_LOG_MIN_INTERVAL_MS = 10 * 60_000;

export class RequestLogService {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly persistEnabled: boolean;
  private readonly maxBuffer: number;
  private readonly authLogMinIntervalMs: number;
  private readonly buffer: RequestLogEntry[] = [];
  private readonly authPersistedAt = new Map<string, number>();
  private warned = false;

  constructor(options: RequestLogOptions = {}) {
    this.baseUrl = (options.supabaseUrl ?? env.supabaseUrl).replace(/\/+$/, '');
    this.serviceKey = options.supabaseServiceKey ?? env.supabaseServiceKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
    this.authLogMinIntervalMs = options.authLogMinIntervalMs ?? DEFAULT_AUTH_LOG_MIN_INTERVAL_MS;
    this.persistEnabled =
      options.persistEnabled ??
      (Boolean(this.baseUrl && this.serviceKey) && process.env.NODE_ENV !== 'test');
  }

  isConfigured(): boolean {
    return Boolean(this.baseUrl && this.serviceKey);
  }

  record(entry: RequestLogEntry): void {
    this.buffer.unshift(entry);
    if (this.buffer.length > this.maxBuffer) {
      this.buffer.length = this.maxBuffer;
    }
    void this.persist(entry);
  }

  /** 최신순으로 정렬된 링 버퍼를 반환한다 (Supabase 미설정 시 UI 폴백용). */
  listRecent(limit = 100): RequestLogEntry[] {
    return this.buffer.slice(0, Math.max(1, Math.min(limit, this.maxBuffer)));
  }

  /**
   * 무인증 외부 프로브로 추정되는 반복 401은 같은 경로·사유별로 일정 간격에 한 번만
   * Supabase에 적재한다. 인메모리 링 버퍼에는 매 요청을 그대로 남긴다.
   */
  private shouldPersistAuthEntry(entry: RequestLogEntry): boolean {
    if (entry.source !== 'auth') return true;
    if (this.authLogMinIntervalMs <= 0) return true;
    const key = `${entry.modelId}|${entry.category ?? ''}|${entry.detail ?? ''}`;
    const now = Date.now();
    const last = this.authPersistedAt.get(key);
    if (last !== undefined && now - last < this.authLogMinIntervalMs) return false;
    this.authPersistedAt.set(key, now);
    return true;
  }

  private async persist(entry: RequestLogEntry): Promise<void> {
    if (!this.persistEnabled) return;
    if (!this.shouldPersistAuthEntry(entry)) return;
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/rest/v1/gateway_request_logs`, {
        method: 'POST',
        headers: {
          apikey: this.serviceKey,
          Authorization: `Bearer ${this.serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify({
          ts: entry.ts,
          provider: entry.provider,
          model_id: entry.modelId,
          key_hash: entry.keyHash,
          key_alias: entry.keyAlias,
          status: entry.status,
          http_status: entry.httpStatus,
          category: entry.category,
          latency_ms: entry.latencyMs,
          source: entry.source,
          detail: entry.detail,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        console.warn(
          `[Gateway] 요청 로그 저장 실패를 무시해요: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }
  }
}

export const requestLogService = new RequestLogService();
