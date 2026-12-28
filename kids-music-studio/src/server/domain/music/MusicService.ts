// MusicService — 5~10곡 배치 생성 큐.
// - 동시 요청 수 제한(기본 1, ZeroGPU 쿼터 보호)
// - 곡 완성 즉시 오디오 파일 디스크 저장 + BPM 자동 검출 + project.json 갱신 + SSE 이벤트
// - 실패 곡은 개별 재시도(새 시드), 마음에 안 드는 곡은 개별 재생성

import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MUSIC_SECONDS_DEFAULT, MUSIC_SECONDS_MAX, MUSIC_SECONDS_MIN } from '../../../shared/presets.ts';
import type { TrackState } from '../../../shared/types.ts';
import { GatewayError, type GatewayClient } from '../gateway/GatewayClient.ts';
import type { EventBus } from '../project/EventBus.ts';
import type { ProjectStore } from '../project/ProjectStore.ts';
import { detectTempoFromFile } from '../tempo/TempoDetector.ts';
import type { FfmpegRunner } from '../media/Ffmpeg.ts';

export interface MusicGenerateOptions {
  trackIds?: string[];
  seconds?: number;
  concurrency?: number;
  regenerate?: boolean;
}

interface RunningBatch {
  controller: AbortController;
  pendingIds: Set<string>;
}

export class MusicService {
  private readonly running = new Map<string, RunningBatch>();

  constructor(
    private readonly store: ProjectStore,
    private readonly gateway: GatewayClient,
    private readonly bus: EventBus,
    private readonly ffmpeg: FfmpegRunner
  ) {}

  isRunning(projectId: string): boolean {
    return this.running.has(projectId);
  }

  cancel(projectId: string): boolean {
    const batch = this.running.get(projectId);
    if (!batch) return false;
    batch.controller.abort();
    return true;
  }

  /**
   * 배치 생성을 시작한다. 응답은 즉시 반환하고 실제 생성은 백그라운드에서 진행된다.
   * 진행 상황은 SSE('project', 'track') 이벤트로 알린다.
   */
  startBatch(projectId: string, options: MusicGenerateOptions = {}): { started: boolean; trackIds: string[]; message?: string } {
    if (this.running.has(projectId)) {
      return { started: false, trackIds: [], message: '이미 음악을 만들고 있어요. 끝나면 다시 시도해 주세요.' };
    }
    const project = this.store.load(projectId);
    if (project.tracks.length === 0) {
      return { started: false, trackIds: [], message: '먼저 기획을 만들어 곡 목록을 준비해 주세요.' };
    }

    const seconds = clampSeconds(options.seconds ?? project.tracks[0]?.seconds ?? MUSIC_SECONDS_DEFAULT);
    const requestedIds = options.trackIds && options.trackIds.length > 0 ? new Set(options.trackIds) : null;
    const concurrency = Math.min(3, Math.max(1, Math.round(options.concurrency ?? 1)));

    const targets = project.tracks.filter((track) => {
      if (requestedIds && !requestedIds.has(track.id)) return false;
      if (options.regenerate) return true;
      if (requestedIds) return track.status !== 'done';
      return track.status !== 'done';
    });

    if (targets.length === 0) {
      return { started: false, trackIds: [], message: '새로 만들 곡이 없어요. 완료된 곡은 다시 만들기로 새로 생성할 수 있어요.' };
    }

    const controller = new AbortController();
    const batch: RunningBatch = { controller, pendingIds: new Set(targets.map((t) => t.id)) };
    this.running.set(projectId, batch);

    // 대상 곡 상태를 queued로 초기화
    this.store.update(projectId, (draft) => {
      for (const track of draft.tracks) {
        if (!batch.pendingIds.has(track.id)) continue;
        track.status = 'queued';
        track.error = undefined;
        track.seconds = seconds;
        if (options.regenerate) {
          track.seed = undefined;
          track.actualSeconds = undefined;
          track.bpm = undefined;
          track.bpmSource = undefined;
          track.firstBeatSec = undefined;
          track.gpuUsedSeconds = undefined;
          track.fileName = undefined;
        }
      }
    });
    this.emitProject(projectId);

    void this.runBatch(projectId, [...batch.pendingIds], batch, concurrency, seconds);

    return { started: true, trackIds: [...batch.pendingIds] };
  }

  private async runBatch(
    projectId: string,
    trackIds: string[],
    batch: RunningBatch,
    concurrency: number,
    seconds: number
  ): Promise<void> {
    const queue = [...trackIds];
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length > 0) {
        if (batch.controller.signal.aborted) return;
        const trackId = queue.shift();
        if (!trackId) return;
        await this.generateOne(projectId, trackId, seconds, batch.controller.signal);
      }
    });
    try {
      await Promise.all(workers);
    } finally {
      this.running.delete(projectId);
      this.emitProject(projectId);
    }
  }

  private async generateOne(
    projectId: string,
    trackId: string,
    seconds: number,
    signal: AbortSignal
  ): Promise<void> {
    const project = this.store.load(projectId);
    const track = project.tracks.find((item) => item.id === trackId);
    if (!track) return;

    this.store.update(projectId, (draft) => {
      const target = draft.tracks.find((item) => item.id === trackId);
      if (!target) return;
      target.status = 'generating';
      target.error = undefined;
    });
    this.emitProject(projectId);

    try {
      const result = await this.gateway.generateMusic({
        prompt: track.promptEn,
        seconds,
        seed: track.seed,
        signal,
      });
      const extension = extensionFor(contentTypeOrDefault(result.contentType));
      const fileName = `track-${String(track.index + 1).padStart(2, '0')}-${randomBytes(3).toString('hex')}.${extension}`;
      const filePath = join(this.store.audioDir(projectId), fileName);
      await writeFile(filePath, result.audio);

      // BPM 자동 검출 (실패해도 곡 저장은 진행)
      let tempo: { bpm: number; firstBeatSec: number } | null = null;
      try {
        const detected = await detectTempoFromFile(this.ffmpeg, filePath);
        if (detected) tempo = { bpm: detected.bpm, firstBeatSec: detected.firstBeatSec };
      } catch {
        tempo = null;
      }

      this.store.update(projectId, (draft) => {
        const target = draft.tracks.find((item) => item.id === trackId);
        if (!target) return;
        target.status = 'done';
        target.error = undefined;
        target.fileName = fileName;
        target.actualSeconds = result.actualSeconds ?? seconds;
        target.seed = result.seed;
        target.gpuUsedSeconds = result.gpuUsedSeconds;
        if (tempo && target.bpmSource !== 'manual') {
          target.bpm = tempo.bpm;
          target.bpmSource = 'auto';
          target.firstBeatSec = tempo.firstBeatSec;
        }
        target.createdAt = new Date().toISOString();
      });
      this.emitProject(projectId);
    } catch (error) {
      if (signal.aborted) {
        this.store.update(projectId, (draft) => {
          const target = draft.tracks.find((item) => item.id === trackId);
          if (!target) return;
          target.status = 'error';
          target.error = '생성을 취소했어요.';
        });
      } else {
        const message =
          error instanceof GatewayError
            ? error.message
            : error instanceof Error
              ? error.message
              : '음악 생성에 실패했어요.';
        this.store.update(projectId, (draft) => {
          const target = draft.tracks.find((item) => item.id === trackId);
          if (!target) return;
          target.status = 'error';
          target.error = message;
        });
      }
      this.emitProject(projectId);
    }
  }

  /** 곡의 시드·제목·BPM·길이·프롬프트를 사용자가 수정할 때 사용 */
  updateTrack(projectId: string, trackId: string, patch: Partial<TrackState>): TrackState | null {
    let updated: TrackState | null = null;
    this.store.update(projectId, (draft) => {
      const target = draft.tracks.find((item) => item.id === trackId);
      if (!target) return;
      if (typeof patch.titleKo === 'string' && patch.titleKo.trim()) target.titleKo = patch.titleKo.trim();
      if (typeof patch.titleEn === 'string') target.titleEn = patch.titleEn.trim();
      if (typeof patch.promptEn === 'string' && patch.promptEn.trim()) target.promptEn = patch.promptEn.trim();
      if (typeof patch.seconds === 'number' && Number.isFinite(patch.seconds)) {
        target.seconds = clampSeconds(patch.seconds);
      }
      if (patch.bpm === undefined) {
        // no-op
      } else if (patch.bpm === null || (patch.bpm as unknown) === '') {
        target.bpm = undefined;
        target.bpmSource = undefined;
      } else if (typeof patch.bpm === 'number' && Number.isFinite(patch.bpm) && patch.bpm >= 40 && patch.bpm <= 220) {
        target.bpm = Math.round(patch.bpm * 10) / 10;
        target.bpmSource = 'manual';
      }
      if (patch.firstBeatSec !== undefined && typeof patch.firstBeatSec === 'number' && Number.isFinite(patch.firstBeatSec)) {
        target.firstBeatSec = Math.max(0, patch.firstBeatSec);
      }
      if (typeof patch.seed === 'number' && Number.isFinite(patch.seed)) target.seed = Math.floor(patch.seed);
      updated = target;
    });
    this.emitProject(projectId);
    return updated;
  }

  /** 프로젝트의 곡 순서를 바꾼다 */
  reorder(projectId: string, order: string[]): void {
    this.store.update(projectId, (draft) => {
      const byId = new Map(draft.tracks.map((track) => [track.id, track]));
      const next: TrackState[] = [];
      for (const id of order) {
        const track = byId.get(id);
        if (track && !next.includes(track)) next.push(track);
      }
      for (const track of draft.tracks) {
        if (!next.includes(track)) next.push(track);
      }
      draft.tracks = next.map((track, index) => ({ ...track, index }));
    });
    this.emitProject(projectId);
  }

  removeTrack(projectId: string, trackId: string): boolean {
    let removed = false;
    this.store.update(projectId, (draft) => {
      const before = draft.tracks.length;
      draft.tracks = draft.tracks.filter((track) => track.id !== trackId).map((track, index) => ({ ...track, index }));
      draft.timeline.selectedTrackIds = draft.timeline.selectedTrackIds.filter((id) => id !== trackId);
      removed = draft.tracks.length !== before;
    });
    if (removed) this.emitProject(projectId);
    return removed;
  }

  private emitProject(projectId: string): void {
    try {
      const project = this.store.load(projectId);
      this.bus.publish(projectId, 'project', project);
    } catch {
      // 프로젝트가 삭제된 경우 무시
    }
  }
}

export function clampSeconds(seconds: number): number {
  const numeric = Number.isFinite(seconds) ? Math.round(seconds) : MUSIC_SECONDS_DEFAULT;
  return Math.min(MUSIC_SECONDS_MAX, Math.max(MUSIC_SECONDS_MIN, numeric));
}

function contentTypeOrDefault(contentType: string): string {
  return contentType || 'audio/mpeg';
}

function extensionFor(contentType: string): string {
  const lower = contentType.toLowerCase();
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('ogg') || lower.includes('opus')) return 'ogg';
  if (lower.includes('flac')) return 'flac';
  if (lower.includes('mp4') || lower.includes('m4a')) return 'm4a';
  return 'mp3';
}
