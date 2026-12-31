// errorLogsSource.ts - error_logs 테이블 조회/기록 소스 (외부 Supabase 프로젝트 지원)
// error_logs는 api-gateway / reportist-ai-gateway가 적재하는 공용 테이블이며,
// agent-board 프로젝트와 다른 Supabase에 있을 수 있어 전용 자격증명을 우선 사용한다.

import { type SupabaseClient, createClient } from '@supabase/supabase-js';

export interface ErrorLogRow {
  id?: string | number;
  created_at: string;
  level: string;
  logger_name?: string | null;
  code?: string | null;
  message: string;
  context?: unknown;
}

export interface ErrorLogsFetchResult {
  rows: ErrorLogRow[];
  /** error_logs 테이블 미존재(PGRST205/42P01·404)면 true — 호출부는 조용히 skip 한다. */
  missingTable: boolean;
}

export interface InsertErrorLogInput {
  level: 'ERROR' | 'CRITICAL';
  code: string;
  message: string;
  loggerName?: string;
  context?: Record<string, unknown>;
}

export interface ErrorLogsSource {
  fetchRecentErrors(params: { since: string; limit?: number }): Promise<ErrorLogsFetchResult>;
  /** 데몬 치명 오류를 error_logs에 최소 기록한다(선택 구현). */
  insertErrorLog?(input: InsertErrorLogInput): Promise<boolean>;
}

/** error_logs 테이블 미존재 오류만 좁게 판별한다(PGRST205/42P01·HTTP 404·메시지 기반). */
export function isMissingErrorLogsTableError(
  error:
    | { code?: string | null; message?: string | null; status?: number | null }
    | null
    | undefined
): boolean {
  if (!error) return false;
  const code = (error.code ?? '').trim().toUpperCase();
  if (code === 'PGRST205' || code === '42P01') return true;
  if (error.status === 404) return true;
  const message = (error.message ?? '').toLowerCase();
  if (message.includes('could not find the table')) return true;
  if (message.includes('not found') && message.includes('error_logs')) return true;
  return (
    (message.includes('relation') || message.includes('table')) &&
    message.includes('error_logs') &&
    message.includes('does not exist')
  );
}

export interface ErrorMonitorCredentials {
  errorMonitorSupabaseUrl?: string;
  errorMonitorSupabaseServiceRoleKey?: string;
  supabaseUrl?: string;
  supabaseServiceRoleKey?: string;
  gatewaySupabaseUrl?: string;
  gatewaySupabaseServiceRoleKey?: string;
}

export interface ResolvedErrorMonitorConfig {
  url: string;
  serviceRoleKey: string;
  source: 'error-monitor' | 'supabase' | 'gateway';
}

/**
 * error_logs 조회용 Supabase 접속 정보를 결정한다.
 * 우선순위: ERROR_MONITOR_SUPABASE_* → SUPABASE_* → GATEWAY_SUPABASE_*.
 * URL/키 중 하나라도 비어 있으면 다음 후보로 폴백하고, 모두 없으면 null.
 */
export function resolveErrorMonitorSupabaseConfig(
  credentials: ErrorMonitorCredentials
): ResolvedErrorMonitorConfig | null {
  const candidates: Array<{
    source: ResolvedErrorMonitorConfig['source'];
    url: string;
    key: string;
  }> = [
    {
      source: 'error-monitor',
      url: (credentials.errorMonitorSupabaseUrl ?? '').trim().replace(/\/+$/, ''),
      key: (credentials.errorMonitorSupabaseServiceRoleKey ?? '').trim(),
    },
    {
      source: 'supabase',
      url: (credentials.supabaseUrl ?? '').trim().replace(/\/+$/, ''),
      key: (credentials.supabaseServiceRoleKey ?? '').trim(),
    },
    {
      source: 'gateway',
      url: (credentials.gatewaySupabaseUrl ?? '').trim().replace(/\/+$/, ''),
      key: (credentials.gatewaySupabaseServiceRoleKey ?? '').trim(),
    },
  ];
  for (const candidate of candidates) {
    if (candidate.url && candidate.key) {
      return {
        url: candidate.url,
        serviceRoleKey: candidate.key,
        source: candidate.source,
      };
    }
  }
  return null;
}

export class SupabaseErrorLogsSource implements ErrorLogsSource {
  private readonly client: SupabaseClient;

  constructor(url: string, serviceRoleKey: string, options: { fetchImpl?: typeof fetch } = {}) {
    this.client = createClient(url, serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
      ...(options.fetchImpl ? { global: { fetch: options.fetchImpl } } : {}),
    });
  }

  async fetchRecentErrors(params: {
    since: string;
    limit?: number;
  }): Promise<ErrorLogsFetchResult> {
    const { data, error } = await this.client
      .from('error_logs')
      .select('id, created_at, level, logger_name, code, message, context')
      .in('level', ['ERROR', 'CRITICAL'])
      .gte('created_at', params.since)
      .order('created_at', { ascending: false })
      .limit(params.limit ?? 500);
    if (error) {
      if (isMissingErrorLogsTableError(error)) {
        return { rows: [], missingTable: true };
      }
      throw new Error(`error_logs 조회 실패: ${error.message}`);
    }
    return { rows: (data as ErrorLogRow[]) ?? [], missingTable: false };
  }

  async insertErrorLog(input: InsertErrorLogInput): Promise<boolean> {
    const { error } = await this.client.from('error_logs').insert({
      level: input.level,
      logger_name: input.loggerName ?? 'agent-board-daemon',
      code: input.code,
      message: input.message,
      context: input.context ?? {},
    });
    if (error) {
      if (isMissingErrorLogsTableError(error)) return false;
      throw new Error(`error_logs 기록 실패: ${error.message}`);
    }
    return true;
  }
}
