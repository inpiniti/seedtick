// 브라우저 실시간 미리보기 — 서버 렌더러와 같은 타임라인 계산(shared/timeline.ts)을 사용한다.
// 곡별 BPM 박자에 맞춰 이미지가 페이드 전환되고, 1사이클 오디오는 Web Audio로 이어서 재생한다.

import { buildTimeline, findTrackSpanAt, slideProgressAt, type BuiltTimeline } from '../shared/timeline.ts';
import type { ImageAsset, Project, TrackState } from '../shared/types.ts';
import { fileUrl } from './api.ts';

export interface PreviewState {
  timeline: BuiltTimeline;
  images: ImageAsset[];
  tracks: TrackState[];
  projectId: string;
}

export function createPreviewState(project: Project): PreviewState {
  return {
    projectId: project.id,
    images: project.images,
    tracks: project.tracks,
    timeline: buildTimeline({ tracks: project.tracks, images: project.images, timeline: project.timeline }),
  };
}

export interface PreviewFrame {
  imageId: string | null;
  prevImageId: string | null;
  transitionProgress: number;
  trackTitle: string;
  elapsedSec: number;
  totalSec: number;
  cycleTimeSec: number;
  beatPhase: number;
}

/** 재생 시각(초)에서 캔버스에 그릴 상태를 계산한다. */
export function computePreviewFrame(state: PreviewState, timeSec: number): PreviewFrame {
  const { timeline } = state;
  const { slide, transitionProgress } = slideProgressAt(timeline, timeSec, timeline.crossfadeSec);
  const span = findTrackSpanAt(timeline, timeSec);
  let prevImageId: string | null = null;
  if (slide && slide.index > 0 && transitionProgress < 1) {
    const prev = timeline.cycleSlides[slide.index - 1];
    prevImageId = prev ? prev.imageId : null;
  }
  const cycleTimeSec = timeline.cycleDurationSec > 0 ? timeSec % timeline.cycleDurationSec : 0;
  const beatSec = span ? 60 / span.bpm : 0.5;
  const beatPhase = span ? ((timeSec - span.startSec) % beatSec) / beatSec : 0;
  return {
    imageId: slide?.imageId ?? null,
    prevImageId,
    transitionProgress,
    trackTitle: span?.titleKo ?? '',
    elapsedSec: timeSec,
    totalSec: timeline.totalDurationSec,
    cycleTimeSec,
    beatPhase,
  };
}

/** 캔버스에 16:9 cover 크롭으로 이미지를 그리고(전환 시 크로스페이드) 상단 타이틀·바운스 모션을 얹는다. */
export function drawPreviewFrame(
  canvas: HTMLCanvasElement,
  frame: PreviewFrame,
  imagesById: Map<string, HTMLImageElement>,
  options: { showOverlay: boolean; overlayTitle: string }
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  ctx.fillStyle = '#fdf6e3';
  ctx.fillRect(0, 0, width, height);

  // 매 박자 아주 부드러운 바운스(0.6% 확대)
  const bounce = 1 + Math.sin(frame.beatPhase * Math.PI) * 0.006;

  const drawCover = (image: HTMLImageElement | undefined, alpha: number) => {
    if (!image) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(width / 2, height / 2);
    ctx.scale(bounce, bounce);
    const scale = Math.max(width / image.width, height / image.height);
    const drawWidth = image.width * scale;
    const drawHeight = image.height * scale;
    ctx.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
    ctx.restore();
  };

  if (frame.prevImageId && frame.imageId && frame.transitionProgress < 1) {
    drawCover(imagesById.get(frame.prevImageId), 1);
    drawCover(imagesById.get(frame.imageId), frame.transitionProgress);
  } else if (frame.imageId) {
    drawCover(imagesById.get(frame.imageId), 1);
  }

  if (options.showOverlay && options.overlayTitle.trim()) {
    const title = options.overlayTitle.trim();
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    let fontSize = Math.round(height * 0.1);
    for (; fontSize >= 20; fontSize -= 2) {
      ctx.font = `900 ${fontSize}px "Arial Rounded MT Bold", "Nunito", "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
      if (ctx.measureText(title).width <= width * 0.84) break;
    }
    const y = Math.max(fontSize * 0.55 + height * 0.03, height * 0.11);
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(5, fontSize * 0.16);
    ctx.strokeStyle = '#6b4a2b';
    ctx.strokeText(title, width / 2, y);
    ctx.lineWidth = Math.max(2, fontSize * 0.06);
    ctx.strokeStyle = '#fffdf5';
    ctx.strokeText(title, width / 2, y);
    ctx.fillStyle = '#fff6d6';
    ctx.fillText(title, width / 2, y);
    ctx.restore();
  }
}

export function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('이미지를 불러오지 못했어요.'));
    image.src = url;
  });
}

export interface PreviewTrackSource {
  url: string;
  /** 사이클 시작 기준 배치 시각(초) */
  startSec: number;
  /** 사이클 시작 기준 종료 시각(초) */
  endSec: number;
  /** 다음 곡과 겹치는 크로스페이드(초) */
  crossfadeSec: number;
}

/**
 * 1사이클 오디오 미리보기 재생기 — 선택된 곡들을 타임라인 시작 시각에 맞춰 Web Audio로 스케줄한다.
 * 사이클이 끝나면 다음 사이클을 예약해 무한 반복 재생한다.
 */
export class PreviewAudio {
  private context: AudioContext | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private sources: AudioBufferSourceNode[] = [];
  private cycleDuration = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;
  private positionWallStart = 0;
  private positionOffset = 0;

  private ensureContext(): AudioContext {
    if (!this.context) this.context = new AudioContext();
    return this.context;
  }

  get ready(): boolean {
    return Boolean(this.context && this.buffers.size > 0 && this.cycleDuration > 0);
  }

  get duration(): number {
    return this.cycleDuration;
  }

  async loadTracks(tracks: PreviewTrackSource[], cycleDuration: number): Promise<void> {
    const context = this.ensureContext();
    const missing = tracks.filter((track) => !this.buffers.has(track.url));
    for (const track of missing) {
      const response = await fetch(track.url);
      if (!response.ok) throw new Error('미리보기 오디오를 불러오지 못했어요.');
      const arrayBuffer = await response.arrayBuffer();
      this.buffers.set(track.url, await context.decodeAudioData(arrayBuffer));
    }
    this.cycleDuration = cycleDuration;
    void context.resume();
  }

  clear(): void {
    this.stop();
    this.buffers.clear();
    this.cycleDuration = 0;
  }

  /** offsetSec(전체 타임라인 기준)에서 재생을 시작한다. */
  play(tracks: PreviewTrackSource[], offsetSec = 0): void {
    const context = this.ensureContext();
    void context.resume();
    this.stop();
    this.running = true;
    this.positionOffset = this.cycleDuration > 0 ? offsetSec % this.cycleDuration : 0;
    this.positionWallStart = context.currentTime;
    this.scheduleCycle(this.positionOffset);
  }

  private scheduleCycle(startOffsetSec: number): void {
    const context = this.context;
    if (!context || !this.running) return;
    const base = context.currentTime + 0.05;
    const cycleEnd = base + Math.max(0, this.cycleDuration - startOffsetSec);

    // 트랙 스케줄
    for (const track of this.tracksCache) {
      if (track.endSec <= startOffsetSec) continue;
      const buffer = this.buffers.get(track.url);
      if (!buffer) continue;
      const source = context.createBufferSource();
      source.buffer = buffer;
      const gain = context.createGain();
      source.connect(gain);
      gain.connect(context.destination);

      const startInCycle = Math.max(track.startSec, startOffsetSec);
      const skip = startInCycle - track.startSec;
      const when = base + (startInCycle - startOffsetSec);
      // 마지막 곡이 아니면 곡 끝 crossfadeSec 동안 페이드아웃(다음 곡과 자연스럽게 겹침)
      const fadeOutStart = track.endSec - Math.min(track.crossfadeSec, (track.endSec - track.startSec) * 0.4);
      const gainAtStart = skip > fadeOutStart - track.startSec ? 0.5 : 1;
      gain.gain.setValueAtTime(gainAtStart, when);
      if (track.crossfadeSec > 0 && fadeOutStart > startInCycle) {
        gain.gain.setValueAtTime(1, base + (fadeOutStart - startOffsetSec));
        gain.gain.linearRampToValueAtTime(0, base + (track.endSec - startOffsetSec));
      }
      try {
        source.start(when, skip);
        source.stop(Math.max(when + 0.01, base + (track.endSec - startOffsetSec)));
        this.sources.push(source);
      } catch {
        // 무시
      }
    }

    // 다음 사이클 예약
    const msUntilNext = Math.max(0, (cycleEnd - context.currentTime) * 1000) + 20;
    this.timer = setTimeout(() => {
      if (!this.running) return;
      this.positionOffset = 0;
      this.positionWallStart = context.currentTime;
      this.scheduleCycle(0);
    }, msUntilNext);
  }

  private tracksCache: PreviewTrackSource[] = [];

  setTracks(tracks: PreviewTrackSource[]): void {
    this.tracksCache = tracks;
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const source of this.sources.splice(0)) {
      try {
        source.stop();
      } catch {
        // 이미 종료됨
      }
      source.disconnect();
    }
  }

  /** 현재 사이클에서의 재생 위치(초) */
  currentOffset(): number {
    if (!this.context) return 0;
    if (!this.running) return this.positionOffset;
    const elapsed = Math.max(0, this.context.currentTime - this.positionWallStart);
    return this.cycleDuration > 0 ? (this.positionOffset + elapsed) % this.cycleDuration : 0;
  }

  close(): void {
    this.stop();
    void this.context?.close();
    this.context = null;
    this.buffers.clear();
    this.cycleDuration = 0;
  }
}

export function audioUrlFor(projectId: string, fileName: string): string {
  return fileUrl(projectId, 'audio', fileName);
}
