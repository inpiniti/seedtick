// 로컬 프로젝트 영속 저장소: data/projects/<id>/project.json + audio/ images/ clips/ renders/ outputs/

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  DEFAULT_BEATS_PER_SLIDE,
  DEFAULT_CROSSFADE_SEC,
  DEFAULT_OVERLAY_TITLE,
  DEFAULT_REPEAT_COUNT,
  DEFAULT_TARGET_MINUTES,
} from '../../../shared/presets.ts';
import type {
  ImageAsset,
  OutputConfig,
  Project,
  ProjectSummary,
  TimelineConfig,
  TrackState,
} from '../../../shared/types.ts';

export const PROJECT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isValidProjectId(id: string): boolean {
  return PROJECT_ID_PATTERN.test(id);
}

export function defaultTimeline(): TimelineConfig {
  return {
    loopMode: 'x1',
    repeatCount: DEFAULT_REPEAT_COUNT,
    targetMinutes: DEFAULT_TARGET_MINUTES,
    beatsPerSlide: DEFAULT_BEATS_PER_SLIDE,
    crossfadeSec: DEFAULT_CROSSFADE_SEC,
    selectedTrackIds: [],
    showOverlay: true,
    overlayTitle: DEFAULT_OVERLAY_TITLE,
    transition: 'fade',
  };
}

export function defaultOutput(): OutputConfig {
  return {
    resolution: '1080p',
    fps: 30,
    encoder: 'auto',
    crf: 20,
    bitrateKbps: 8000,
  };
}

export class ProjectStore {
  readonly dataRoot: string;

  constructor(dataRoot: string) {
    this.dataRoot = dataRoot;
    mkdirSync(this.projectsDir, { recursive: true });
  }

  get projectsDir(): string {
    return join(this.dataRoot, 'projects');
  }

  projectDir(id: string): string {
    if (!isValidProjectId(id)) throw new Error('프로젝트 ID가 올바르지 않아요.');
    return join(this.projectsDir, id);
  }

  audioDir(id: string): string {
    const dir = join(this.projectDir(id), 'audio');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  imagesDir(id: string): string {
    const dir = join(this.projectDir(id), 'images');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  clipsDir(id: string): string {
    const dir = join(this.projectDir(id), 'clips');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  rendersDir(id: string): string {
    const dir = join(this.projectDir(id), 'renders');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  outputsDir(id: string): string {
    const dir = join(this.projectDir(id), 'outputs');
    mkdirSync(dir, { recursive: true });
    return dir;
  }

  projectFile(id: string): string {
    return join(this.projectDir(id), 'project.json');
  }

  exists(id: string): boolean {
    return isValidProjectId(id) && existsSync(this.projectFile(id));
  }

  create(name?: string): Project {
    const now = new Date().toISOString();
    const id = `${moduleTimestamp(now)}-${randomBytes(3).toString('hex')}`;
    const project: Project = {
      id,
      name: name?.trim() || '새 키즈 음악 프로젝트',
      createdAt: now,
      updatedAt: now,
      themeKo: '',
      plan: null,
      tracks: [],
      images: [],
      timeline: defaultTimeline(),
      output: defaultOutput(),
      renders: [],
    };
    mkdirSync(this.projectDir(id), { recursive: true });
    this.save(project);
    return project;
  }

  load(id: string): Project {
    const file = this.projectFile(id);
    if (!existsSync(file)) throw new ProjectNotFoundError(id);
    const raw = readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw) as Project;
    return normalizeProject(parsed, false);
  }

  save(project: Project): Project {
    const id = project.id;
    if (!isValidProjectId(id)) throw new Error('프로젝트 ID가 올바르지 않아요.');
    project.updatedAt = new Date().toISOString();
    mkdirSync(this.projectDir(id), { recursive: true });
    const file = this.projectFile(id);
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(project, null, 2), 'utf8');
    renameSync(tmp, file);
    return project;
  }

  update(id: string, mutator: (project: Project) => void): Project {
    const project = this.load(id);
    mutator(project);
    return this.save(project);
  }

  list(): ProjectSummary[] {
    if (!existsSync(this.projectsDir)) return [];
    const entries = readdirSync(this.projectsDir, { withFileTypes: true });
    const summaries: ProjectSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !isValidProjectId(entry.name)) continue;
      try {
        const project = this.load(entry.name);
        summaries.push({
          id: project.id,
          name: project.name,
          themeKo: project.themeKo,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
          trackCount: project.tracks.length,
          doneTrackCount: project.tracks.filter((track) => track.status === 'done').length,
          imageCount: project.images.length,
          hasPlan: Boolean(project.plan),
        });
      } catch {
        // 손상된 프로젝트 폴더는 목록에서 조용히 제외한다.
      }
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  delete(id: string): void {
    const dir = this.projectDir(id);
    if (!existsSync(dir)) throw new ProjectNotFoundError(id);
    rmSync(dir, { recursive: true, force: true });
  }

  renameFile(id: string, subdir: 'audio' | 'images' | 'clips' | 'outputs', file: string): string {
    const dir = join(this.projectDir(id), subdir);
    const target = resolve(dir, file);
    if (!target.startsWith(resolve(dir))) throw new Error('잘못된 파일 경로예요.');
    return target;
  }
}

export class ProjectNotFoundError extends Error {
  constructor(id: string) {
    super(`프로젝트를 찾을 수 없어요: ${id}`);
    this.name = 'ProjectNotFoundError';
  }
}

function moduleTimestamp(iso: string): string {
  const date = new Date(iso);
  const pad = (v: number, w = 2) => String(v).padStart(w, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** 서버 시작 시 한 번 호출해, 서버가 꺼져 있던 사이 남은 '진행 중' 상태를 정리한다. */
export function reconcileInterruptedProjects(store: ProjectStore): void {
  for (const summary of store.list()) {
    try {
      const file = store.projectFile(summary.id);
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Project;
      const normalized = normalizeProject(raw, true);
      store.save(normalized);
    } catch {
      // 손상된 프로젝트는 건너뛴다
    }
  }
}

function normalizeProject(raw: Project, reconcileActive: boolean): Project {
  const project: Project = {
    ...raw,
    tracks: Array.isArray(raw.tracks) ? raw.tracks : [],
    images: Array.isArray(raw.images) ? raw.images : [],
    renders: Array.isArray(raw.renders) ? raw.renders.slice(0, 30) : [],
    timeline: { ...defaultTimeline(), ...(raw.timeline ?? {}) },
    output: { ...defaultOutput(), ...(raw.output ?? {}) },
  };
  if (!reconcileActive) return project;
  // 서버가 내려간 사이 'queued'/'generating' 상태로 남은 곡은 에러로 정리한다.
  for (const track of project.tracks) {
    if (track.status === 'queued' || track.status === 'generating') {
      track.status = 'error';
      track.error = '작업이 중단됐어요. 다시 생성해 주세요.';
    }
  }
  for (const image of project.images) {
    if (image.clip && image.clip.status === 'generating') {
      image.clip = { ...image.clip, status: 'error', error: '작업이 중단됐어요. 다시 시도해 주세요.' };
    }
  }
  for (const render of project.renders) {
    if (['queued', 'preparing', 'audio', 'video', 'muxing'].includes(render.status)) {
      render.status = 'error';
      render.error = '작업이 중단됐어요.';
    }
  }
  return project;
}

export function createTrackState(index: number, titleKo: string, titleEn: string, promptEn: string, seconds: number): TrackState {
  return {
    id: `track-${index + 1}-${randomBytes(3).toString('hex')}`,
    index,
    titleKo,
    titleEn,
    promptEn,
    seconds,
    status: 'queued',
  };
}

export function summarizeImage(asset: ImageAsset): ImageAsset {
  return { ...asset };
}
