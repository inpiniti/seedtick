// RenderPipeline — 1사이클 오디오 마스터 + 1사이클 영상(박자 싱크 슬라이드)을 FFmpeg로 만들고
// 요청한 루프 모드(x1 / N회 반복 / 목표 시간)에 맞춰 최종 MP4로 조립한다.
//
// 전략(45~60분도 수십 초~1분 내외):
//  1) 오디오 마스터: 곡을 순서대로 이어 붙이며 인접 곡을 crossfadeSec만큼 크로스페이드(equal-power),
//     전체 라우드니스를 -14 LUFS / -1 dBTP로 정규화한 1사이클 WAV를 만든다.
//  2) 영상 1사이클: 미리 합성한 프레임 PNG들을 슬라이드 경계마다 페이드 전환으로 이어 붙인 H.264 무음 영상을 만든다.
//  3) 최종 조립: 1사이클 영상/오디오를 스트림 복사(-c:v copy, -c:a copy)로 반복 결합해 길이만 늘린다.
//     'target' 모드는 목표 길이에서 잘라내고 마지막 END_FADE_OUT_SEC 동안 페이드아웃한다.

import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { END_FADE_OUT_SEC, RESOLUTION_PRESETS } from '../../../shared/presets.ts';
import { buildTimeline, effectiveTrackDuration, type BuiltTimeline } from '../../../shared/timeline.ts';
import type { EncoderPreference, OutputConfig, Project, RenderJob, Resolution } from '../../../shared/types.ts';
import type { FfmpegRunner } from '../media/Ffmpeg.ts';
import type { ProjectStore } from '../project/ProjectStore.ts';
import { composeFrame, frameCachePath } from './FrameComposer.ts';

export interface RenderOptions {
  resolution?: Resolution;
  encoder?: EncoderPreference;
  crf?: number;
  bitrateKbps?: number;
  fps?: number;
  onProgress?: (status: RenderJob['status'], progress: number, message: string) => void;
  signal?: AbortSignal;
}

export interface RenderResult {
  outputPath: string;
  durationSec: number;
  sizeBytes: number;
  timeline: BuiltTimeline;
  encoderUsed: string;
  workDir: string;
}

export class RenderCancelledError extends Error {
  constructor() {
    super('렌더링을 취소했어요.');
    this.name = 'RenderCancelledError';
  }
}

const AUDIO_SAMPLE_RATE = 48_000;
const AUDIO_CHANNELS = 2;
const AUDIO_BITRATE = '192k';
const TARGET_LUFS = -14;
const TARGET_TRUE_PEAK = -1;

export function encoderArgsFor(encoder: EncoderPreference, available: string[], crf: number, bitrateKbps: number): string[] {
  const has = (name: string) => available.includes(name);
  const software = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(clampInt(crf, 14, 30, 20)), '-pix_fmt', 'yuv420p'];
  if (encoder === 'libx264') return software;

  const hardware = (name: string, args: string[]): string[] | null => {
    if (!has(name)) return null;
    return ['-c:v', name, ...args, '-b:v', `${Math.max(1500, bitrateKbps)}k`, '-pix_fmt', 'yuv420p'];
  };

  if (encoder === 'h264_nvenc') {
    return hardware('h264_nvenc', ['-preset', 'p4', '-rc', 'vbr', '-cq', '23']) ?? software;
  }
  if (encoder === 'h264_qsv') {
    return hardware('h264_qsv', ['-preset', 'veryfast', '-global_quality', '23']) ?? software;
  }
  if (encoder === 'h264_amf') {
    return hardware('h264_amf', ['-quality', 'speed', '-rc', 'cqp', '-qp_i', '23', '-qp_p', '23']) ?? software;
  }
  if (encoder === 'h264_videotoolbox') {
    return hardware('h264_videotoolbox', ['-q:v', '60']) ?? software;
  }
  // auto: 하드웨어 가속 우선 탐색 → 소프트웨어
  const autoOrder: Array<() => string[] | null> = [
    () => hardware('h264_nvenc', ['-preset', 'p4', '-rc', 'vbr', '-cq', '23']),
    () => hardware('h264_qsv', ['-preset', 'veryfast', '-global_quality', '23']),
    () => hardware('h264_amf', ['-quality', 'speed', '-rc', 'cqp', '-qp_i', '23', '-qp_p', '23']),
    () => hardware('h264_videotoolbox', ['-q:v', '60']),
  ];
  for (const candidate of autoOrder) {
    const args = candidate();
    if (args) return args;
  }
  return software;
}

export function encoderNameFromArgs(args: string[]): string {
  const index = args.indexOf('-c:v');
  return index >= 0 ? (args[index + 1] ?? 'libx264') : 'libx264';
}

export class RenderPipeline {
  constructor(
    private readonly store: ProjectStore,
    private readonly ffmpeg: FfmpegRunner
  ) {}

  async render(projectId: string, job: RenderJob, options: RenderOptions = {}): Promise<RenderResult> {
    const project = this.store.load(projectId);
    const timeline = buildTimeline({
      tracks: project.tracks,
      images: project.images,
      timeline: project.timeline,
    });
    if (timeline.cycleDurationSec <= 0) {
      throw new Error('렌더링할 곡이 없어요. 먼저 음악을 만들어 주세요.');
    }
    if (timeline.cycleSlides.length === 0) {
      throw new Error('렌더링할 이미지가 없어요. 먼저 이미지를 올려 주세요.');
    }

    const outputConfig = mergeOutputConfig(project.output, options);
    const { width, height } = RESOLUTION_PRESETS[outputConfig.resolution];
    const fps = clampInt(outputConfig.fps, 15, 60, 30);
    const workDir = join(this.store.rendersDir(projectId), job.id);
    await mkdir(workDir, { recursive: true });

    const report = (status: RenderJob['status'], progress: number, message: string) => {
      options.onProgress?.(status, Math.min(99, Math.max(0, progress)), message);
    };
    const throwIfCancelled = () => {
      if (options.signal?.aborted) throw new RenderCancelledError();
    };

    try {
      // 0. 프레임 합성 (이미지별 16:9 cover + 타이틀 오버레이)
      report('preparing', 2, '이미지를 영상 프레임으로 준비하고 있어요');
      const withTitle = Boolean(project.timeline.showOverlay);
      const title = withTitle ? timelineTitle(project, timeline) : '';
      const framePaths = new Map<string, string>();
      const usedImageIds = [...new Set(timeline.cycleSlides.map((slide) => slide.imageId))];
      for (let i = 0; i < usedImageIds.length; i += 1) {
        throwIfCancelled();
        const imageId = usedImageIds[i];
        const image = project.images.find((item) => item.id === imageId);
        if (!image) continue;
        const imagePath = this.store.renameFile(projectId, 'images', image.fileName);
        const framePath = frameCachePath(workDir, imageId, width, height, withTitle);
        await composeFrame({ imagePath, outputPath: framePath, width, height, title });
        framePaths.set(imageId, framePath);
        report('preparing', 2 + ((i + 1) / usedImageIds.length) * 6, `이미지 ${i + 1}/${usedImageIds.length} 준비 중`);
      }

      // 1. 오디오 마스터 (1사이클)
      throwIfCancelled();
      report('audio', 10, '음악을 이어 붙이고 음량을 맞추고 있어요');
      const audioPath = join(workDir, 'cycle-audio.wav');
      await this.buildCycleAudio(project, timeline, audioPath, (pct) => {
        report('audio', 10 + pct * 25, '음악 마스터를 만들고 있어요');
      }, options.signal);

      // 2. 영상 1사이클 (무음, 프레임 페이드 전환)
      throwIfCancelled();
      const videoPath = join(workDir, 'cycle-video.mp4');
      const encoderArgs = encoderArgsFor(
        outputConfig.encoder,
        await this.ffmpegEncoders(),
        outputConfig.crf,
        outputConfig.bitrateKbps
      );
      report('video', 38, '박자에 맞춰 이미지 슬라이드를 만들고 있어요');
      await this.buildCycleVideo(
        timeline,
        framePaths,
        videoPath,
        {
          width,
          height,
          fps,
          encoderArgs,
        },
        (pct) => report('video', 38 + pct * 45, '영상을 인코딩하고 있어요'),
        options.signal
      );

      // 3. 최종 조립 (루프/목표 길이 + 오디오 먹싱 + 페이드아웃)
      throwIfCancelled();
      report('muxing', 85, '최종 영상으로 조립하고 있어요');
      const outputsDir = this.store.outputsDir(projectId);
      const outputName = `kids-music-${project.id}-${job.id}.mp4`;
      const outputPath = join(outputsDir, outputName);
      await this.muxFinal({
        cycleVideoPath: videoPath,
        cycleAudioPath: audioPath,
        outputPath,
        timeline,
        fadeOut: timeline.mode === 'target' ? END_FADE_OUT_SEC : 0,
        encoderArgs,
        onProgress: (pct) => report('muxing', 85 + pct * 14, '최종 영상을 저장하고 있어요'),
        signal: options.signal,
      });

      const fileStat = await stat(outputPath);
      report('done', 100, '영상이 완성됐어요');
      return {
        outputPath,
        durationSec: timeline.totalDurationSec,
        sizeBytes: fileStat.size,
        timeline,
        encoderUsed: encoderNameFromArgs(encoderArgs),
        workDir,
      };
    } catch (error) {
      await rm(workDir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
  }

  private cachedEncoders: string[] | null = null;

  private async ffmpegEncoders(): Promise<string[]> {
    if (this.cachedEncoders) return this.cachedEncoders;
    const info = await this.ffmpeg.getInfo();
    this.cachedEncoders = info.encoders;
    return this.cachedEncoders;
  }

  /** 1사이클 오디오 마스터: 크로스페이드 + 라우드니스 정규화 (-14 LUFS) */
  private async buildCycleAudio(
    project: Project,
    timeline: BuiltTimeline,
    outputPath: string,
    onProgress: (pct: number) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const tracks = timeline.cycleTracks
      .map((span) => ({
        span,
        state: project.tracks.find((track) => track.id === span.trackId),
      }))
      .filter((item): item is { span: (typeof timeline.cycleTracks)[number]; state: NonNullable<typeof item.state> } => Boolean(item.state?.fileName));

    if (tracks.length === 0) throw new Error('오디오를 만들 곡 파일이 없어요.');

    const inputs: string[] = [];
    for (const item of tracks) {
      inputs.push('-i', this.store.renameFile(project.id, 'audio', item.state.fileName as string));
    }

    const filterParts: string[] = [];
    const crossfadeSec = timeline.crossfadeSec;
    if (tracks.length === 1) {
      filterParts.push(
        `[0:a]aresample=${AUDIO_SAMPLE_RATE},aformat=channel_layouts=stereo,apad=pad_dur=0.05,atrim=0:${timeline.cycleDurationSec.toFixed(3)},asetpts=PTS-STARTPTS[mixout]`
      );
    } else {
      let currentLabel = '[0:a]';
      for (let i = 0; i < tracks.length; i += 1) {
        const duration = effectiveTrackDuration(tracks[i].state);
        const fade = Math.min(crossfadeSec, duration * 0.4);
        filterParts.push(
          `[${i}:a]aresample=${AUDIO_SAMPLE_RATE},aformat=channel_layouts=stereo,atrim=0:${duration.toFixed(3)},asetpts=PTS-STARTPTS[t${i}]`
        );
        if (i === 0) {
          currentLabel = `[t0]`;
          continue;
        }
        const outLabel = i === tracks.length - 1 ? '[mix]' : `[x${i}]`;
        // 겹침 시작 시각: 이전 누적 길이 - fade. acrossfade는 첫 입력 종료 기준으로 자동 겹침
        filterParts.push(
          `${currentLabel}[t${i}]acrossfade=d=${fade.toFixed(3)}:c1=tri:c2=tri${outLabel}`
        );
        currentLabel = outLabel;
      }
      if (currentLabel !== '[mix]') {
        filterParts.push(`${currentLabel}anull[mix]`);
      }
      filterParts.push(`[mix]apad=pad_dur=0.05,atrim=0:${timeline.cycleDurationSec.toFixed(3)},asetpts=PTS-STARTPTS[mixout]`);
    }

    const filterGraph = filterParts.join(';');
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      ...inputs,
      '-filter_complex', filterGraph,
      '-map', '[mixout]',
      '-ar', String(AUDIO_SAMPLE_RATE),
      '-ac', String(AUDIO_CHANNELS),
      '-c:a', 'pcm_s16le',
      outputPath,
    ];
    const result = await this.ffmpeg.run(args, {
      signal,
      onProgress: (pct) => onProgress(pct),
      totalDurationSec: timeline.cycleDurationSec,
    });
    if (!result.ok) {
      if (result.cancelled) throw new RenderCancelledError();
      throw new Error(`오디오 마스터 생성에 실패했어요: ${tail(result.stderr)}`);
    }
    onProgress(1);

    // 라우드니스 정규화는 2패스(loudnorm 측정 → 적용) 대신 single-pass loudnorm으로 처리한다.
    const normalizedPath = `${outputPath}.norm.wav`;
    const normalize = await this.ffmpeg.run(
      [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-i', outputPath,
        '-af', `loudnorm=I=${TARGET_LUFS}:TP=${TARGET_TRUE_PEAK}:LRA=11`,
        '-ar', String(AUDIO_SAMPLE_RATE),
        '-ac', String(AUDIO_CHANNELS),
        '-c:a', 'pcm_s16le',
        normalizedPath,
      ],
      { signal, timeoutMs: 600_000 }
    );
    if (normalize.ok) {
      await rm(outputPath, { force: true }).catch(() => {});
      await copyFile(normalizedPath, outputPath);
      await rm(normalizedPath, { force: true }).catch(() => {});
    } else if (normalize.cancelled) {
      throw new RenderCancelledError();
    }
    // loudnorm 실패 시 원본 크로스페이드 오디오를 그대로 사용한다.
  }

  /** 1사이클 영상: 프레임 PNG들을 슬라이드 경계마다 페이드 전환으로 이어 붙인다(무음). */
  private async buildCycleVideo(
    timeline: BuiltTimeline,
    framePaths: Map<string, string>,
    outputPath: string,
    video: { width: number; height: number; fps: number; encoderArgs: string[] },
    onProgress: (pct: number) => void,
    signal?: AbortSignal
  ): Promise<void> {
    const slides = timeline.cycleSlides.filter((slide) => framePaths.has(slide.imageId));
    if (slides.length === 0) throw new Error('영상에 사용할 프레임이 없어요.');

    const fps = video.fps;
    const slideSpans = slides.map((slide) => Math.max(1 / fps, slide.endSec - slide.startSec));
    const minSpan = Math.min(...slideSpans);
    // 전환은 박자 경계 직전에 시작해 경계에서 끝난다(전환 중에도 박자에 맞춰 넘어가는 느낌).
    const transitionSec =
      slides.length > 1 && timeline.transition !== 'cut'
        ? Math.min(timeline.crossfadeSec > 0 ? 1.0 : 0.5, Math.max(0.3, timeline.crossfadeSec * 0.5), minSpan * 0.5)
        : 0;
    const inputs: string[] = [];
    const filterParts: string[] = [];

    for (let i = 0; i < slides.length; i += 1) {
      const framePath = framePaths.get(slides[i].imageId) as string;
      // 첫 슬라이드는 다음 경계까지, 이후 슬라이드는 전환 겹침(transitionSec)만큼 여유를 두고 공급한다.
      const inputDuration = i === 0 ? slideSpans[0] : slideSpans[i] + transitionSec;
      inputs.push('-loop', '1', '-framerate', String(fps), '-t', inputDuration.toFixed(3), '-i', framePath);
      filterParts.push(
        `[${i}:v]scale=${video.width}:${video.height},setsar=1,fps=${fps},format=yuv420p[v${i}]`
      );
    }

    if (slides.length === 1 || transitionSec <= 0) {
      if (slides.length === 1) {
        filterParts.push(`[v0]trim=duration=${timeline.cycleDurationSec.toFixed(3)},setpts=PTS-STARTPTS[outv]`);
      } else {
        filterParts.push(`${slides.map((_, i) => `[v${i}]`).join('')}concat=n=${slides.length}:v=1:a=0[outv]`);
      }
    } else {
      // xfade 체인: i번째 전환은 경계 b_i 직전(transitionSec)에 시작해 경계에서 끝난다.
      let current = '[v0]';
      let chainLength = slideSpans[0];
      for (let i = 1; i < slides.length; i += 1) {
        const boundary = slides[i].startSec;
        const offset = Math.max(0, Math.min(boundary - transitionSec, chainLength - transitionSec));
        const label = i === slides.length - 1 ? '[outv]' : `[xf${i}]`;
        filterParts.push(
          `${current}[v${i}]xfade=transition=fade:duration=${transitionSec.toFixed(3)}:offset=${offset.toFixed(3)}${label}`
        );
        chainLength = offset + slideSpans[i] + transitionSec;
        current = label;
      }
    }

    // 사이클 길이에 정확히 맞춘다(부족분은 마지막 프레임 정지로 채움).
    filterParts.push(`[outv]tpad=stop_mode=clone:stop_duration=1,trim=duration=${timeline.cycleDurationSec.toFixed(3)},setpts=PTS-STARTPTS[finalv]`);

    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      ...inputs,
      '-filter_complex', filterParts.join(';'),
      '-map', '[finalv]',
      '-an',
      ...video.encoderArgs,
      '-r', String(fps),
      '-g', String(fps * 2),
      '-movflags', '+faststart',
      outputPath,
    ];
    const result = await this.ffmpeg.run(args, {
      signal,
      onProgress: (pct) => onProgress(pct),
      totalDurationSec: timeline.cycleDurationSec,
    });
    if (!result.ok) {
      if (result.cancelled) throw new RenderCancelledError();
      throw new Error(`영상 인코딩에 실패했어요: ${tail(result.stderr)}`);
    }
    onProgress(1);
  }

  /** 1사이클 영상/오디오를 반복 결합해 최종 MP4로 조립한다. */
  private async muxFinal(params: {
    cycleVideoPath: string;
    cycleAudioPath: string;
    outputPath: string;
    timeline: BuiltTimeline;
    fadeOut: number;
    encoderArgs: string[];
    onProgress: (pct: number) => void;
    signal?: AbortSignal;
  }): Promise<void> {
    const { cycleVideoPath, cycleAudioPath, outputPath, timeline, fadeOut, encoderArgs } = params;
    const totalDuration = timeline.totalDurationSec;
    const cycles = timeline.cycles;

    // 영상: 1사이클을 N번 반복. 1사이클만 쓰면 재인코딩 없이 복사.
    let videoSource = cycleVideoPath;
    if (cycles > 1) {
      const workDir = dirname(outputPath);
      const listPath = join(workDir, 'concat-list.txt');
      const listLines: string[] = [];
      for (let i = 0; i < cycles; i += 1) {
        listLines.push(`file '${cycleVideoPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`);
      }
      await writeFile(listPath, listLines.join('\n'), 'utf8');
      const repeatedPath = join(workDir, 'repeated-video.mp4');
      const repeatResult = await this.ffmpeg.run(
        ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', repeatedPath],
        { signal: params.signal, timeoutMs: 600_000 }
      );
      await rm(listPath, { force: true }).catch(() => {});
      if (!repeatResult.ok) {
        if (repeatResult.cancelled) throw new RenderCancelledError();
        throw new Error(`영상 반복 결합에 실패했어요: ${tail(repeatResult.stderr)}`);
      }
      videoSource = repeatedPath;
    }

    // 최종 먹싱: 영상 복사 + 오디오는 1사이클을 loop_input으로 반복해 AAC 인코딩.
    // 'target' 모드는 -t로 정확히 목표 길이에서 자르고 오디오/영상 페이드아웃을 적용한다.
    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error', '-i', videoSource];
    if (cycles > 1) {
      args.push('-stream_loop', String(cycles - 1), '-i', cycleAudioPath);
    } else {
      args.push('-i', cycleAudioPath);
    }
    args.push('-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy');

    const audioFilters: string[] = [];
    if (cycles > 1) {
      audioFilters.push(`atrim=0:${totalDuration.toFixed(3)}`, 'asetpts=PTS-STARTPTS');
    }
    if (fadeOut > 0) {
      const fadeStart = Math.max(0, totalDuration - fadeOut);
      audioFilters.push(`afade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
    }
    if (audioFilters.length > 0) {
      args.push('-af', audioFilters.join(','));
    }
    args.push('-c:a', 'aac', '-b:a', AUDIO_BITRATE, '-ar', String(AUDIO_SAMPLE_RATE), '-ac', String(AUDIO_CHANNELS));
    if (fadeOut > 0) {
      const fadeStart = Math.max(0, totalDuration - fadeOut);
      // 페이드아웃은 비디오 재인코딩이 필요하다(목표 시간 모드에서만 사용).
      args.push('-vf', `fade=t=out:st=${fadeStart.toFixed(3)}:d=${fadeOut.toFixed(3)}`);
      args.push(...encoderArgs);
    }
    args.push('-t', totalDuration.toFixed(3));
    args.push('-movflags', '+faststart', outputPath);

    const result = await this.ffmpeg.run(args, {
      signal: params.signal,
      onProgress: (pct) => params.onProgress(pct),
      totalDurationSec: totalDuration,
      timeoutMs: 1_800_000,
    });
    if (!result.ok) {
      if (result.cancelled) throw new RenderCancelledError();
      throw new Error(`최종 영상 조립에 실패했어요: ${tail(result.stderr)}`);
    }
    params.onProgress(1);
    // 임시 반복 영상 정리
    if (videoSource !== cycleVideoPath) await rm(videoSource, { force: true }).catch(() => {});
  }
}

function mergeOutputConfig(base: OutputConfig, options: RenderOptions): OutputConfig {
  return {
    resolution: options.resolution ?? base.resolution,
    fps: options.fps ?? base.fps,
    encoder: options.encoder ?? base.encoder,
    crf: options.crf ?? base.crf,
    bitrateKbps: options.bitrateKbps ?? base.bitrateKbps,
  };
}

function timelineTitle(project: Project, timeline: BuiltTimeline): string {
  const override = project.timeline.overlayTitle?.trim();
  if (override) return override;
  void timeline;
  return project.plan?.youtube.overlayTitle?.trim() || '';
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  const numeric = Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, numeric));
}

function tail(text: string, length = 400): string {
  const trimmed = text.trim();
  return trimmed.length > length ? trimmed.slice(-length) : trimmed;
}

export { readFile };
