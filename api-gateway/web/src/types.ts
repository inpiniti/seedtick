import type { Edge, Node } from '@xyflow/react';

export interface SchemaProp {
  type?: string;
  enum?: string[];
  description?: string;
}

export interface JobCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: number;
  inputSchema: {
    type?: string;
    properties?: Record<string, SchemaProp>;
    required?: string[];
  };
  outputSchema: Record<string, unknown>;
}

/** 게이트웨이 GET /models 정규화 모델 (api-gateway 서버가 프록시해 준다). */
export interface GatewayModel {
  id: string;
  name: string;
  /** 업스트림 제공사 식별자 (reportist|orcarouter). 서버가 스탬프한다. */
  provider?: string;
  providerName?: string;
  modality?: string;
  inputModalities: string[];
  outputModalities: string[];
  isImageGenerationModel?: boolean;
  isSpeechGenerationModel?: boolean;
  isTranscriptionModel?: boolean;
  supportedEfforts?: string[];
  defaultEffort?: string;
  reasoningMandatory?: boolean;
  supportsReasoning?: boolean;
  supportsTools?: boolean;
  supportsStructuredOutput?: boolean;
  reasoningToggle?: boolean;
  supportedParameters?: string[];
  contextLength?: number;
}

export type NodeKind = 'job' | 'group' | 'input' | 'output';

/** 외부 입/출력 노드가 주고받는 값의 종류 */
export type ExternalDataType = 'text' | 'image' | 'video' | 'audio' | 'json';
export type RunStatus = 'idle' | 'running' | 'success' | 'error';

export interface JobNodeData {
  [key: string]: unknown;
  kind: NodeKind;
  jobId?: string;
  workflowId?: string;
  title: string;
  config: Record<string, unknown>;
  inputSchema?: JobCatalogEntry['inputSchema'];
  status?: RunStatus;
  outputPreview?: string;
  error?: string;
}

export interface FlowEdgeData {
  [key: string]: unknown;
  sourceField?: string;
  targetField?: string;
}

export type FlowNode = Node<JobNodeData>;
export type FlowEdge = Edge<FlowEdgeData>;

export interface GraphNode {
  id: string;
  kind: NodeKind;
  jobId?: string;
  workflowId?: string;
  title: string;
  config: Record<string, unknown>;
  position: { x: number; y: number };
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  sourceField?: string;
  targetField?: string;
}

export interface WorkflowGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface SavedWorkflow {
  id: string;
  name: string;
  updatedAt: string;
  graph: WorkflowGraph;
}
