// 브라우저 → 로컬 kids-music-studio API 클라이언트

import type {
  AlbumPlan,
  ImageAsset,
  MusicQuota,
  OutputConfig,
  Project,
  ProjectSummary,
  PublicSettings,
  RenderJob,
  SystemInfo,
  TimelineConfig,
  TrackState,
} from '../shared/types.ts';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError('로컬 서버에 연결하지 못했어요. bun run dev:api가 실행 중인지 확인해 주세요.', 0);
  }
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    const record = (body ?? {}) as { error?: string; code?: string };
    throw new ApiError(record.error || `요청에 실패했어요 (HTTP ${response.status})`, response.status, record.code);
  }
  return body as T;
}

function jsonInit(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

export const api = {
  system: () => request<SystemInfo>('/api/system'),
  getSettings: () => request<{ settings: PublicSettings }>('/api/settings'),
  saveSettings: (body: { gatewayUrl?: string | null; gatewaySecret?: string | null }) =>
    request<{ ok: true; settings: PublicSettings; gatewayConfigured: boolean }>('/api/settings', jsonInit('PATCH', body)),
  testSettings: () =>
    request<{ ok: true; message: string; quota: { total_remaining_seconds: number; available_key_count: number; key_count: number } }>(
      '/api/settings/test',
      jsonInit('POST', {})
    ),
  presets: () => request<{ themeSuggestions: string[] }>('/api/presets'),
  quota: (refresh = false) => request<MusicQuota>(`/api/music/quota${refresh ? '?refresh=1' : ''}`),

  listProjects: () => request<{ projects: ProjectSummary[] }>('/api/projects'),
  createProject: (name?: string) => request<{ project: Project }>('/api/projects', jsonInit('POST', { name })),
  getProject: (id: string) => request<{ project: Project }>(`/api/projects/${id}`).then((r) => r.project),
  patchProject: (
    id: string,
    patch: { name?: string; themeKo?: string; timeline?: Partial<TimelineConfig>; output?: Partial<OutputConfig> }
  ) => request<{ project: Project }>(`/api/projects/${id}`, jsonInit('PATCH', patch)).then((r) => r.project),
  deleteProject: (id: string) => request<{ ok: true }>(`/api/projects/${id}`, { method: 'DELETE' }),

  plan: (id: string, body: { themeKo: string; trackCount: number; sceneCount: number }) =>
    request<{ project: Project; plan: AlbumPlan }>(`/api/projects/${id}/plan`, jsonInit('POST', body)),

  startMusic: (id: string, body: { trackIds?: string[]; seconds?: number; regenerate?: boolean }) =>
    request<{ ok: true; trackIds: string[] }>(`/api/projects/${id}/music`, jsonInit('POST', body)),
  cancelMusic: (id: string) => request<{ ok: true; cancelled: boolean }>(`/api/projects/${id}/music/cancel`, jsonInit('POST', {})),
  updateTrack: (id: string, trackId: string, patch: Partial<TrackState>) =>
    request<{ track: TrackState }>(`/api/projects/${id}/music/${trackId}`, jsonInit('PATCH', patch)),
  deleteTrack: (id: string, trackId: string) =>
    request<{ ok: true }>(`/api/projects/${id}/music/${trackId}`, { method: 'DELETE' }),
  reorderTracks: (id: string, order: string[]) =>
    request<{ ok: true }>(`/api/projects/${id}/music/reorder`, jsonInit('POST', { order })),

  uploadImages: (id: string, files: File[]) => {
    const form = new FormData();
    for (const file of files) form.append('files', file, file.name || 'image.png');
    return request<{ images: ImageAsset[]; skipped: Array<{ name: string; reason?: string }>; project: Project }>(
      `/api/projects/${id}/images`,
      { method: 'POST', body: form }
    );
  },
  updateImage: (id: string, imageId: string, patch: { labelKo?: string; promptEn?: string; isThumbnail?: boolean }) =>
    request<{ image: ImageAsset }>(`/api/projects/${id}/images/${imageId}`, jsonInit('PATCH', patch)),
  deleteImage: (id: string, imageId: string) =>
    request<{ ok: true }>(`/api/projects/${id}/images/${imageId}`, { method: 'DELETE' }),
  reorderImages: (id: string, order: string[]) =>
    request<{ ok: true }>(`/api/projects/${id}/images/reorder`, jsonInit('POST', { order })),

  startLoopClip: (id: string, imageId: string, body: { promptEn?: string; seconds?: number } = {}) =>
    request<{ ok: true }>(`/api/projects/${id}/images/${imageId}/clip`, jsonInit('POST', body)),
  cancelLoopClip: (id: string, imageId: string) =>
    request<{ ok: true; cancelled: boolean }>(`/api/projects/${id}/images/${imageId}/clip/cancel`, jsonInit('POST', {})),

  buildThumbnail: (id: string, body: { imageId?: string; title?: string } = {}) =>
    request<{ ok: true; fileName: string; url: string }>(`/api/projects/${id}/thumbnail`, jsonInit('POST', body)),

  startRender: (id: string, body: { resolution?: string; encoder?: string; crf?: number } = {}) =>
    request<{ job: RenderJob; project: Project }>(`/api/projects/${id}/renders`, jsonInit('POST', body)),
  cancelRender: (id: string) => request<{ ok: true; cancelled: boolean }>(`/api/projects/${id}/renders/cancel`, jsonInit('POST', {})),
  deleteRender: (id: string, jobId: string) =>
    request<{ ok: true }>(`/api/projects/${id}/renders/${jobId}`, { method: 'DELETE' }),

  youtubePack: (id: string) =>
    request<{
      overlayTitle: string;
      titles: string[];
      description: string;
      tags: string[];
      tagsLine: string;
      hashtagsLine: string;
      pinnedComment: string;
      durationLabel: string;
      durationTextKo: string;
    }>(`/api/projects/${id}/youtube-pack`),
};

export function fileUrl(projectId: string, subdir: 'audio' | 'images' | 'clips' | 'outputs', fileName: string, download = false): string {
  const encoded = fileName.split('/').map(encodeURIComponent).join('/');
  return `/api/projects/${projectId}/files/${subdir}/${encoded}${download ? '?download=1' : ''}`;
}

export function subscribeProjectEvents(projectId: string, onProject: (project: Project) => void): () => void {
  const source = new EventSource(`/api/projects/${projectId}/events`);
  const handler = (event: MessageEvent) => {
    try {
      const project = JSON.parse(event.data) as Project;
      if (project && project.id) onProject(project);
    } catch {
      // 무시
    }
  };
  source.addEventListener('project', handler as EventListener);
  return () => {
    source.removeEventListener('project', handler as EventListener);
    source.close();
  };
}
