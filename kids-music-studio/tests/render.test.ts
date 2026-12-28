import { describe, expect, test } from 'bun:test';
import { createCanvas } from '@napi-rs/canvas';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServices } from '../src/server/app.ts';
import { loadServerEnv } from '../src/server/config/env.ts';
import { FfmpegRunner, parseDurationFromStderr, parseFfmpegProgressUs } from '../src/server/domain/media/Ffmpeg.ts';
import { encoderArgsFor, encoderNameFromArgs } from '../src/server/domain/render/RenderPipeline.ts';
import { analyzeTempoFromPcm } from '../src/server/domain/tempo/TempoDetector.ts';

const tempDirs: string[] = [];

afterEachCleanup();
function afterEachCleanup() {
  process.on('exit', () => {
    for (const dir of tempDirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // 무시
      }
    }
  });
}

function makePng(width: number, height: number, color: string): Uint8Array {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  return new Uint8Array(canvas.toBuffer('image/png'));
}

/** 합성 클릭(120 BPM) PCM을 FFmpeg 없이 만든다 */
function makeClickPcm(seconds = 12, bpm = 120, sampleRate = 22050): Float32Array {
  const samples = new Float32Array(seconds * sampleRate);
  const beat = 60 / bpm;
  for (let i = 0; i < samples.length; i += 1) {
    const t = i / sampleRate;
    const phase = t % beat;
    samples[i] = Math.sin(2 * Math.PI * 880 * t) * Math.exp(-phase * 30) * 0.8;
  }
  return samples;
}

describe('Ffmpeg helpers', () => {
  test('parses duration and progress lines', () => {
    expect(parseDurationFromStderr('  Duration: 00:01:02.50, start: 0.000000')).toBe(62.5);
    expect(parseDurationFromStderr('no duration')).toBeNull();
    expect(parseFfmpegProgressUs('out_time_us=2500000')).toBe(2.5);
    expect(parseFfmpegProgressUs('out_time_ms=500000')).toBe(0.5);
    expect(parseFfmpegProgressUs('frame=10')).toBeNull();
  });

  test('bundled ffmpeg-static binary is available', async () => {
    const runner = new FfmpegRunner('');
    const info = await runner.getInfo();
    expect(info.available).toBe(true);
    expect(info.version).not.toBeNull();
    expect(info.encoders).toContain('libx264');
    expect(info.encoders).toContain('aac');
  });
});

describe('encoderArgsFor', () => {
  const available = ['libx264', 'aac', 'h264_nvenc', 'h264_videotoolbox'];

  test('auto prefers hardware when available and falls back to libx264', () => {
    const auto = encoderArgsFor('auto', available, 20, 8000);
    expect(encoderNameFromArgs(auto)).toBe('h264_nvenc');
    const software = encoderArgsFor('auto', ['libx264', 'aac'], 20, 8000);
    expect(encoderNameFromArgs(software)).toBe('libx264');
    expect(software).toContain('20');
  });

  test('explicit encoder falls back when unsupported', () => {
    const qsv = encoderArgsFor('h264_qsv', available, 20, 8000);
    expect(encoderNameFromArgs(qsv)).toBe('libx264');
    const vt = encoderArgsFor('h264_videotoolbox', available, 20, 8000);
    expect(encoderNameFromArgs(vt)).toBe('h264_videotoolbox');
  });
});

describe('analyzeTempoFromPcm', () => {
  test('detects 120 BPM from synthetic clicks', () => {
    const estimate = analyzeTempoFromPcm(makeClickPcm(12, 120));
    expect(estimate).not.toBeNull();
    expect(estimate?.bpm).toBeGreaterThan(117);
    expect(estimate?.bpm).toBeLessThan(123);
  });

  test('returns null for too-short or silent audio', () => {
    expect(analyzeTempoFromPcm(new Float32Array(1000))).toBeNull();
    expect(analyzeTempoFromPcm(new Float32Array(22050 * 5))).toBeNull();
  });
});

describe('RenderPipeline (ffmpeg end-to-end)', () => {
  test('renders x1, repeat and target modes with real audio and images', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kids-music-render-'));
    tempDirs.push(dir);
    const env = loadServerEnv({ KIDS_DATA_DIR: dir }, dir);
    const services = createServices({ env });
    const { store, renders, ffmpeg } = services;
    const info = await ffmpeg.getInfo();
    if (!info.available) {
      console.log('[render.test] ffmpeg를 찾을 수 없어 렌더 테스트를 건너뜁니다.');
      return;
    }

    const project = store.create('렌더 테스트');
    const audioDir = store.audioDir(project.id);
    const imagesDir = store.imagesDir(project.id);
    const ffmpegPath = ffmpeg.resolvePath();
    // 4초짜리 사인파 mp3 두 개를 FFmpeg로 만든다
    for (const [name, freq] of [
      ['a.mp3', '440'],
      ['b.mp3', '550'],
    ] as const) {
      const generated = spawnSync(ffmpegPath, [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=4`,
        '-c:a', 'libmp3lame', '-q:a', '6', join(audioDir, name),
      ]);
      expect(generated.status).toBe(0);
    }
    await Bun.write(join(imagesDir, 'i1.png'), makePng(1280, 720, '#bfe3ff'));
    await Bun.write(join(imagesDir, 'i2.png'), makePng(1280, 720, '#ffb3c7'));

    store.update(project.id, (draft) => {
      draft.tracks = [
        { id: 't1', index: 0, titleKo: '곡 1', titleEn: 'A', promptEn: 'p', seconds: 4, status: 'done', actualSeconds: 4, bpm: 120, fileName: 'a.mp3' },
        { id: 't2', index: 1, titleKo: '곡 2', titleEn: 'B', promptEn: 'p', seconds: 4, status: 'done', actualSeconds: 4, bpm: 120, fileName: 'b.mp3' },
      ];
      draft.images = [
        { id: 'i1', fileName: 'i1.png', labelKo: '장면 1', promptEn: '', width: 1280, height: 720, isThumbnail: true, createdAt: new Date().toISOString(), clip: null },
        { id: 'i2', fileName: 'i2.png', labelKo: '장면 2', promptEn: '', width: 1280, height: 720, isThumbnail: false, createdAt: new Date().toISOString(), clip: null },
      ];
      draft.timeline = { ...draft.timeline, loopMode: 'repeat', repeatCount: 2, beatsPerSlide: 4, crossfadeSec: 1, showOverlay: true, overlayTitle: 'test title' };
      draft.output = { ...draft.output, resolution: '720p', encoder: 'libx264', crf: 30, fps: 15 };
    });

    const waitRender = async (): Promise<void> => {
      for (let i = 0; i < 120; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        const job = store.load(project.id).renders[0];
        if (job.status === 'done' || job.status === 'error' || job.status === 'cancelled') {
          if (job.status !== 'done') throw new Error(`render failed: ${job.error}`);
          return;
        }
      }
      throw new Error('render timeout');
    };

    // 1) repeat 2회: 사이클 7초(4+4-1) → 14초
    const started = renders.start(project.id, { resolution: '720p', encoder: 'libx264', crf: 30, fps: 15 });
    expect(started.job).not.toBeNull();
    await waitRender();
    let job = store.load(project.id).renders[0];
    const out = join(store.outputsDir(project.id), job.outputFile as string);
    expect(job.sizeBytes).toBeGreaterThan(10_000);
    expect(await ffmpeg.probeDurationSec(out)).toBeCloseTo(14, 1);

    // 2) target 1분 → 정확히 60초 + 페이드아웃
    store.update(project.id, (draft) => {
      draft.timeline = { ...draft.timeline, loopMode: 'target', targetMinutes: 1 };
    });
    renders.start(project.id, { resolution: '720p', encoder: 'libx264', crf: 30, fps: 15 });
    await waitRender();
    job = store.load(project.id).renders[0];
    const targetOut = join(store.outputsDir(project.id), job.outputFile as string);
    expect(await ffmpeg.probeDurationSec(targetOut)).toBeCloseTo(60, 1);

    // 3) 렌더 취소/삭제 API
    expect(await renders.deleteRender(project.id, job.id)).toBe(true);
    expect(store.load(project.id).renders).toHaveLength(1);
  }, 180_000);
});
