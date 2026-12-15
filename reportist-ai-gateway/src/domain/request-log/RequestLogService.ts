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
}

const DEFAULT_MAX_BUFFER = 500;

export class RequestLogService {
  private readonly baseUrl: string;
  private readonly serviceKey: string;
  private readonly fetchImpl: typeof fetch;
  private readonly persistEnabled: boolean;
  private readonly maxBuffer: number;
  private readonly buffer: RequestLogEntry[] = [];
  private warned = false;

  constructor(options: RequestLogOptions = {}) {
    this.baseUrl = (options.supabaseUrl ?? env.supabaseUrl).replace(/\/+$/, '');
    this.serviceKey = options.supabaseServiceKey ?? env.supabaseServiceKey;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER;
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

  private async persist(entry: RequestLogEntry): Promise<void> {
    if (!this.persistEnabled) return;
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
