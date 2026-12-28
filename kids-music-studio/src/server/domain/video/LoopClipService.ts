// Phase 5 — 업로드한 정지 일러스트를 LTX-2.3 First-Last-Frame 무한 루프 클립(MP4)으로 업그레이드한다.
// 결과 클립은 clips/ 에 저장되고, 이미지의 clip 필드에 기록된다. 렌더러는 clip이 있으면 그 클립을,
// 없으면 정지 이미지를 슬라이드에 사용한다.

import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  LOOP_CLIP_DEFAULT_PROMPT,
  LOOP_CLIP_MAX_SECONDS,
  LOOP_CLIP_MIN_SECONDS,
  LOOP_CLIP_SECONDS,
} from '../../../shared/presets.ts';
import type { ImageAsset } from '../../../shared/types.ts';
import { GatewayError, type GatewayClient } from '../gateway/GatewayClient.ts';
import type { ImageService } from '../images/ImageService.ts';
import type { EventBus } from '../project/EventBus.ts';
import type { ProjectStore } from '../project/ProjectStore.ts';

export interface LoopClipRequest {
  promptEn?: string;
  seconds?: number;
  seed?: number;
}

export class LoopClipService {
  private readonly running = new Map<string, AbortController>();

  constructor(
    private readonly store: ProjectStore,
    private readonly gateway: GatewayClient,
    private readonly images: ImageService,
    private readonly bus: EventBus
  ) {}

  isRunning(projectId: string, imageId: string): boolean {
    return this.running.has(`${projectId}:${imageId}`);
  }

  start(projectId: string, imageId: string, request: LoopClipRequest = {}): { started: boolean; message?: string } {
    const key = `${projectId}:${imageId}`;
    if (this.running.has(key)) {
      return { started: false, message: '이미 이 이미지로 루프 영상을 만들고 있어요.' };
    }
    const project = this.store.load(projectId);
    const image = project.images.find((item) => item.id === imageId);
    if (!image) return { started: false, message: '이미지를 찾을 수 없어요.' };

    const seconds = clampClipSeconds(request.seconds ?? LOOP_CLIP_SECONDS);
    const promptEn = (request.promptEn?.trim() || LOOP_CLIP_DEFAULT_PROMPT).slice(0, 1800);
    const controller = new AbortController();
    this.running.set(key, controller);

    this.images.setClip(projectId, imageId, {
      fileName: '',
      status: 'generating',
      seconds,
      promptEn,
      createdAt: new Date().toISOString(),
    });

    void this.run(projectId, imageId, promptEn, seconds, request.seed, controller.signal, key);
    return { started: true };
  }

  cancel(projectId: string, imageId: string): boolean {
    const key = `${projectId}:${imageId}`;
    const controller = this.running.get(key);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  private async run(
    projectId: string,
    imageId: string,
    promptEn: string,
    seconds: number,
    seed: number | undefined,
    signal: AbortSignal,
    key: string
  ): Promise<void> {
    try {
      const source = await this.images.readImageAsDataUrl(projectId, imageId);
      if (!source) throw new Error('이미지 파일을 읽을 수 없어요.');
      const result = await this.gateway.generateVideoLoop({
        image: source.dataUrl,
        prompt: promptEn,
        seconds,
        seed,
        signal,
      });
      const fileName = `loop-${imageId}-${randomBytes(3).toString('hex')}.mp4`;
      const filePath = join(this.store.clipsDir(projectId), fileName);
      await writeFile(filePath, result.video);
      const clip: NonNullable<ImageAsset['clip']> = {
        fileName,
        status: 'done',
        seconds: result.seconds,
        promptEn,
        seed: result.seed,
        width: result.width,
        height: result.height,
        createdAt: new Date().toISOString(),
      };
      this.images.setClip(projectId, imageId, clip);
    } catch (error) {
      const message =
        error instanceof GatewayError
          ? error.message
          : error instanceof Error
            ? error.message
            : '루프 영상 생성에 실패했어요.';
      this.images.setClip(projectId, imageId, {
        fileName: '',
        status: 'error',
        seconds,
        promptEn,
        error: signal.aborted ? '생성을 취소했어요.' : message,
        createdAt: new Date().toISOString(),
      });
    } finally {
      this.running.delete(key);
      try {
        this.bus.publish(projectId, 'project', this.store.load(projectId));
      } catch {
        // 무시
      }
    }
  }
}

export function clampClipSeconds(seconds: number): number {
  const numeric = Number.isFinite(seconds) ? Math.round(seconds) : LOOP_CLIP_SECONDS;
  return Math.min(LOOP_CLIP_MAX_SECONDS, Math.max(LOOP_CLIP_MIN_SECONDS, numeric));
}
