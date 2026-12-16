// 잡 계약: 원자 잡이든 이후 그룹 잡이든 동일한 인터페이스를 가진다.
// 입력/출력은 JSON 직렬화 가능한 값이며, 입출력 스키마를 카탈로그로 노출한다.

export type JsonSchema = Record<string, unknown>;

export interface JobContext {
  signal?: AbortSignal;
}

export interface JobDefinition {
  id: string;
  name: string;
  description: string;
  version: number;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
  run(input: Record<string, unknown>, ctx: JobContext): Promise<unknown>;
}

export interface JobCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: number;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
}

export function toCatalogEntry(job: JobDefinition): JobCatalogEntry {
  return {
    id: job.id,
    name: job.name,
    description: job.description,
    version: job.version,
    inputSchema: job.inputSchema,
    outputSchema: job.outputSchema,
  };
}
