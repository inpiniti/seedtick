import type {
  AppSettings,
  AtomDetail,
  AtomSummary,
  AutoSyncState,
  ClinicData,
  DashboardData,
  DomainNode,
  DrillMode,
  DrillNextResponse,
  DroppedItem,
  IngestJob,
  LLMProviderId,
  LearningSettings,
  SearchResult,
  SourceInfo,
  SubmitResponse,
  TutorSession,
} from '@shared/types';

const BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '';

export class ApiError extends Error {
  status: number;
  detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const text = await response.text();
  const data = text ? (JSON.parse(text) as unknown) : null;
  if (!response.ok) {
    const payload = data as { error?: string; detail?: string } | null;
    throw new ApiError(
      response.status,
      payload?.error ?? `요청에 실패했어요. (${response.status})`,
      payload?.detail
    );
  }
  return data as T;
}

function json(body: unknown): RequestInit {
  return { method: 'POST', body: JSON.stringify(body) };
}

export const api = {
  dashboard: () => request<DashboardData>('/api/dashboard'),

  drillNext: (body: {
    domain?: string;
    mode?: DrillMode;
    atomId?: string;
    clinicOnly?: boolean;
  }) => request<DrillNextResponse>('/api/drill/next', json(body)),

  drillSubmit: (body: {
    atomId: string;
    questionId: string;
    answer: string;
    responseMs: number;
    usedHint?: boolean;
    didNotKnow?: boolean;
    selfReportedGuess?: boolean;
  }) => request<SubmitResponse>('/api/drill/submit', json(body)),

  drillOverride: (body: {
    atomId: string;
    action: 'guess-again' | 'easy-mastered' | 'suspend' | 'unsuspend' | 'defer';
  }) =>
    request<{ ok: true; dueAt: string | null; suspended: boolean; mastered: boolean }>(
      '/api/drill/override',
      json(body)
    ),

  tutorLatest: (atomId?: string) =>
    request<TutorSession & { originalAnswer: string; atomDetail: AtomDetail | null }>(
      `/api/tutor/latest${atomId ? `?atomId=${encodeURIComponent(atomId)}` : ''}`
    ),

  tutorSession: (sessionId: string) =>
    request<TutorSession & { originalAnswer: string; atomDetail: AtomDetail | null }>(
      `/api/tutor/${encodeURIComponent(sessionId)}`
    ),

  tutorMessage: (sessionId: string, body: { message?: string; gear?: string }) =>
    request<TutorSession & { originalAnswer: string; atomDetail: AtomDetail | null }>(
      `/api/tutor/${encodeURIComponent(sessionId)}/message`,
      json(body)
    ),

  tutorMicroCheck: (sessionId: string) =>
    request<{
      question: {
        id: string;
        stem: string;
        type: string;
        stage: number;
        codeSnippet: string | null;
        choices: { key: string; text: string; distractorReason?: string | null }[] | null;
        hint: string | null;
      };
      passed: boolean | null;
      attempts: number;
    }>(`/api/tutor/${encodeURIComponent(sessionId)}/micro-check`),

  tutorMicroSubmit: (sessionId: string, answer: string) =>
    request<{
      passed: boolean;
      scorePercent: number | null;
      feedbackMd: string;
      attempts: number;
      nextDueAt: string | null;
      session: TutorSession & { originalAnswer: string; atomDetail: AtomDetail | null };
    }>(`/api/tutor/${encodeURIComponent(sessionId)}/micro-check`, json({ answer })),

  domains: () => request<DomainNode[]>('/api/kb/domains'),

  atoms: (params: {
    domain?: string;
    subdomain?: string;
    quality?: string;
    limit?: number;
    offset?: number;
    orderBy?: string;
  }) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value != null && value !== '') query.set(key, String(value));
    }
    return request<{ atoms: AtomSummary[]; total: number; limit: number; offset: number }>(
      `/api/kb/atoms?${query.toString()}`
    );
  },

  search: (q: string) =>
    request<{ results: SearchResult[] }>(`/api/kb/search?q=${encodeURIComponent(q)}`),

  atom: (atomId: string) => request<AtomDetail>(`/api/kb/atoms/${encodeURIComponent(atomId)}`),

  clinic: () => request<ClinicData>('/api/clinic'),

  settings: () => request<AppSettings>('/api/settings'),

  saveLLM: (body: {
    provider: LLMProviderId;
    baseUrl?: string;
    apiKey?: string;
    fastModel?: string;
    smartModel?: string;
    enabled?: boolean;
    keepApiKey?: boolean;
  }) => request<{ llm: AppSettings['llm'] }>('/api/settings/llm', { ...json(body), method: 'PUT' }),

  pingLLM: () =>
    request<{ ping: NonNullable<AppSettings['llm']['lastPing']>; llm: AppSettings['llm'] }>(
      '/api/settings/llm/ping',
      json({})
    ),

  saveLearning: (body: Partial<LearningSettings>) =>
    request<{ learning: LearningSettings }>('/api/settings/learning', {
      ...json(body),
      method: 'PUT',
    }),

  sources: () =>
    request<{
      sources: SourceInfo[];
      jobs: IngestJob[];
      autoSync: AutoSyncState;
      registry: { id: string; repo: string; note: string; maxDocs: number; extractMode: string }[];
    }>('/api/sources'),

  checkSourceUpdates: () => request<{ started: boolean }>('/api/sources/check-updates', json({})),

  jobs: () => request<{ jobs: IngestJob[] }>('/api/sources/jobs'),

  syncSource: (sourceId: string, force = false) =>
    request<{ started: boolean; source: SourceInfo | null; job: IngestJob | null }>(
      `/api/sources/${encodeURIComponent(sourceId)}/sync`,
      json({ force })
    ),

  syncAll: (force = false) =>
    request<{ started: boolean; sources: string[] }>('/api/sources/sync-all', json({ force })),

  dropped: (sourceId?: string) =>
    request<{ items: DroppedItem[] }>(
      `/api/sources/dropped?limit=200${sourceId ? `&sourceId=${encodeURIComponent(sourceId)}` : ''}`
    ),

  audit: () =>
    request<{
      totals: Record<string, number>;
      sources: {
        id: string;
        name: string;
        documents: number;
        atoms: number;
        outlines: number;
        dropped: number;
        coveragePct: number;
      }[];
    }>('/api/sources/audit'),
};

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return '알 수 없는 오류가 발생했어요.';
}
