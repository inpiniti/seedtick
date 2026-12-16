import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type NodeTypes,
} from '@xyflow/react';
import { ArrowRight, Loader2, Play, Plus, Save, Square, Trash2, Workflow } from 'lucide-react';
import { describeExecuteError, executeJob, fetchCatalog, fetchHealth } from './api';
import { JobNode } from './components/JobNode';
import { Badge } from './components/ui/badge';
import { Button } from './components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './components/ui/card';
import { Input } from './components/ui/input';
import { Label } from './components/ui/label';
import { Textarea } from './components/ui/textarea';
import { runGraph } from './executor';
import { cn } from './lib/utils';
import type {
  FlowEdge,
  FlowNode,
  GraphEdge,
  JobCatalogEntry,
  RunStatus,
  SavedWorkflow,
  SchemaProp,
  WorkflowGraph,
} from './types';

const TOKEN_KEY = 'api-gateway-secret';
const SAVED_KEY = 'api-gateway-workflows-v1';
const LONG_FIELDS = ['prompt', 'system', 'text', 'instructions', 'input'];
const nodeTypes: NodeTypes = { jobNode: JobNode };

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50';

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function edgeLabel(sourceField?: string, targetField?: string): string | undefined {
  if (!sourceField && !targetField) return undefined;
  return `${sourceField || '$'} → ${targetField || '전체 출력'}`;
}

function previewOutput(output: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(output) ?? String(output);
  } catch {
    text = String(output);
  }
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

function toGraph(nodes: FlowNode[], edges: FlowEdge[]): WorkflowGraph {
  return {
    nodes: nodes.map((node) => ({
      id: node.id,
      kind: node.data.kind,
      jobId: node.data.jobId,
      workflowId: node.data.workflowId,
      title: node.data.title,
      config: { ...(node.data.config ?? {}) },
      position: node.position,
    })),
    edges: edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      sourceField: edge.data?.sourceField,
      targetField: edge.data?.targetField,
    })),
  };
}

function fromGraph(graph: WorkflowGraph): { nodes: FlowNode[]; edges: FlowEdge[] } {
  return {
    nodes: graph.nodes.map((node) => ({
      id: node.id,
      type: 'jobNode',
      position: node.position,
      data: {
        kind: node.kind,
        jobId: node.jobId,
        workflowId: node.workflowId,
        title: node.title,
        config: { ...node.config },
        status: 'idle' as RunStatus,
      },
    })),
    edges: graph.edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'smoothstep',
      label: edgeLabel(edge.sourceField, edge.targetField),
      data: { sourceField: edge.sourceField, targetField: edge.targetField },
    })),
  };
}

function loadSavedWorkflows(): SavedWorkflow[] {
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as SavedWorkflow[]) : [];
  } catch {
    return [];
  }
}

function fieldKind(name: string, prop: SchemaProp): 'enum' | 'boolean' | 'number' | 'json' | 'long' | 'text' {
  if (Array.isArray(prop.enum) && prop.enum.length > 0) return 'enum';
  if (prop.type === 'boolean') return 'boolean';
  if (prop.type === 'number' || prop.type === 'integer') return 'number';
  if (prop.type === 'array' || prop.type === 'object') return 'json';
  if (LONG_FIELDS.includes(name)) return 'long';
  return 'text';
}

function SchemaField({
  name,
  prop,
  required,
  value,
  onChange,
}: {
  name: string;
  prop: SchemaProp;
  required: boolean;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const kind = fieldKind(name, prop);
  const id = `field-${name}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>
        {name}
        {required && <span className="text-destructive">*</span>}
      </Label>
      {prop.description && <p className="text-xs text-muted-foreground">{prop.description}</p>}
      {kind === 'enum' && (
        <select
          id={id}
          className={SELECT_CLASS}
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        >
          <option value="">선택 안 함</option>
          {(prop.enum ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
      {kind === 'boolean' && (
        <select
          id={id}
          className={SELECT_CLASS}
          value={value === true ? 'true' : value === false ? 'false' : ''}
          onChange={(e) =>
            onChange(e.target.value === '' ? undefined : e.target.value === 'true')
          }
        >
          <option value="">선택 안 함</option>
          <option value="true">켜기</option>
          <option value="false">끄기</option>
        </select>
      )}
      {kind === 'number' && (
        <Input
          id={id}
          type="number"
          step={prop.type === 'integer' ? '1' : 'any'}
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
      {kind === 'json' && (
        <Textarea
          id={id}
          rows={4}
          className="font-mono text-xs"
          placeholder={prop.type === 'array' ? 'JSON 배열을 입력해요' : 'JSON 객체를 입력해요'}
          value={typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
      {kind === 'long' && (
        <Textarea
          id={id}
          rows={4}
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
      {kind === 'text' && (
        <Input
          id={id}
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
    </div>
  );
}

function GroupConfigEditor({
  config,
  onChange,
}: {
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const entries = Object.entries(config);
  const setEntry = (index: number, key: string, value: string) => {
    const next: Record<string, unknown> = {};
    entries.forEach(([existingKey, existingValue], i) => {
      const nextKey = i === index ? key : existingKey;
      if (nextKey) next[nextKey] = i === index ? value : existingValue;
    });
    onChange(next);
  };

  return (
    <div className="space-y-2">
      {entries.map(([key, value], index) => (
        <div key={index} className="flex items-center gap-1.5">
          <Input
            className="w-24 shrink-0"
            value={key}
            placeholder="필드명"
            onChange={(e) => setEntry(index, e.target.value, String(value ?? ''))}
          />
          <Input
            className="min-w-0 flex-1"
            value={value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value)}
            placeholder="값"
            onChange={(e) => setEntry(index, key, e.target.value)}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="필드 지우기"
            onClick={() => {
              const next = { ...config };
              delete next[key];
              onChange(next);
            }}
          >
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          let n = entries.length + 1;
          let key = `field${n}`;
          while (key in config) {
            n += 1;
            key = `field${n}`;
          }
          onChange({ ...config, [key]: '' });
        }}
      >
        <Plus />
        필드 추가하기
      </Button>
      <p className="text-xs text-muted-foreground">
        값은 텍스트로 저장돼요. 숫자·JSON처럼 보이는 값은 실행할 때 변환해요.
      </p>
    </div>
  );
}

export default function App() {
  const reactFlow = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<FlowEdge>([]);
  const [catalog, setCatalog] = useState<JobCatalogEntry[]>([]);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [healthOk, setHealthOk] = useState<boolean | null>(null);
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) ?? '');
  const [workflowName, setWorkflowName] = useState('새 워크플로');
  const [workflowInputText, setWorkflowInputText] = useState('{}');
  const [savedWorkflows, setSavedWorkflows] = useState<SavedWorkflow[]>(loadSavedWorkflows);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [lastPrimaryText, setLastPrimaryText] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const catalogById = useMemo(
    () => new Map(catalog.map((job) => [job.id, job])),
    [catalog]
  );
  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );
  const selectedEdge = useMemo(
    () => edges.find((edge) => edge.id === selectedEdgeId) ?? null,
    [edges, selectedEdgeId]
  );
  const incomingEdges = useMemo(
    () => (selectedNode ? edges.filter((edge) => edge.target === selectedNode.id) : []),
    [edges, selectedNode]
  );

  const loadCatalog = useCallback(async () => {
    try {
      const jobs = await fetchCatalog();
      setCatalog(jobs);
      setCatalogError(null);
      const byId = new Map(jobs.map((job) => [job.id, job]));
      setNodes((prev) =>
        prev.map((node) => {
          const jobId = node.data.jobId;
          if (!jobId || node.data.inputSchema) return node;
          const entry = byId.get(jobId);
          return entry ? { ...node, data: { ...node.data, inputSchema: entry.inputSchema } } : node;
        })
      );
    } catch {
      setCatalogError('잡 목록을 불러오지 못했어요. 서버 연결을 확인해 주세요.');
    }
  }, [setNodes]);

  useEffect(() => {
    void loadCatalog();
    fetchHealth()
      .then(() => setHealthOk(true))
      .catch(() => setHealthOk(false));
  }, [loadCatalog]);

  const handleTokenChange = (value: string) => {
    setToken(value);
    if (value) localStorage.setItem(TOKEN_KEY, value);
    else localStorage.removeItem(TOKEN_KEY);
  };

  const nextPosition = useCallback(
    () => ({
      x: 80 + (nodes.length % 5) * 48,
      y: 80 + (nodes.length % 4) * 64,
    }),
    [nodes.length]
  );

  const addJobNode = (job: JobCatalogEntry) => {
    const node: FlowNode = {
      id: makeId('node'),
      type: 'jobNode',
      position: nextPosition(),
      data: {
        kind: 'job',
        jobId: job.id,
        title: job.name,
        config: {},
        inputSchema: job.inputSchema,
        status: 'idle',
      },
    };
    setNodes((prev) => [...prev, node]);
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
  };

  const addGroupNode = (saved: SavedWorkflow) => {
    const node: FlowNode = {
      id: makeId('node'),
      type: 'jobNode',
      position: nextPosition(),
      data: {
        kind: 'group',
        workflowId: saved.id,
        title: saved.name,
        config: {},
        status: 'idle',
      },
    };
    setNodes((prev) => [...prev, node]);
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
  };

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || connection.source === connection.target) {
        return;
      }
      setEdges((prev) => [
        ...prev,
        {
          id: makeId('edge'),
          source: connection.source as string,
          target: connection.target as string,
          type: 'smoothstep',
          data: {},
        },
      ]);
    },
    [setEdges]
  );

  const updateNodeConfig = useCallback(
    (nodeId: string, config: Record<string, unknown>) => {
      setNodes((prev) =>
        prev.map((node) =>
          node.id === nodeId ? { ...node, data: { ...node.data, config } } : node
        )
      );
    },
    [setNodes]
  );

  const updateEdgeData = useCallback(
    (edgeId: string, partial: { sourceField?: string; targetField?: string }) => {
      setEdges((prev) =>
        prev.map((edge) => {
          if (edge.id !== edgeId) return edge;
          const data = { ...edge.data, ...partial };
          return { ...edge, data, label: edgeLabel(data.sourceField, data.targetField) };
        })
      );
    },
    [setEdges]
  );

  const handleSave = () => {
    const name = workflowName.trim() || '새 워크플로';
    const existing = savedWorkflows.find((item) => item.name === name);
    const record: SavedWorkflow = {
      id: existing?.id ?? makeId('wf'),
      name,
      updatedAt: new Date().toISOString(),
      graph: toGraph(nodes, edges),
    };
    const next = existing
      ? savedWorkflows.map((item) => (item.id === existing.id ? record : item))
      : [...savedWorkflows, record];
    setSavedWorkflows(next);
    localStorage.setItem(SAVED_KEY, JSON.stringify(next));
  };

  const loadSaved = (saved: SavedWorkflow) => {
    const graph = fromGraph(saved.graph);
    setNodes(
      graph.nodes.map((node) => {
        const jobId = node.data.jobId;
        const entry = jobId ? catalogById.get(jobId) : undefined;
        return entry ? { ...node, data: { ...node.data, inputSchema: entry.inputSchema } } : node;
      })
    );
    setEdges(graph.edges);
    setWorkflowName(saved.name);
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    setLastPrimaryText(null);
    setRunError(null);
    window.setTimeout(() => reactFlow.fitView({ padding: 0.2 }), 60);
  };

  const deleteSaved = (id: string) => {
    const next = savedWorkflows.filter((item) => item.id !== id);
    setSavedWorkflows(next);
    localStorage.setItem(SAVED_KEY, JSON.stringify(next));
  };

  const updateNodeStatus = useCallback(
    (nodeId: string, status: RunStatus, output?: unknown, error?: string) => {
      setNodes((prev) =>
        prev.map((node) =>
          node.id === nodeId
            ? {
                ...node,
                data: {
                  ...node.data,
                  status,
                  error,
                  outputPreview:
                    output !== undefined ? previewOutput(output) : node.data.outputPreview,
                },
              }
            : node
        )
      );
    },
    [setNodes]
  );

  const handleRun = async () => {
    if (!token.trim()) {
      setRunError('실행 비밀번호를 먼저 입력해 주세요.');
      return;
    }
    let workflowInput: Record<string, unknown> = {};
    const trimmed = workflowInputText.trim();
    if (trimmed) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('객체가 아니에요');
        }
        workflowInput = parsed as Record<string, unknown>;
      } catch {
        setRunError('워크플로 입력이 JSON 객체가 아니에요. 형식을 확인해 주세요.');
        return;
      }
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setRunError(null);
    setLastPrimaryText(null);
    setNodes((prev) =>
      prev.map((node) => ({
        ...node,
        data: { ...node.data, status: 'idle' as RunStatus, error: undefined },
      }))
    );

    try {
      const result = await runGraph(
        toGraph(nodes, edges),
        workflowInput,
        {
          catalog: catalogById,
          saved: new Map(savedWorkflows.map((item) => [item.id, item])),
          executeAtomic: (jobId, input) =>
            executeJob(jobId, input, token.trim(), controller.signal).catch((error: unknown) => {
              throw new Error(describeExecuteError(error));
            }),
          onStatus: updateNodeStatus,
        },
        controller.signal
      );
      setLastPrimaryText(JSON.stringify(result.primaryOutput, null, 2));
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        setRunError('실행을 중단했어요.');
        setNodes((prev) =>
          prev.map((node) =>
            node.data.status === 'running'
              ? { ...node, data: { ...node.data, status: 'idle' as RunStatus, error: undefined } }
              : node
          )
        );
      } else {
        setRunError(error instanceof Error ? error.message : '실행이 안 됐어요.');
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  const handleStop = () => abortRef.current?.abort();

  const selectedCatalog =
    selectedNode?.data.kind === 'job'
      ? catalogById.get(selectedNode.data.jobId ?? '')
      : undefined;

  const onFormSubmit = (event: FormEvent) => event.preventDefault();

  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="flex flex-wrap items-center gap-3 border-b bg-card px-4 py-3">
        <div className="flex items-center gap-2">
          <Workflow className="size-5" />
          <span className="text-base font-semibold">잡 에디터</span>
        </div>
        <Badge variant={healthOk === null ? 'secondary' : healthOk ? 'default' : 'destructive'}>
          {healthOk === null ? '연결 확인 중' : healthOk ? '서버가 연결됐어요' : '연결이 어려워요'}
        </Badge>
        <div className="flex items-center gap-2">
          <Label htmlFor="workflowName">이름</Label>
          <Input
            id="workflowName"
            className="w-44"
            value={workflowName}
            onChange={(e) => setWorkflowName(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor="token">실행 비밀번호</Label>
          <Input
            id="token"
            type="password"
            className="w-52"
            placeholder="API_GATEWAY_SECRET"
            value={token}
            onChange={(e) => handleTokenChange(e.target.value)}
          />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" onClick={handleSave} disabled={nodes.length === 0}>
            <Save />
            저장하기
          </Button>
          {running ? (
            <Button variant="destructive" onClick={handleStop}>
              <Square />
              중단하기
            </Button>
          ) : (
            <Button onClick={() => void handleRun()} disabled={nodes.length === 0}>
              <Play />
              실행하기
            </Button>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-card p-3">
          <div>
            <h2 className="mb-2 text-sm font-semibold">잡 추가하기</h2>
            {catalogError && (
              <div className="space-y-2">
                <p className="text-sm text-destructive">{catalogError}</p>
                <Button size="sm" variant="outline" onClick={() => void loadCatalog()}>
                  다시 불러오기
                </Button>
              </div>
            )}
            {!catalogError && catalog.length === 0 && (
              <p className="text-sm text-muted-foreground">잡 목록을 불러오고 있어요</p>
            )}
            <div className="space-y-1.5">
              {catalog.map((job) => (
                <Button
                  key={job.id}
                  variant="outline"
                  className="h-auto w-full justify-start px-3 py-2 text-left"
                  onClick={() => addJobNode(job)}
                >
                  <Plus className="shrink-0" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{job.name}</span>
                    <span className="block truncate text-xs font-normal text-muted-foreground">
                      {job.id}
                    </span>
                  </span>
                </Button>
              ))}
            </div>
          </div>

          <div>
            <h2 className="mb-2 text-sm font-semibold">저장한 워크플로</h2>
            {savedWorkflows.length === 0 && (
              <p className="text-sm text-muted-foreground">
                아직 저장한 워크플로가 없어요. 캔버스를 만들고 저장해 보세요.
              </p>
            )}
            <div className="space-y-1.5">
              {savedWorkflows.map((saved) => (
                <div key={saved.id} className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    className="h-auto min-w-0 flex-1 justify-start px-2 py-1.5"
                    onClick={() => loadSaved(saved)}
                  >
                    <span className="truncate">{saved.name}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="그룹 노드로 추가하기"
                    aria-label="그룹 노드로 추가하기"
                    onClick={() => addGroupNode(saved)}
                  >
                    <Plus />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    title="삭제하기"
                    aria-label="삭제하기"
                    onClick={() => deleteSaved(saved.id)}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              + 버튼을 누르면 저장한 워크플로를 그룹 노드로 캔버스에 추가해요.
            </p>
          </div>
        </aside>

        <main className="relative min-w-0 flex-1 bg-muted/40">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={handleConnect}
            onSelectionChange={({ nodes: selectedNodes, edges: selectedEdges }) => {
              setSelectedNodeId(selectedNodes[0]?.id ?? null);
              setSelectedEdgeId(selectedEdges[0]?.id ?? null);
            }}
            nodeTypes={nodeTypes}
            fitView
            deleteKeyCode="Backspace"
          >
            <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
            <Controls showInteractive={false} />
            <MiniMap
              pannable
              zoomable
              nodeColor={(node: FlowNode) => {
                const status = node.data.status;
                if (status === 'success') return '#059669';
                if (status === 'error') return '#dc2626';
                if (status === 'running') return '#171717';
                return '#a3a3a3';
              }}
            />
            {nodes.length === 0 && (
              <Panel position="top-center">
                <Card className="w-80 max-w-[80vw] py-5">
                  <CardHeader>
                    <CardTitle>아직 노드가 없어요 📭</CardTitle>
                    <CardDescription>
                      왼쪽에서 잡을 추가한 뒤 노드 오른쪽 핸들을 끌어 연결해 보세요. 연결하면 앞 노드 결과가 다음 노드
                      입력으로 넘어가요.
                    </CardDescription>
                  </CardHeader>
                </Card>
              </Panel>
            )}
          </ReactFlow>

          {/* 빈 캔버스 안내는 아래 ReactFlow Panel로 표시해요 */}
        </main>

        <aside className="w-80 shrink-0 space-y-4 overflow-y-auto border-l bg-card p-4">
          <Card className="gap-3 py-4">
            <CardHeader className="px-4">
              <CardTitle>실행 입력</CardTitle>
              <CardDescription>워크플로 전체에 공통으로 넘길 JSON 객체예요.</CardDescription>
            </CardHeader>
            <CardContent className="px-4">
              <Textarea
                rows={4}
                className="font-mono text-xs"
                value={workflowInputText}
                onChange={(e) => setWorkflowInputText(e.target.value)}
              />
            </CardContent>
          </Card>

          {runError && (
            <Card className="gap-2 border-destructive/40 py-4">
              <CardHeader className="px-4">
                <CardTitle className="text-destructive">실행이 안 됐어요</CardTitle>
              </CardHeader>
              <CardContent className="px-4">
                <p className="text-sm break-all">{runError}</p>
              </CardContent>
            </Card>
          )}

          {lastPrimaryText !== null && (
            <Card className="gap-2 py-4">
              <CardHeader className="px-4">
                <CardTitle>최종 결과</CardTitle>
              </CardHeader>
              <CardContent className="px-4">
                <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">
                  {lastPrimaryText}
                </pre>
              </CardContent>
            </Card>
          )}

          {selectedNode && (
            <Card className="gap-3 py-4">
              <CardHeader className="px-4">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>{selectedNode.data.title}</CardTitle>
                  <Badge variant={selectedNode.data.kind === 'group' ? 'default' : 'secondary'}>
                    {selectedNode.data.kind === 'group' ? '그룹' : '잡'}
                  </Badge>
                </div>
                <CardDescription>
                  {selectedNode.data.kind === 'group'
                    ? '그룹 노드 입력값이에요'
                    : (selectedCatalog?.description ?? '잡 설명을 불러오지 못했어요')}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4 px-4">
                {selectedNode.data.kind === 'group' ? (
                  <GroupConfigEditor
                    config={selectedNode.data.config}
                    onChange={(config) => updateNodeConfig(selectedNode.id, config)}
                  />
                ) : selectedCatalog ? (
                  <form onSubmit={onFormSubmit} className="space-y-4">
                    {Object.entries(selectedCatalog.inputSchema.properties ?? {}).map(
                      ([name, prop]) => (
                        <SchemaField
                          key={name}
                          name={name}
                          prop={prop}
                          required={(selectedCatalog.inputSchema.required ?? []).includes(name)}
                          value={selectedNode.data.config[name]}
                          onChange={(value) => {
                            const next = { ...selectedNode.data.config };
                            if (value === undefined) delete next[name];
                            else next[name] = value;
                            updateNodeConfig(selectedNode.id, next);
                          }}
                        />
                      )
                    )}
                    {Object.keys(selectedCatalog.inputSchema.properties ?? {}).length === 0 && (
                      <p className="text-sm text-muted-foreground">입력 항목이 없는 잡이에요.</p>
                    )}
                  </form>
                ) : (
                  <p className="text-sm text-muted-foreground">잡 목록에서 이 잡을 찾을 수 없어요.</p>
                )}

                {incomingEdges.length > 0 && (
                  <div className="space-y-2 border-t pt-3">
                    <h3 className="text-sm font-semibold">들어오는 연결 매핑</h3>
                    {incomingEdges.map((edge) => {
                      const source = nodes.find((node) => node.id === edge.source);
                      return (
                        <div key={edge.id} className="space-y-1.5 rounded-md bg-muted/60 p-2">
                          <p className="text-xs font-medium">{source?.data.title ?? edge.source}</p>
                          <div className="flex items-center gap-1.5">
                            <Input
                              className="min-w-0 flex-1 font-mono text-xs"
                              placeholder="출처 필드 (예: text)"
                              value={edge.data?.sourceField ?? ''}
                              onChange={(e) =>
                                updateEdgeData(edge.id, { sourceField: e.target.value })
                              }
                            />
                            <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                            <Input
                              className="min-w-0 flex-1 font-mono text-xs"
                              placeholder="대상 필드 (예: prompt)"
                              value={edge.data?.targetField ?? ''}
                              onChange={(e) =>
                                updateEdgeData(edge.id, { targetField: e.target.value })
                              }
                            />
                          </div>
                          <p className="text-xs text-muted-foreground">
                            비워 두면 앞 노드 출력 전체를 넘겨요.
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                {selectedNode.data.error && (
                  <p className="text-sm break-all text-destructive">{selectedNode.data.error}</p>
                )}
                {selectedNode.data.outputPreview && (
                  <div>
                    <h3 className="mb-1 text-sm font-semibold">노드 출력</h3>
                    <pre className="max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">
                      {selectedNode.data.outputPreview}
                    </pre>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {selectedEdge && !selectedNode && (
            <Card className="gap-3 py-4">
              <CardHeader className="px-4">
                <CardTitle>연결 설정</CardTitle>
                <CardDescription>
                  {nodes.find((n) => n.id === selectedEdge.source)?.data.title ?? selectedEdge.source}
                  {' → '}
                  {nodes.find((n) => n.id === selectedEdge.target)?.data.title ?? selectedEdge.target}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 px-4">
                <div className="space-y-1.5">
                  <Label htmlFor="edgeSourceField">출처 필드</Label>
                  <Input
                    id="edgeSourceField"
                    className="font-mono text-xs"
                    placeholder="예: text (비우면 전체 출력)"
                    value={selectedEdge.data?.sourceField ?? ''}
                    onChange={(e) => updateEdgeData(selectedEdge.id, { sourceField: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edgeTargetField">대상 필드</Label>
                  <Input
                    id="edgeTargetField"
                    className="font-mono text-xs"
                    placeholder="예: prompt (비우면 전체 펼치기)"
                    value={selectedEdge.data?.targetField ?? ''}
                    onChange={(e) => updateEdgeData(selectedEdge.id, { targetField: e.target.value })}
                  />
                </div>
                <Button
                  variant="destructive"
                  className="w-full"
                  onClick={() => {
                    setEdges((prev) => prev.filter((edge) => edge.id !== selectedEdge.id));
                    setSelectedEdgeId(null);
                  }}
                >
                  <Trash2 />
                  연결 끊기
                </Button>
              </CardContent>
            </Card>
          )}

          {!selectedNode && !selectedEdge && (
            <Card className="gap-2 py-4">
              <CardHeader className="px-4">
                <CardTitle>사용 방법</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5 px-4 text-sm text-muted-foreground">
                <p>1. 왼쪽에서 잡을 추가해요.</p>
                <p>2. 노드 오른쪽 핸들을 끌어 다음 노드에 연결해요.</p>
                <p>3. 노드를 클릭하면 입력값을 설정해요.</p>
                <p>4. 연결을 클릭하면 필드 매핑을 바꿔요.</p>
                <p>5. 실행 버튼을 누르면 위에서 아래 순서로 실행해요.</p>
                {running && (
                  <p className="flex items-center gap-1.5 pt-1 text-foreground">
                    <Loader2 className="size-4 animate-spin" /> 실행 중이에요
                  </p>
                )}
              </CardContent>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}
