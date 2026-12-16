import type { ApiGatewayEnv } from '../../config/env.ts';
import type { SupabaseClient, SupabaseOperation } from '../clients/SupabaseClient.ts';
import { JobError } from '../errors.ts';
import type { JobDefinition } from '../types.ts';
import {
  type InputRecord,
  asRecord,
  field,
  optBoolean,
  optEnum,
  optInteger,
  optRecord,
  optString,
  reqString,
} from '../validation.ts';

const OPERATIONS = ['select', 'insert', 'upsert', 'update', 'delete'] as const;

function parseFilters(input: InputRecord): Record<string, string | number | boolean | null> {
  const raw = optRecord(input, 'filters') ?? optRecord(input, 'match') ?? {};
  const filters: Record<string, string | number | boolean | null> = {};
  for (const [column, value] of Object.entries(raw)) {
    if (
      value !== null &&
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    ) {
      throw JobError.invalid(`filters.${column} must be a string, number, boolean, or null`);
    }
    filters[column] = value;
  }
  return filters;
}

export function createSupabaseJob(client: SupabaseClient, env: ApiGatewayEnv): JobDefinition {
  return {
    id: 'supabase.crud',
    name: 'Supabase CRUD',
    description:
      'Supabase PostgREST CRUD (select/insert/upsert/update/delete). url/key를 입력하면 그 프로젝트를, 없으면 서버 env(SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY)를 사용합니다. filters는 동등(eq) 조건입니다.',
    version: 1,
    inputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string', enum: [...OPERATIONS], description: 'CRUD 연산' },
        table: { type: 'string', description: '테이블 (schema.table 허용)' },
        url: { type: 'string', description: 'Supabase 프로젝트 URL (기본값은 서버 env)' },
        key: {
          type: 'string',
          description: 'Supabase 키. serviceKey 별칭 허용 (기본값은 서버 env)',
        },
        rows: { description: 'insert/upsert 행 (객체 또는 배열)' },
        values: { type: 'object', description: 'update 변경값' },
        filters: {
          type: 'object',
          description: '동등 조건 {column: value}. null이면 is.null',
        },
        select: { type: 'string', description: '조회 컬럼, 기본 *' },
        order: { type: 'string', description: 'order 파라미터 (예: created_at.desc)' },
        limit: { type: 'integer' },
        offset: { type: 'integer' },
        onConflict: { type: 'string', description: 'upsert on_conflict 컬럼' },
        single: { type: 'boolean', description: '객체 1건으로 반환' },
      },
      required: ['operation', 'table'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        operation: { type: 'string' },
        table: { type: 'string' },
        status: { type: 'integer' },
        count: { type: 'integer', description: 'Content-Range 전체 건수 (있으면)' },
        data: { description: 'PostgREST 응답 본문' },
      },
    },
    async run(input, ctx) {
      const operation = optEnum(input, 'operation', OPERATIONS);
      if (!operation) throw JobError.invalid('operation is required');
      const table = reqString(input, 'table');
      const url = optString(input, 'url') ?? env.supabaseUrl;
      const key = optString(input, 'key') ?? optString(input, 'serviceKey') ?? env.supabaseKey;
      if (!url)
        throw JobError.configMissing('Supabase URL is not configured (input url or SUPABASE_URL)');
      if (!key)
        throw JobError.configMissing(
          'Supabase key is not configured (input key or SUPABASE_SERVICE_ROLE_KEY)'
        );

      const rows = field(input, 'rows');
      const valuesRaw = field(input, 'values');
      const values = valuesRaw === undefined ? undefined : asRecord(valuesRaw, 'values');

      if ((operation === 'insert' || operation === 'upsert') && rows === undefined) {
        throw JobError.invalid('rows is required for insert/upsert');
      }
      if (operation === 'update' && (operation as SupabaseOperation) === 'update' && !values) {
        throw JobError.invalid('values is required for update');
      }

      return client.crud({
        url,
        key,
        table,
        operation,
        rows,
        values,
        filters: parseFilters(input),
        select: optString(input, 'select'),
        order: optString(input, 'order'),
        limit: optInteger(input, 'limit'),
        offset: optInteger(input, 'offset'),
        onConflict: optString(input, 'onConflict', 'on_conflict'),
        single: optBoolean(input, 'single'),
        signal: ctx.signal,
      });
    },
  };
}
