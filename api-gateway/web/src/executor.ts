import { configProvider, findModel, stripUnsupportedFields } from './modelLogic';
import type {
  GatewayModel,
  GraphEdge,
  GraphNode,
  JobCatalogEntry,
  RunStatus,
  SavedWorkflow,
  WorkflowGraph,
} from './types';

export interface RunContext {
  catalog: Map<string, JobCatalogEntry>;
  saved: Map<string, SavedWorkflow>;
  /** 선택 모델별 지원 범위(비활성 필드 실행 제외)에 쓰는 게이트웨이 모델 목록 */
  models?: GatewayModel[];
  executeAtomic: (jobId: string, input: Record<string, unknown>) => Promise<unknown>;
  onStatus: (nodeId: string, status: RunStatus, output?: unknown, error?: string) => void;
}

export interface RunResult {
  outputs: Record<string, unknown>;
  primaryOutput: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function resolvePath(value: unknown, path?: string): unknown {
  if (!path || path === '$') return value;
  const clean = path.startsWith('$.') ? path.slice(2) : path;
  if (!clean) return value;
  let current: unknown = value;
  for (const part of clean.split('.')) {
    if (current == null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return value;
    }
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed !== '' && /^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  return value;
}

function coerceValue(propType: string | undefined, value: unknown): unknown {
  if (propType === 'number' || propType === 'integer') {
    const num = typeof value === 'string' ? Number(value) : value;
    return typeof num === 'number' && Number.isFinite(num) ? num : value;
  }
  if (propType === 'boolean') {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  }
  if (propType === 'array' || propType === 'object') return parseMaybeJson(value);
  return value;
}

function coerceConfig(
  catalogEntry: JobCatalogEntry | undefined,
  config: Record<string, unknown>
): Record<string, unknown> {
  const props = catalogEntry?.inputSchema.properties ?? {};
  const coerced: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (value === undefined || value === '') continue;
    coerced[key] = props[key] ? coerceValue(props[key]?.type, value) : parseMaybeJson(value);
  }
  return coerced;
}

function topoLevels(nodes: GraphNode[], edges: GraphEdge[]): GraphNode[][] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, number>(nodes.map((node) => [node.id, 0]));
  const outgoing = new Map<string, string[]>(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target) || edge.source === edge.target) continue;
    outgoing.get(edge.source)?.push(edge.target);
    incoming.set(edge.target, (incoming.get(edge.target) ?? 0) + 1);
  }
  const levels: GraphNode[][] = [];
  const placed = new Set<string>();
  let ready = nodes.filter((node) => (incoming.get(node.id) ?? 0) === 0);
  while (ready.length > 0) {
    levels.push(ready);
    const next: GraphNode[] = [];
    for (const node of ready) {
      placed.add(node.id);
      for (const targetId of outgoing.get(node.id) ?? []) {
        const remaining = (incoming.get(targetId) ?? 0) - 1;
        incoming.set(targetId, remaining);
        if (remaining === 0) {
          const target = byId.get(targetId);
          if (target) next.push(target);
        }
      }
    }
    ready = next;
  }
  if (placed.size !== nodes.length) {
    throw new Error('연결에 순환이 있어요. 연결을 풀고 다시 실행해 주세요.');
  }
  return levels;
}

function buildNodeInput(
  node: GraphNode,
  workflowInput: Record<string, unknown>,
  outputs: Record<string, unknown>,
  edges: GraphEdge[],
  ctx: RunContext
): Record<string, unknown> {
  const catalogEntry = node.kind === 'job' ? ctx.catalog.get(node.jobId ?? '') : undefined;
  const input: Record<string, unknown> = {
    ...workflowInput,
    ...coerceConfig(catalogEntry, node.config),
  };
  for (const edge of edges) {
    if (edge.target !== node.id) continue;
    const sourceOutput = outputs[edge.source];
    const value = resolvePath(sourceOutput, edge.sourceField);
    if (edge.targetField) {
      input[edge.targetField] = value;
    } else if (isRecord(value)) {
      Object.assign(input, value);
    } else if (value !== undefined) {
      input[edge.source] = value;
    }
  }
  // 선택한 모델이 지원하지 않는 필드(도구/이미지/노력도)는 실행 입력에서 제외한다.
  if (node.kind === 'job' && ctx.models && ctx.models.length > 0) {
    const modelId = typeof input.model === 'string' ? input.model : undefined;
    const model = modelId ? findModel(ctx.models, modelId, configProvider(input)) : undefined;
    return stripUnsupportedFields(input, model);
  }
  return input;
}

function configString(node: GraphNode, key: string): string | undefined {
  const value = node.config[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

/** 외부 입력 노드: 워크플로 입력의 필드명을 먼저 보고, 없으면 노드에 적어 둔 값을 쓴다. */
function runInputNode(
  node: GraphNode,
  workflowInput: Record<string, unknown>
): Record<string, unknown> {
  const fieldName = configString(node, 'fieldName') ?? 'value';
  const dataType = configString(node, 'dataType') ?? 'text';
  const multiple = node.config.multiple === true || node.config.multiple === 'true';
  let value: unknown;
  if (fieldName in workflowInput) {
    // 실행 입력이 배열이면(이미지 여러 장 등) 그대로 넘긴다.
    value = workflowInput[fieldName];
  } else {
    const raw = node.config.value;
    if (multiple && typeof raw === 'string') {
      // 여러 개 받기: 한 줄에 하나씩 적은 기본값을 배열로 만든다.
      const lines = raw
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '');
      value = dataType === 'json' ? lines.map((line) => parseMaybeJson(line)) : lines;
    } else {
      value = dataType === 'json' ? parseMaybeJson(raw) : raw;
    }
  }
  const values = value === undefined ? [] : Array.isArray(value) ? value : [value];
  return { [fieldName]: value, value, values, dataType, multiple };
}

/** 외부 출력 노드: 들어온 값을 지정한 필드명으로 최종 결과에 담는다. */
function runOutputNode(
  node: GraphNode,
  edges: GraphEdge[],
  outputs: Record<string, unknown>,
  nodeInput: Record<string, unknown>
): Record<string, unknown> {
  const fieldName = configString(node, 'fieldName') ?? 'output';
  const incoming = edges.filter((edge) => edge.target === node.id);
  let value: unknown;
  if (incoming.length === 1) {
    const edge = incoming[0] as GraphEdge;
    value = resolvePath(outputs[edge.source], edge.sourceField);
  } else if (incoming.length > 1) {
    const merged: Record<string, unknown> = {};
    for (const edge of incoming) {
      const mapped = resolvePath(outputs[edge.source], edge.sourceField);
      if (edge.targetField) merged[edge.targetField] = mapped;
      else if (isRecord(mapped)) Object.assign(merged, mapped);
      else if (mapped !== undefined) merged[edge.source] = mapped;
    }
    value = merged;
  } else {
    const rest = { ...nodeInput };
    delete rest.fieldName;
    delete rest.dataType;
    value = Object.keys(rest).length > 0 ? rest : undefined;
  }
  return { [fieldName]: value };
}

export async function runGraph(
  graph: WorkflowGraph,
  input: Record<string, unknown>,
  ctx: RunContext,
  signal?: AbortSignal,
  depth = 0,
  seenWorkflows = new Set<string>()
): Promise<RunResult> {
  if (depth > 10) throw new Error('그룹 잡 중첩이 너무 깊어요.');
  const levels = topoLevels(graph.nodes, graph.edges);
  const outputs: Record<string, unknown> = {};

  for (const level of levels) {
    await Promise.all(
      level.map(async (node) => {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        ctx.onStatus(node.id, 'running');
        try {
          const nodeInput = buildNodeInput(node, input, outputs, graph.edges, ctx);
          let output: unknown;
          if (node.kind === 'input') {
            output = runInputNode(node, input);
          } else if (node.kind === 'output') {
            output = runOutputNode(node, graph.edges, outputs, nodeInput);
          } else if (node.kind === 'job') {
            if (!node.jobId) throw new Error('잡이 지정되지 않았어요.');
            if (!ctx.catalog.has(node.jobId)) {
              throw new Error(`잡을 찾을 수 없어요: ${node.jobId}`);
            }
            output = await ctx.executeAtomic(node.jobId, nodeInput);
          } else {
            const workflowId = node.workflowId ?? '';
            if (seenWorkflows.has(workflowId)) {
              throw new Error('그룹 안에 자기 자신을 참조하고 있어요.');
            }
            const saved = ctx.saved.get(workflowId);
            if (!saved) throw new Error('저장한 워크플로를 찾을 수 없어요. 다시 저장해 주세요.');
            const subCtx: RunContext = { ...ctx, onStatus: () => undefined };
            const subSeen = new Set(seenWorkflows);
            subSeen.add(workflowId);
            const subResult = await runGraph(saved.graph, nodeInput, subCtx, signal, depth + 1, subSeen);
            output = subResult.primaryOutput;
          }
          outputs[node.id] = output;
          ctx.onStatus(node.id, 'success', output);
        } catch (error) {
          const message =
            error instanceof Error ? error.message : '실행이 안 됐어요. 연결을 확인해 주세요.';
          ctx.onStatus(node.id, 'error', undefined, message);
          throw error;
        }
      })
    );
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  }

  const hasOutgoing = new Set(graph.edges.map((edge) => edge.source));
  const sinks = graph.nodes.filter((node) => !hasOutgoing.has(node.id));
  let primaryOutput: unknown = input;
  if (sinks.length === 1 && sinks[0]) {
    primaryOutput = outputs[sinks[0].id];
  } else if (sinks.length > 1) {
    const merged: Record<string, unknown> = {};
    for (const sink of sinks) {
      const value = outputs[sink.id];
      if (isRecord(value)) Object.assign(merged, value);
      else merged[sink.id] = value;
    }
    primaryOutput = merged;
  }
  return { outputs, primaryOutput };
}
