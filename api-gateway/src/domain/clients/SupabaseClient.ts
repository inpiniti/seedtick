import { JobError } from '../errors.ts';

export type SupabaseOperation = 'select' | 'insert' | 'upsert' | 'update' | 'delete';

export interface SupabaseCrudParams {
  url: string;
  key: string;
  table: string;
  operation: SupabaseOperation;
  rows?: unknown;
  values?: Record<string, unknown>;
  filters: Record<string, string | number | boolean | null>;
  select?: string;
  order?: string;
  limit?: number;
  offset?: number;
  onConflict?: string;
  single?: boolean;
  signal?: AbortSignal;
}

export interface SupabaseCrudOptions {
  fetchImpl?: typeof fetch;
}

const TABLE_RE = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)?$/;
const COLUMN_RE = /^[A-Za-z_][A-Za-z0-9_.]*$/;

/** Supabase PostgREST REST API 클라이언트 (의존성 없이 fetch만 사용). */
export class SupabaseClient {
  private readonly fetchImpl: typeof fetch;

  constructor(options: SupabaseCrudOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async crud(params: SupabaseCrudParams): Promise<Record<string, unknown>> {
    if (!TABLE_RE.test(params.table)) {
      throw JobError.invalid(`table is invalid: ${params.table}`);
    }
    const base = params.url.replace(/\/+$/, '');
    const query = new URLSearchParams();
    for (const [column, value] of Object.entries(params.filters)) {
      if (!COLUMN_RE.test(column)) throw JobError.invalid(`filter column is invalid: ${column}`);
      query.set(column, value === null ? 'is.null' : `eq.${String(value)}`);
    }
    if (params.operation === 'select') {
      query.set('select', params.select ?? '*');
      if (params.order) query.set('order', params.order);
      if (params.limit !== undefined) query.set('limit', String(params.limit));
      if (params.offset !== undefined) query.set('offset', String(params.offset));
    }
    if (params.operation === 'upsert' && params.onConflict) {
      query.set('on_conflict', params.onConflict);
    }

    const headers: Record<string, string> = {
      apikey: params.key,
      Authorization: `Bearer ${params.key}`,
    };
    let method = 'GET';
    let body: string | undefined;
    if (params.operation === 'insert' || params.operation === 'upsert') {
      method = 'POST';
      body = JSON.stringify(params.rows ?? {});
      headers['Content-Type'] = 'application/json';
      headers.Prefer =
        params.operation === 'upsert'
          ? 'return=representation,count=exact,resolution=merge-duplicates'
          : 'return=representation,count=exact';
    } else if (params.operation === 'update') {
      if (!params.values || Object.keys(params.values).length === 0) {
        throw JobError.invalid('values is required for update');
      }
      method = 'PATCH';
      body = JSON.stringify(params.values);
      headers['Content-Type'] = 'application/json';
      headers.Prefer = 'return=representation,count=exact';
    } else if (params.operation === 'delete') {
      method = 'DELETE';
      headers.Prefer = 'return=representation,count=exact';
    } else {
      headers.Prefer = 'count=exact';
    }
    if (params.single) headers.Accept = 'application/vnd.pgrst.object+json';

    const suffix = query.toString() ? `?${query.toString()}` : '';
    let response: Response;
    try {
      response = await this.fetchImpl(`${base}/rest/v1/${params.table}${suffix}`, {
        method,
        headers,
        body,
        signal: params.signal,
      });
    } catch (err) {
      throw JobError.upstream(
        `Failed to reach Supabase: ${err instanceof Error ? err.message : String(err)}`
      );
    }

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text) as unknown;
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      // PGRST205(404): 테이블이 스키마에 없음 = DDL 미적용. 업스트림 장애가 아니라 설정 누락으로 표기한다.
      if (response.status === 404 && isMissingTableError(data)) {
        throw JobError.configMissing(
          `Supabase table '${params.table}' does not exist in the configured project (schema not applied). Apply the schema SQL first.`
        );
      }
      throw JobError.upstream(
        `Supabase ${params.operation} on ${params.table} failed (${response.status})`,
        response.status,
        data
      );
    }
    const total = parseContentRangeTotal(response.headers.get('content-range'));
    return {
      operation: params.operation,
      table: params.table,
      status: response.status,
      data,
      ...(total !== undefined ? { count: total } : {}),
    };
  }
}

function isMissingTableError(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  const record = data as Record<string, unknown>;
  if (record.code === 'PGRST205') return true;
  return typeof record.message === 'string' && record.message.includes('schema cache');
}

function parseContentRangeTotal(header: string | null): number | undefined {
  if (!header) return undefined;
  const match = header.match(/\/(\d+)\s*$/);
  if (!match?.[1]) return undefined;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}
