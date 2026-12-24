// 잡 계약: 원자 잡이든 이후 그룹 잡이든 동일한 인터페이스를 가진다.
// 입력/출력은 JSON 직렬화 가능한 값이며, 입출력 스키마를 카탈로그로 노출한다.

export type JsonSchema = Record<string, unknown>;

export interface JobContext {
  signal?: AbortSignal;
  /** 실행 요청 헤더 (BYOK X-User-* 전파용, 소문자 키 기준) */
  headers?: Record<string, string | undefined>;
}

/**
 * 로직 흐름 한 단계. 뷰어(web)가 노드 다이어그램으로 그린다.
 * kind: client=호출자 처리, process=게이트웨이 내부 처리, llm=AI 게이트웨이 호출, external=외부 데이터 API, output=응답
 */
export interface JobFlowStep {
  id: string;
  label: string;
  sublabel?: string;
  kind: 'client' | 'process' | 'llm' | 'external' | 'output';
  description?: string;
}

export interface JobDefinition {
  id: string;
  name: string;
  description: string;
  version: number;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
  /** 로직 상세 뷰어용 단계 목록 (없으면 기본 흐름을 만든다) */
  flow?: JobFlowStep[];
  run(input: Record<string, unknown>, ctx: JobContext): Promise<unknown>;
}

export interface JobCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: number;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
  flow: JobFlowStep[];
}

export function defaultFlow(job: Pick<JobDefinition, 'id' | 'name' | 'description'>): JobFlowStep[] {
  return [
    {
      id: 'input',
      label: '요청 입력',
      sublabel: `POST /jobs/${job.id}/execute`,
      kind: 'client',
      description: 'inputSchema 필드를 채워 잡을 실행해요.',
    },
    {
      id: 'run',
      label: job.name,
      sublabel: job.id,
      kind: 'process',
      description: job.description,
    },
    {
      id: 'output',
      label: '응답 반환',
      kind: 'output',
      description: 'outputSchema 형태의 output을 반환해요.',
    },
  ];
}

export function toCatalogEntry(job: JobDefinition): JobCatalogEntry {
  return {
    id: job.id,
    name: job.name,
    description: job.description,
    version: job.version,
    inputSchema: job.inputSchema,
    outputSchema: job.outputSchema,
    flow: job.flow ?? defaultFlow(job),
  };
}
