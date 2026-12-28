// RenderManager — 프로젝트별 FFmpeg 렌더 작업을 관리한다.
// 동시에 프로젝트당 1개 렌더만 허용, 진행률/단계는 project.renders와 SSE로 갱신한다.

import { randomBytes } from 'node:crypto';
import { unlink } from 'node:fs/promises';
import { basename } from 'node:path';
import type { RenderJob, RenderStatus } from '../../../shared/types.ts';
import { buildTimeline } from '../../../shared/timeline.ts';
import type { FfmpegRunner } from '../media/Ffmpeg.ts';
import type { EventBus } from '../project/EventBus.ts';
import type { ProjectStore } from '../project/ProjectStore.ts';
import {
  RenderCancelledError,
  RenderPipeline,
  type RenderOptions,
  type RenderResult,
} from './RenderPipeline.ts';

interface RunningRender {
  controller: AbortController;
  jobId: string;
}

const ACTIVE_STATUSES: RenderStatus[] = ['queued', 'preparing', 'audio', 'video', 'muxing'];

export class RenderManager {
  private readonly running = new Map<string, RunningRender>();
  private readonly pipeline: RenderPipeline;

  constructor(
    private readonly store: ProjectStore,
    ffmpeg: FfmpegRunner,
    private readonly bus: EventBus
  ) {
    this.pipeline = new RenderPipeline(store, ffmpeg);
  }

  isRunning(projectId: string): boolean {
    return this.running.has(projectId);
  }

  start(projectId: string, options: RenderOptions = {}): { job: RenderJob | null; message?: string } {
    if (this.running.has(projectId)) {
      return { job: null, message: '이미 영상을 만들고 있어요. 끝나면 다시 시도해 주세요.' };
    }
    const project = this.store.load(projectId);
    const timeline = buildTimeline({
      tracks: project.tracks,
      images: project.images,
      timeline: project.timeline,
    });
    if (timeline.cycleDurationSec <= 0) {
      return { job: null, message: '먼저 음악을 만들어 주세요.' };
    }
    if (timeline.cycleSlides.length === 0) {
      return { job: null, message: '먼저 이미지를 올려 주세요.' };
    }

    const job: RenderJob = {
      id: `render-${randomBytes(4).toString('hex')}`,
      status: 'queued',
      progress: 0,
      message: '렌더링을 준비하고 있어요',
      startedAt: new Date().toISOString(),
    };
    this.store.update(projectId, (draft) => {
      draft.renders.unshift(job);
      if (draft.renders.length > 20) draft.renders.length = 20;
    });
    this.emit(projectId);

    const controller = new AbortController();
    this.running.set(projectId, { controller, jobId: job.id });
    void this.run(projectId, job.id, controller.signal, options);
    return { job };
  }

  cancel(projectId: string): boolean {
    const running = this.running.get(projectId);
    if (!running) return false;
    running.controller.abort();
    return true;
  }

  private async run(
    projectId: string,
    jobId: string,
    signal: AbortSignal,
    options: RenderOptions
  ): Promise<void> {
    let lastEmitAt = 0;
    const update = (status: RenderStatus, progress: number, message: string, force = false) => {
      const now = Date.now();
      if (!force && now - lastEmitAt < 250) return;
      lastEmitAt = now;
      try {
        this.store.update(projectId, (draft) => {
          const target = draft.renders.find((item) => item.id === jobId);
          if (!target) return;
          target.status = status;
          target.progress = Math.round(progress);
          target.message = message;
        });
        this.emit(projectId);
      } catch {
        // 프로젝트 삭제 등은 무시
      }
    };

    try {
      update('preparing', 1, '렌더링을 준비하고 있어요', true);
      const result: RenderResult = await this.pipeline.render(projectId, { id: jobId } as RenderJob, {
        ...options,
        signal,
        onProgress: (status, progress, message) => update(status, progress, message),
      });
      this.store.update(projectId, (draft) => {
        const target = draft.renders.find((item) => item.id === jobId);
        if (!target) return;
        target.status = 'done';
        target.progress = 100;
        target.message = '영상이 완성됐어요';
        target.finishedAt = new Date().toISOString();
        target.outputFile = basename(result.outputPath);
        target.workDir = result.workDir;
        target.durationSec = result.durationSec;
        target.sizeBytes = result.sizeBytes;
      });
      this.emit(projectId);
    } catch (error) {
      const cancelled = error instanceof RenderCancelledError || signal.aborted;
      this.store.update(projectId, (draft) => {
        const target = draft.renders.find((item) => item.id === jobId);
        if (!target) return;
        target.status = cancelled ? 'cancelled' : 'error';
        target.finishedAt = new Date().toISOString();
        target.error = cancelled
          ? '렌더링을 취소했어요.'
          : error instanceof Error
            ? error.message
            : '렌더링에 실패했어요.';
        target.message = target.error ?? '';
      });
      this.emit(projectId);
    } finally {
      this.running.delete(projectId);
    }
  }

  async deleteRender(projectId: string, jobId: string): Promise<boolean> {
    const project = this.store.load(projectId);
    const job = project.renders.find((item) => item.id === jobId);
    if (!job) return false;
    if (job.status && ACTIVE_STATUSES.includes(job.status) && this.running.get(projectId)?.jobId === jobId) {
      throw new Error('진행 중인 렌더링은 먼저 취소해 주세요.');
    }
    if (job.outputFile) {
      try {
        await unlink(this.store.renameFile(projectId, 'outputs', job.outputFile));
      } catch {
        // 이미 없음
      }
    }
    this.store.update(projectId, (draft) => {
      draft.renders = draft.renders.filter((item) => item.id !== jobId);
    });
    this.emit(projectId);
    return true;
  }

  private emit(projectId: string): void {
    try {
      this.bus.publish(projectId, 'project', this.store.load(projectId));
    } catch {
      // 무시
    }
  }
}
