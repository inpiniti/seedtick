// 오디오 파일에서 BPM과 첫 박(다운비트) 오프셋을 추정한다.
// FFmpeg로 22.05kHz 모노 PCM을 디코딩한 뒤 온셋 강도(에너지 증가량)를 만들고
// 80~170 BPM 범위에서 자기상관으로 주기를 찾는다.

import type { FfmpegRunner } from '../media/Ffmpeg.ts';

export interface TempoEstimate {
  bpm: number;
  firstBeatSec: number;
  confidence: number;
}

const SAMPLE_RATE = 22_050;
const MIN_BPM = 80;
const MAX_BPM = 170;

export function analyzeTempoFromPcm(samples: Float32Array, sampleRate: number = SAMPLE_RATE): TempoEstimate | null {
  if (samples.length < sampleRate * 2) return null;

  // 1. 프레임 에너지 (10ms hop, 20ms window)
  const hop = Math.round(sampleRate * 0.01);
  const windowSize = hop * 2;
  const frameCount = Math.floor((samples.length - windowSize) / hop);
  if (frameCount < 100) return null;
  const energy = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f += 1) {
    let sum = 0;
    const start = f * hop;
    for (let i = 0; i < windowSize; i += 1) {
      const s = samples[start + i];
      sum += s * s;
    }
    energy[f] = Math.sqrt(sum / windowSize);
  }

  // 2. 온셋 강도 = 반파 정류된 로그 에너지 증가량
  const onset = new Float32Array(frameCount);
  for (let f = 1; f < frameCount; f += 1) {
    const prev = Math.log(energy[f - 1] + 1e-5);
    const curr = Math.log(energy[f] + 1e-5);
    onset[f] = Math.max(0, curr - prev);
  }
  // 이동 평균으로 평탄화
  const smooth = new Float32Array(frameCount);
  const radius = 2;
  for (let f = 0; f < frameCount; f += 1) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, f - radius); j <= Math.min(frameCount - 1, f + radius); j += 1) {
      sum += onset[j];
      count += 1;
    }
    smooth[f] = sum / count;
  }

  let mean = 0;
  for (let f = 0; f < frameCount; f += 1) mean += smooth[f];
  mean /= frameCount;
  for (let f = 0; f < frameCount; f += 1) smooth[f] -= mean;

  let variance = 0;
  for (let f = 0; f < frameCount; f += 1) variance += smooth[f] * smooth[f];
  if (variance <= 1e-9) return null;

  // 3. 자기상관으로 BPM 탐색 (10ms 프레임 기준)
  const framesPerSecond = 100;
  const minLag = Math.floor((60 / MAX_BPM) * framesPerSecond); // 170bpm → 35.3 frames
  const maxLag = Math.ceil((60 / MIN_BPM) * framesPerSecond); // 80bpm → 75 frames
  let bestLag = 0;
  let bestScore = -Infinity;
  const scores: number[] = [];
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let sum = 0;
    const limit = Math.min(frameCount - lag, framesPerSecond * 60);
    for (let f = 0; f < limit; f += 1) sum += smooth[f] * smooth[f + lag];
    const score = sum / variance;
    scores.push(score);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }
  if (bestLag === 0 || bestScore <= 0) return null;

  // 4. 인접 lag 보간으로 세밀한 주기 추정
  const idx = bestLag - minLag;
  const prevScore = idx > 0 ? scores[idx - 1] : bestScore;
  const nextScore = idx < scores.length - 1 ? scores[idx + 1] : bestScore;
  const denom = prevScore - 2 * bestScore + nextScore;
  const shift = Math.abs(denom) > 1e-9 ? 0.5 * (prevScore - nextScore) / denom : 0;
  const fineLag = bestLag + Math.max(-0.5, Math.min(0.5, shift));
  const bpm = 60 / (fineLag / framesPerSecond);
  if (!Number.isFinite(bpm) || bpm <= 0) return null;

  // 5. 첫 박 위상: 주기(프레임)를 격자로 놓고 온셋이 가장 몰리는 위상 찾기
  const periodFrames = fineLag;
  let bestPhase = 0;
  let bestPhaseScore = -Infinity;
  const phaseSteps = Math.max(1, Math.round(periodFrames));
  for (let p = 0; p < phaseSteps; p += 1) {
    let score = 0;
    for (let f = p; f < frameCount; f += periodFrames) {
      const i = Math.round(f);
      if (i < frameCount) score += smooth[i];
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestPhase = p / framesPerSecond;
    }
  }

  const confidence = Math.min(1, Math.max(0, bestScore * 2));
  return {
    bpm: Math.round(bpm * 10) / 10,
    firstBeatSec: Math.round(bestPhase * 1000) / 1000,
    confidence: Math.round(confidence * 100) / 100,
  };
}

/** FFmpeg로 오디오 파일을 모노 22.05kHz f32le PCM으로 디코딩해 BPM을 추정한다. */
export async function detectTempoFromFile(
  ffmpeg: FfmpegRunner,
  filePath: string
): Promise<TempoEstimate | null> {
  const result = await decodePcmViaFfmpeg(ffmpeg, filePath);
  if (!result) return null;
  return analyzeTempoFromPcm(result, SAMPLE_RATE);
}

async function decodePcmViaFfmpeg(
  ffmpeg: FfmpegRunner,
  filePath: string
): Promise<Float32Array | null> {
  const { spawn } = await import('node:child_process');
  const binary = ffmpeg.resolvePath();
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    const child = spawn(
      binary,
      [
        '-v', 'error',
        '-i', filePath,
        '-ac', '1',
        '-ar', String(SAMPLE_RATE),
        '-f', 'f32le',
        '-t', '120', // 앞 2분이면 BPM 추정에 충분하다
        'pipe:1',
      ],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    child.stdout.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      total += chunk.length;
    });
    child.on('error', () => resolve(null));
    child.on('close', (code) => {
      if (code !== 0 || total < 4) {
        resolve(null);
        return;
      }
      const buffer = Buffer.concat(chunks);
      const usable = buffer.length - (buffer.length % 4);
      const samples = new Float32Array(usable / 4);
      for (let i = 0; i < samples.length; i += 1) {
        samples[i] = buffer.readFloatLE(i * 4);
      }
      resolve(samples);
    });
  });
}
