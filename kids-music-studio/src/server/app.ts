// kids-music-studio 로컬 API 서버 — Bun.serve handler.
// 라우팅만 담당하고 실제 로직은 도메인 서비스에 위임한다.

import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  DEFAULT_THEME_KO,
  MUSIC_SECONDS_DEFAULT,
  SCENE_COUNT_DEFAULT,
  SCENE_COUNT_MAX,
  SCENE_COUNT_MIN,
  TRACK_COUNT_DEFAULT,
  TRACK_COUNT_MAX,
  TRACK_COUNT_MIN,
  THEME_SUGGESTIONS,
} from '../shared/presets.ts';
import { buildTimeline } from '../shared/timeline.ts';
import type { OutputConfig, Project, TimelineConfig } from '../shared/types.ts';
import type { ServerEnv } from './config/env.ts';
import { GatewayClient, GatewayError } from './domain/gateway/GatewayClient.ts';
import { ImageService } from './domain/images/ImageService.ts';
import { FfmpegRunner, FfmpegUnavailableError } from './domain/media/Ffmpeg.ts';
import { MusicService } from './domain/music/MusicService.ts';
import { PlannerService } from './domain/planner/PlannerService.ts';
import { EventBus } from './domain/project/EventBus.ts';
import { ProjectNotFoundError, ProjectStore, defaultOutput, defaultTimeline, isValidProjectId } from './domain/project/ProjectStore.ts';
import { SettingsStore } from './domain/settings/SettingsStore.ts';
import { RenderManager } from './domain/render/RenderManager.ts';
import { defaultDurationLabel, renderThumbnailPng } from './domain/thumbnail/ThumbnailRenderer.ts';
import { LoopClipService } from './domain/video/LoopClipService.ts';
import { buildUploadPackText, buildYoutubePack } from './domain/youtube/YoutubePack.ts';

export interface AppDeps {
  env: ServerEnv;
  fetcher?: typeof fetch;
}

export interface AppServices {
  store: ProjectStore;
  bus: EventBus;
  gateway: GatewayClient;
  ffmpeg: FfmpegRunner;
  planner: PlannerService;
  music: MusicService;
  images: ImageService;
  clips: LoopClipService;
  renders: RenderManager;
  settings: SettingsStore;
  env: ServerEnv;
}

const MAX_JSON_BYTES = 2 * 1024 * 1024;

export function createServices(deps: AppDeps): AppServices {
  const { env } = deps;
  const store = new ProjectStore(env.dataDir);
  const settings = new SettingsStore(env.dataDir);
  const effective = settings.resolve(env);
  const bus = new EventBus();
  const gateway = new GatewayClient({
    baseUrl: effective.baseUrl,
    secret: effective.secret,
    fetcher: deps.fetcher,
  });
  const ffmpeg = new FfmpegRunner(env.ffmpegPath);
  const planner = new PlannerService(gateway);
  const music = new MusicService(store, gateway, bus, ffmpeg);
  const images = new ImageService(store, bus);
  const clips = new LoopClipService(store, gateway, images, bus);
  const renders = new RenderManager(store, ffmpeg, bus);
  return { store, bus, gateway, ffmpeg, planner, music, images, clips, renders, settings, env };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

function errorResponse(message: string, status = 400, code?: string): Response {
  return json({ error: message, ...(code ? { code } : {}) }, status);
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

async function readJsonBody<T>(request: Request): Promise<T | null> {
  const text = await request.text();
  if (!text.trim()) return {} as T;
  if (text.length > MAX_JSON_BYTES) throw new HttpError('요청 본문이 너무 커요.', 413);
  try {
    const parsed = JSON.parse(text) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as T;
    throw new HttpError('JSON 객체 본문이 필요해요.', 400);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError('JSON 본문을 해석할 수 없어요.', 400);
  }
}

class HttpError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export function createApiHandler(deps: AppDeps): (request: Request) => Promise<Response> {
  const services = createServices(deps);
  const { store, bus, gateway, ffmpeg, planner, music, images, clips, renders, settings, env } = services;

  const requireProject = (id: string): Project => {
    if (!isValidProjectId(id)) throw new HttpError('프로젝트 ID가 올바르지 않아요.', 400);
    if (!store.exists(id)) throw new ProjectNotFoundError(id);
    return store.load(id);
  };

  const projectRoutes = async (request: Request, url: URL, segments: string[]): Promise<Response | null> => {
    const method = request.method.toUpperCase();
    // segments: ['api', 'projects', '<projectId>', ...rest]
    const projectId = segments[2];
    const rest = segments.slice(3);
    if (!projectId) return null;
    if (!isValidProjectId(projectId)) return errorResponse('프로젝트 ID가 올바르지 않아요.', 400);

    // GET /api/projects/:id/events (SSE)
    if (method === 'GET' && rest.length === 1 && rest[0] === 'events') {
      if (!store.exists(projectId)) return errorResponse('프로젝트를 찾을 수 없어요.', 404);
      return bus.toResponse(request, projectId);
    }

    // GET /api/projects/:id/timeline
    if (method === 'GET' && rest.length === 1 && rest[0] === 'timeline') {
      const project = requireProject(projectId);
      const timeline = buildTimeline({ tracks: project.tracks, images: project.images, timeline: project.timeline });
      return json({ timeline });
    }

    // GET /api/projects/:id/youtube-pack (JSON 또는 txt)
    if (method === 'GET' && rest.length === 1 && rest[0] === 'youtube-pack') {
      const project = requireProject(projectId);
      const pack = buildYoutubePack(project);
      if (url.searchParams.get('format') === 'text') {
        return new Response(buildUploadPackText(project, pack), {
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Content-Disposition': `attachment; filename="youtube-upload-pack.txt"; filename*=UTF-8''${encodeURIComponent('youtube-upload-pack.txt')}`,
          },
        });
      }
      return json(pack);
    }

    // POST /api/projects/:id/plan
    if (method === 'POST' && rest.length === 1 && rest[0] === 'plan') {
      const project = requireProject(projectId);
      const body = (await readJsonBody<{ themeKo?: string; trackCount?: number; sceneCount?: number }>(request)) ?? {};
      const themeKo = (body.themeKo ?? project.themeKo ?? DEFAULT_THEME_KO).trim() || DEFAULT_THEME_KO;
      const trackCount = clampInt(body.trackCount, TRACK_COUNT_DEFAULT, TRACK_COUNT_MIN, TRACK_COUNT_MAX);
      const sceneCount = clampInt(body.sceneCount, SCENE_COUNT_DEFAULT, SCENE_COUNT_MIN, SCENE_COUNT_MAX);
      const plan = await planner.plan({ themeKo, trackCount, sceneCount, signal: request.signal });
      const seconds = project.tracks[0]?.seconds ?? MUSIC_SECONDS_DEFAULT;
      store.update(projectId, (draft) => {
        draft.themeKo = themeKo;
        draft.plan = plan;
        draft.tracks = plan.music.tracks.map((track, index) => ({
          id: `track-${index + 1}-${Math.random().toString(36).slice(2, 8)}`,
          index,
          titleKo: track.titleKo,
          titleEn: track.titleEn,
          promptEn: track.promptEn,
          seconds,
          status: 'queued',
        }));
        if (!draft.timeline.overlayTitle || draft.timeline.overlayTitle === defaultTimeline().overlayTitle) {
          draft.timeline.overlayTitle = plan.youtube.overlayTitle || draft.timeline.overlayTitle;
        }
      });
      const updated = store.load(projectId);
      bus.publish(projectId, 'project', updated);
      return json({ project: updated, plan });
    }

    // POST /api/projects/:id/music  (배치 생성 시작)
    if (method === 'POST' && rest.length === 1 && rest[0] === 'music') {
      requireProject(projectId);
      const body = (await readJsonBody<{ trackIds?: string[]; seconds?: number; concurrency?: number; regenerate?: boolean }>(request)) ?? {};
      const result = music.startBatch(projectId, {
        trackIds: Array.isArray(body.trackIds) ? body.trackIds.filter((v): v is string => typeof v === 'string') : undefined,
        seconds: typeof body.seconds === 'number' ? body.seconds : undefined,
        concurrency: typeof body.concurrency === 'number' ? body.concurrency : env.musicConcurrency,
        regenerate: body.regenerate === true,
      });
      if (!result.started) return errorResponse(result.message ?? '음악 생성을 시작할 수 없어요.', 409);
      return json({ ok: true, trackIds: result.trackIds });
    }

    // POST /api/projects/:id/music/cancel
    if (method === 'POST' && rest.length === 2 && rest[0] === 'music' && rest[1] === 'cancel') {
      requireProject(projectId);
      return json({ ok: true, cancelled: music.cancel(projectId) });
    }

    // POST /api/projects/:id/music/reorder
    if (method === 'POST' && rest.length === 2 && rest[0] === 'music' && rest[1] === 'reorder') {
      requireProject(projectId);
      const body = (await readJsonBody<{ order?: string[] }>(request)) ?? {};
      if (!Array.isArray(body.order)) return errorResponse('order 배열이 필요해요.', 400);
      music.reorder(projectId, body.order.filter((v): v is string => typeof v === 'string'));
      return json({ ok: true });
    }

    // PATCH / DELETE /api/projects/:id/music/:trackId
    if (rest.length === 2 && rest[0] === 'music') {
      requireProject(projectId);
      const trackId = rest[1];
      if (method === 'PATCH') {
        const body = (await readJsonBody<Record<string, unknown>>(request)) ?? {};
        const patch: Record<string, unknown> = {};
        if (typeof body.titleKo === 'string') patch.titleKo = body.titleKo;
        if (typeof body.titleEn === 'string') patch.titleEn = body.titleEn;
        if (typeof body.promptEn === 'string') patch.promptEn = body.promptEn;
        if (typeof body.seconds === 'number') patch.seconds = body.seconds;
        if (typeof body.bpm === 'number') patch.bpm = body.bpm;
        if (body.bpm === null || body.bpm === '') patch.bpm = null;
        if (typeof body.firstBeatSec === 'number') patch.firstBeatSec = body.firstBeatSec;
        if (typeof body.seed === 'number') patch.seed = body.seed;
        const updated = music.updateTrack(projectId, trackId, patch);
        if (!updated) return errorResponse('곡을 찾을 수 없어요.', 404);
        return json({ track: updated });
      }
      if (method === 'DELETE') {
        const removed = music.removeTrack(projectId, trackId);
        if (!removed) return errorResponse('곡을 찾을 수 없어요.', 404);
        return json({ ok: true });
      }
    }

    // POST /api/projects/:id/images  (multipart 파일 업로드 또는 JSON base64/dataUrl)
    if (method === 'POST' && rest.length === 1 && rest[0] === 'images') {
      requireProject(projectId);
      const contentType = request.headers.get('content-type') ?? '';
      if (contentType.includes('multipart/form-data')) {
        const form = await request.formData();
        const entries = form.getAll('files').filter((item): item is File => item instanceof File);
        const single = form.get('file');
        if (single instanceof File) entries.push(single);
        if (entries.length === 0) return errorResponse('이미지 파일(files)이 필요해요.', 400);
        const labelKo = typeof form.get('labelKo') === 'string' ? (form.get('labelKo') as string) : undefined;
        const promptEn = typeof form.get('promptEn') === 'string' ? (form.get('promptEn') as string) : undefined;
        const added = [];
        const skipped = [];
        for (const file of entries) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const result = await images.addImage(projectId, {
            bytes,
            originalName: file.name,
            mimeType: file.type,
            labelKo: added.length === 0 ? labelKo : undefined,
            promptEn: added.length === 0 ? promptEn : undefined,
          });
          if (result.skipped) skipped.push({ name: file.name, reason: result.reason });
          else added.push(result.image);
        }
        if (added.length === 0 && skipped.length > 0) {
          return errorResponse(skipped[0].reason ?? '이미지를 추가하지 못했어요.', 400);
        }
        return json({ images: added, skipped, project: store.load(projectId) });
      }

      const body = (await readJsonBody<{ dataUrl?: string; bytesBase64?: string; fileName?: string; labelKo?: string; promptEn?: string; mimeType?: string }>(request)) ?? {};
      const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
      let bytes: Uint8Array;
      let mimeType = body.mimeType;
      if (dataUrl.startsWith('data:')) {
        const match = dataUrl.match(/^data:([^;]+);base64,(.*)$/s);
        if (!match) return errorResponse('dataUrl 형식이 올바르지 않아요.', 400);
        mimeType = match[1];
        bytes = new Uint8Array(Buffer.from(match[2], 'base64'));
      } else if (typeof body.bytesBase64 === 'string' && body.bytesBase64) {
        bytes = new Uint8Array(Buffer.from(body.bytesBase64, 'base64'));
      } else {
        return errorResponse('dataUrl 또는 bytesBase64가 필요해요.', 400);
      }
      const result = await images.addImage(projectId, {
        bytes,
        mimeType,
        originalName: body.fileName,
        labelKo: body.labelKo,
        promptEn: body.promptEn,
      });
      if (result.skipped) return errorResponse(result.reason ?? '이미지를 추가하지 못했어요.', 400);
      return json({ image: result.image, project: store.load(projectId) });
    }

    // POST /api/projects/:id/images/reorder
    if (method === 'POST' && rest.length === 2 && rest[0] === 'images' && rest[1] === 'reorder') {
      requireProject(projectId);
      const body = (await readJsonBody<{ order?: string[] }>(request)) ?? {};
      if (!Array.isArray(body.order)) return errorResponse('order 배열이 필요해요.', 400);
      images.reorder(projectId, body.order.filter((v): v is string => typeof v === 'string'));
      return json({ ok: true });
    }

    // PATCH / DELETE /api/projects/:id/images/:imageId
    if (rest.length === 2 && rest[0] === 'images') {
      requireProject(projectId);
      const imageId = rest[1];
      if (method === 'PATCH') {
        const body = (await readJsonBody<{ labelKo?: string; promptEn?: string; isThumbnail?: boolean }>(request)) ?? {};
        const updated = images.updateImage(projectId, imageId, body);
        if (!updated) return errorResponse('이미지를 찾을 수 없어요.', 404);
        return json({ image: updated });
      }
      if (method === 'DELETE') {
        const removed = await images.removeImage(projectId, imageId);
        if (!removed) return errorResponse('이미지를 찾을 수 없어요.', 404);
        return json({ ok: true });
      }
    }

    // POST /api/projects/:id/images/:imageId/clip  (Phase 5 루프 영상 생성)
    if (method === 'POST' && rest.length === 3 && rest[0] === 'images' && rest[2] === 'clip') {
      requireProject(projectId);
      const body = (await readJsonBody<{ promptEn?: string; seconds?: number; seed?: number }>(request)) ?? {};
      const result = clips.start(projectId, rest[1], {
        promptEn: typeof body.promptEn === 'string' ? body.promptEn : undefined,
        seconds: typeof body.seconds === 'number' ? body.seconds : undefined,
        seed: typeof body.seed === 'number' ? body.seed : undefined,
      });
      if (!result.started) return errorResponse(result.message ?? '루프 영상 생성을 시작할 수 없어요.', 409);
      return json({ ok: true });
    }

    // POST /api/projects/:id/images/:imageId/clip/cancel
    if (method === 'POST' && rest.length === 4 && rest[0] === 'images' && rest[2] === 'clip' && rest[3] === 'cancel') {
      requireProject(projectId);
      return json({ ok: true, cancelled: clips.cancel(projectId, rest[1]) });
    }

    // PATCH / DELETE /api/projects/:id  (이름·테마·타임라인·출력 설정)
    if (rest.length === 0) {
      if (method === 'PATCH') {
        const project = requireProject(projectId);
        const body = (await readJsonBody<{
          name?: string;
          themeKo?: string;
          timeline?: Partial<TimelineConfig>;
          output?: Partial<OutputConfig>;
        }>(request)) ?? {};
        store.update(projectId, (draft) => {
          if (typeof body.name === 'string' && body.name.trim()) draft.name = body.name.trim().slice(0, 80);
          if (typeof body.themeKo === 'string') draft.themeKo = body.themeKo.trim().slice(0, 200);
          if (body.timeline && typeof body.timeline === 'object') {
            const next = { ...draft.timeline };
            const t = body.timeline;
            if (t.loopMode === 'x1' || t.loopMode === 'repeat' || t.loopMode === 'target') next.loopMode = t.loopMode;
            if (typeof t.repeatCount === 'number') next.repeatCount = clampInt(t.repeatCount, next.repeatCount, 1, 30);
            if (typeof t.targetMinutes === 'number') next.targetMinutes = clampInt(t.targetMinutes, next.targetMinutes, 1, 180);
            if (typeof t.beatsPerSlide === 'number') next.beatsPerSlide = clampInt(t.beatsPerSlide, next.beatsPerSlide, 1, 64);
            if (typeof t.crossfadeSec === 'number') next.crossfadeSec = Math.min(5, Math.max(0, Math.round(t.crossfadeSec * 10) / 10));
            if (Array.isArray(t.selectedTrackIds)) next.selectedTrackIds = t.selectedTrackIds.filter((v): v is string => typeof v === 'string');
            if (typeof t.showOverlay === 'boolean') next.showOverlay = t.showOverlay;
            if (typeof t.overlayTitle === 'string') next.overlayTitle = t.overlayTitle.slice(0, 60);
            if (t.transition === 'cut' || t.transition === 'fade') next.transition = t.transition;
            draft.timeline = next;
          }
          if (body.output && typeof body.output === 'object') {
            const next = { ...draft.output };
            const o = body.output;
            if (o.resolution === '1080p' || o.resolution === '720p') next.resolution = o.resolution;
            if (typeof o.fps === 'number') next.fps = clampInt(o.fps, next.fps, 15, 60);
            if (typeof o.crf === 'number') next.crf = clampInt(o.crf, next.crf, 14, 30);
            if (typeof o.bitrateKbps === 'number') next.bitrateKbps = clampInt(o.bitrateKbps, next.bitrateKbps, 1500, 30000);
            if (typeof o.encoder === 'string' && ['auto', 'libx264', 'h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'].includes(o.encoder)) {
              next.encoder = o.encoder as OutputConfig['encoder'];
            }
            draft.output = next;
          }
        });
        void project;
        const updated = store.load(projectId);
        bus.publish(projectId, 'project', updated);
        return json({ project: updated });
      }
      if (method === 'GET') {
        return json({ project: requireProject(projectId) });
      }
      if (method === 'DELETE') {
        requireProject(projectId);
        store.delete(projectId);
        return json({ ok: true });
      }
    }

    // POST /api/projects/:id/thumbnail
    if (method === 'POST' && rest.length === 1 && rest[0] === 'thumbnail') {
      const project = requireProject(projectId);
      const body = (await readJsonBody<{ imageId?: string; title?: string; durationLabel?: string }>(request)) ?? {};
      const timeline = buildTimeline({ tracks: project.tracks, images: project.images, timeline: project.timeline });
      const result = await renderThumbnailPng(store, project, {
        imageId: typeof body.imageId === 'string' ? body.imageId : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
        durationLabel:
          typeof body.durationLabel === 'string'
            ? body.durationLabel
            : defaultDurationLabel(timeline.totalDurationSec),
      });
      return json({ ok: true, fileName: result.fileName, url: `/api/projects/${projectId}/files/outputs/thumbnail.png?v=${Date.now()}` });
    }

    // POST /api/projects/:id/renders
    if (method === 'POST' && rest.length === 1 && rest[0] === 'renders') {
      requireProject(projectId);
      const body = (await readJsonBody<{ resolution?: OutputConfig['resolution']; encoder?: OutputConfig['encoder']; crf?: number; bitrateKbps?: number; fps?: number }>(request)) ?? {};
      const result = renders.start(projectId, {
        resolution: body.resolution,
        encoder: body.encoder,
        crf: typeof body.crf === 'number' ? body.crf : undefined,
        bitrateKbps: typeof body.bitrateKbps === 'number' ? body.bitrateKbps : undefined,
        fps: typeof body.fps === 'number' ? body.fps : undefined,
      });
      if (!result.job) return errorResponse(result.message ?? '렌더링을 시작할 수 없어요.', 409);
      return json({ job: result.job, project: store.load(projectId) });
    }

    // POST /api/projects/:id/renders/cancel
    if (method === 'POST' && rest.length === 2 && rest[0] === 'renders' && rest[1] === 'cancel') {
      requireProject(projectId);
      return json({ ok: true, cancelled: renders.cancel(projectId) });
    }

    // DELETE /api/projects/:id/renders/:jobId
    if (method === 'DELETE' && rest.length === 2 && rest[0] === 'renders') {
      requireProject(projectId);
      const removed = await renders.deleteRender(projectId, rest[1]);
      if (!removed) return errorResponse('렌더 기록을 찾을 수 없어요.', 404);
      return json({ ok: true });
    }

    // GET /api/projects/:id/files/...  (오디오/이미지/클립/출력물 서빙 + 다운로드)
    if (method === 'GET' && rest.length >= 2 && rest[0] === 'files') {
      requireProject(projectId);
      const subdir = rest[1];
      const fileName = decodeURIComponent(rest.slice(2).join('/'));
      if (!['audio', 'images', 'clips', 'outputs'].includes(subdir)) return errorResponse('파일을 찾을 수 없어요.', 404);
      if (fileName.includes('..') || fileName.includes('\\') || fileName.startsWith('/')) {
        return errorResponse('잘못된 파일 경로예요.', 400);
      }
      const filePath = join(store.projectDir(projectId), subdir, fileName);
      let fileStat;
      try {
        fileStat = await stat(filePath);
      } catch {
        return errorResponse('파일을 찾을 수 없어요.', 404);
      }
      if (!fileStat.isFile()) return errorResponse('파일을 찾을 수 없어요.', 404);
      const bytes = await readFile(filePath);
      const contentType = contentTypeFor(fileName);
      const download = url.searchParams.get('download') === '1';
      const downloadName = url.searchParams.get('name') || basename(fileName);
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
        'Cache-Control': 'no-store',
        'Accept-Ranges': 'bytes',
      };
      if (download) {
        headers['Content-Disposition'] = `attachment; filename="${encodeURIComponent(downloadName)}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`;
      }
      // Range 요청(오디오/영상 탐색) 지원
      const range = request.headers.get('range');
      if (range) {
        const match = range.match(/bytes=(\d*)-(\d*)/);
        if (match) {
          const start = match[1] ? Number(match[1]) : 0;
          const end = match[2] ? Math.min(Number(match[2]), bytes.byteLength - 1) : bytes.byteLength - 1;
          if (Number.isFinite(start) && start <= end && end < bytes.byteLength) {
            const slice = bytes.subarray(start, end + 1);
            return new Response(slice, {
              status: 206,
              headers: {
                ...headers,
                'Content-Length': String(slice.byteLength),
                'Content-Range': `bytes ${start}-${end}/${bytes.byteLength}`,
              },
            });
          }
        }
      }
      return new Response(bytes, { headers });
    }

    // POST /api/projects/:id/clips/:imageId  (별칭)
    if (method === 'POST' && rest.length === 2 && rest[0] === 'clips') {
      requireProject(projectId);
      const result = clips.start(projectId, rest[1], {});
      if (!result.started) return errorResponse(result.message ?? '루프 영상 생성을 시작할 수 없어요.', 409);
      return json({ ok: true });
    }

    return null;
  };

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();
    const segments = pathname.split('/').filter(Boolean);

    try {
      if (method === 'OPTIONS') {
        return new Response(null, {
          status: 204,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          },
        });
      }

      if (pathname === '/api/health' && method === 'GET') {
        return json({ ok: true, at: new Date().toISOString() });
      }

      if (pathname === '/api/system' && method === 'GET') {
        const ffmpegInfo = await ffmpeg.getInfo();
        return json({
          gatewayConfigured: gateway.isConfigured(),
          gatewayUrl: settings.resolve(env).baseUrl,
          dataDir: env.dataDir,
          ffmpeg: ffmpegInfo,
          platform: process.platform,
          settings: settings.toPublic(env),
        });
      }

      // 화면 설정(게이트웨이 주소·시크릿) 조회/저장 — 시크릿은 마스킹해서만 내려준다.
      if (pathname === '/api/settings' && method === 'GET') {
        return json({ settings: settings.toPublic(env) });
      }

      if (pathname === '/api/settings' && method === 'PATCH') {
        const body = (await readJsonBody<{ gatewayUrl?: string | null; gatewaySecret?: string | null }>(request)) ?? {};
        if (typeof body.gatewayUrl === 'string' && body.gatewayUrl.trim()) {
          try {
            const parsed = new URL(body.gatewayUrl.trim());
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
              return errorResponse('게이트웨이 주소는 http:// 또는 https:// 로 시작해야 해요.', 400);
            }
          } catch {
            return errorResponse('게이트웨이 주소 형식이 올바르지 않아요.', 400);
          }
        }
        if (typeof body.gatewaySecret === 'string' && body.gatewaySecret.trim().length > 512) {
          return errorResponse('시크릿이 너무 길어요.', 400);
        }
        settings.update({
          gatewayUrl: body.gatewayUrl === null ? null : typeof body.gatewayUrl === 'string' ? body.gatewayUrl : undefined,
          gatewaySecret: body.gatewaySecret === null ? null : typeof body.gatewaySecret === 'string' ? body.gatewaySecret : undefined,
        });
        const effective = settings.resolve(env);
        gateway.setConfig({ baseUrl: effective.baseUrl, secret: effective.secret });
        return json({ ok: true, settings: settings.toPublic(env), gatewayConfigured: gateway.isConfigured() });
      }

      // 저장된 시크릿으로 게이트웨이 연결을 바로 확인한다.
      if (pathname === '/api/settings/test' && method === 'POST') {
        if (!gateway.isConfigured()) {
          return errorResponse('게이트웨이 시크릿이 설정되지 않았어요. 시크릿을 먼저 입력해 주세요.', 400, 'GATEWAY_NOT_CONFIGURED');
        }
        try {
          const quota = await gateway.getMusicQuota(true);
          return json({
            ok: true,
            message: '게이트웨이에 연결됐어요.',
            quota: {
              total_remaining_seconds: quota.total_remaining_seconds,
              available_key_count: quota.available_key_count,
              key_count: quota.key_count,
            },
          });
        } catch (error) {
          if (error instanceof GatewayError) {
            return errorResponse(error.message, error.status >= 400 && error.status < 600 ? error.status : 502, error.code);
          }
          throw error;
        }
      }

      if (pathname === '/api/presets' && method === 'GET') {
        return json({ themeSuggestions: THEME_SUGGESTIONS });
      }

      if (pathname === '/api/music/quota' && method === 'GET') {
        try {
          const quota = await gateway.getMusicQuota(url.searchParams.get('refresh') === '1');
          return json(quota);
        } catch (error) {
          if (error instanceof GatewayError) {
            return errorResponse(error.message, error.status >= 400 && error.status < 600 ? error.status : 502, error.code);
          }
          throw error;
        }
      }

      if (pathname === '/api/projects' && method === 'GET') {
        return json({ projects: store.list() });
      }

      if (pathname === '/api/projects' && method === 'POST') {
        const body = (await readJsonBody<{ name?: string }>(request)) ?? {};
        const project = store.create(typeof body.name === 'string' ? body.name : undefined);
        return json({ project }, 201);
      }

      if (segments[0] === 'api' && segments[1] === 'projects' && segments.length >= 3) {
        const response = await projectRoutes(request, url, segments);
        if (response) return response;
      }

      return errorResponse('요청한 API를 찾을 수 없어요.', 404);
    } catch (error) {
      if (error instanceof HttpError) return errorResponse(error.message, error.status);
      if (error instanceof ProjectNotFoundError) return errorResponse(error.message, 404);
      if (error instanceof FfmpegUnavailableError) return errorResponse(error.message, 503, 'FFMPEG_UNAVAILABLE');
      if (error instanceof GatewayError) {
        return errorResponse(error.message, error.status >= 400 && error.status < 600 ? error.status : 502, error.code);
      }
      const message = error instanceof Error ? error.message : String(error);
      return errorResponse(message || '서버에서 문제가 생겼어요.', 500);
    }
  };
}

function contentTypeFor(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg')) return 'audio/ogg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.txt')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

// 사용하지 않는 import 경고 방지용 재수출
export { writeFile, unlink, defaultOutput };
