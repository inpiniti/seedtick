import { JobError } from './errors.ts';

export type InputRecord = Record<string, unknown>;

export function asRecord(value: unknown, field: string): InputRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw JobError.invalid(`${field} must be an object`);
  }
  return value as InputRecord;
}

/** camelCase와 snake_case 별칭을 모두 허용한다 (예: maxTokens / max_tokens). */
export function field(input: InputRecord, camel: string, snake?: string): unknown {
  if (camel in input && input[camel] !== undefined) return input[camel];
  if (snake && snake in input) return input[snake];
  return undefined;
}

export function reqString(input: InputRecord, camel: string, snake?: string): string {
  const value = field(input, camel, snake);
  if (typeof value !== 'string' || !value.trim()) {
    throw JobError.invalid(`${camel} is required`);
  }
  return value.trim();
}

export function optString(input: InputRecord, camel: string, snake?: string): string | undefined {
  const value = field(input, camel, snake);
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw JobError.invalid(`${camel} must be a string`);
  return value;
}

export function optNumber(input: InputRecord, camel: string, snake?: string): number | undefined {
  const value = field(input, camel, snake);
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw JobError.invalid(`${camel} must be a finite number`);
  }
  return value;
}

export function optInteger(input: InputRecord, camel: string, snake?: string): number | undefined {
  const value = optNumber(input, camel, snake);
  if (value === undefined) return undefined;
  if (!Number.isInteger(value)) throw JobError.invalid(`${camel} must be an integer`);
  return value;
}

export function optBoolean(input: InputRecord, camel: string, snake?: string): boolean | undefined {
  const value = field(input, camel, snake);
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw JobError.invalid(`${camel} must be a boolean`);
  return value;
}

export function optEnum<T extends string>(
  input: InputRecord,
  camel: string,
  values: readonly T[],
  snake?: string
): T | undefined {
  const value = optString(input, camel, snake);
  if (value === undefined) return undefined;
  if (!(values as readonly string[]).includes(value)) {
    throw JobError.invalid(`${camel} must be one of: ${values.join(', ')}`);
  }
  return value as T;
}

export function optStringArray(
  input: InputRecord,
  camel: string,
  snake?: string
): string[] | undefined {
  const value = field(input, camel, snake);
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw JobError.invalid(`${camel} must be an array of strings`);
  }
  return [...(value as string[])];
}

export function optArray(input: InputRecord, camel: string, snake?: string): unknown[] | undefined {
  const value = field(input, camel, snake);
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw JobError.invalid(`${camel} must be an array`);
  return value;
}

export function optRecord(
  input: InputRecord,
  camel: string,
  snake?: string
): InputRecord | undefined {
  const value = field(input, camel, snake);
  if (value === undefined || value === null) return undefined;
  return asRecord(value, camel);
}

export function setIfDefined<T>(
  target: Record<string, unknown>,
  key: string,
  value: T | undefined
): void {
  if (value !== undefined) target[key] = value;
}
