export interface SchemaProp {
  type?: string;
  enum?: string[];
  description?: string;
  minimum?: number;
  maximum?: number;
  items?: Record<string, unknown>;
  properties?: Record<string, SchemaProp>;
  required?: string[];
}

export interface JsonSchemaView {
  type?: string;
  properties?: Record<string, SchemaProp>;
  required?: string[];
  [key: string]: unknown;
}

export type JobFlowStepKind = 'client' | 'process' | 'llm' | 'external' | 'output';

export interface JobFlowStep {
  id: string;
  label: string;
  sublabel?: string;
  kind: JobFlowStepKind;
  description?: string;
}

export interface JobCatalogEntry {
  id: string;
  name: string;
  description: string;
  version: number;
  inputSchema: JsonSchemaView;
  outputSchema: JsonSchemaView;
  flow: JobFlowStep[];
}

export interface HealthBody {
  ok: boolean;
  service: string;
  jobs: number;
  upstreamConfigured: boolean;
  supabaseConfigured: boolean;
  providersConfigured?: {
    fred: boolean;
    eia: boolean;
    bls: boolean;
    cftc: boolean;
    congress: boolean;
    usda: boolean;
    fdc: boolean;
  };
  timestamp: string;
}
