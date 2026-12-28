// FFmpeg 실행 래퍼 — 번들 바이너리(ffmpeg-static) 또는 FFMPEG_PATH 환경변수를 사용한다.
// Windows·macOS 모두에서 동일하게 동작하도록 shell 없이 spawn한다.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import ffmpegStaticPath from 'ffmpeg-static';

export interface FfmpegInfo {
  available: boolean;
  path: string;
  version: string | null;
  encoders: string[];
}

export interface RunFfmpegOptions {
  onProgress?: (progress: number, line: string) => void;
  /** 영상 총 길이(초). 주어지면 -progress 출력의 out_time_ms로 진행률을 계산한다. */
  totalDurationSec?: number;
  signal?: AbortSignal;
  onStderrLine?: (line: string) => void;
  timeoutMs?: number;
}

export interface RunFfmpegResult {
  ok: boolean;
  code: number;
  stderr: string;
  stdout: string;
  cancelled: boolean;
}

export class FfmpegUnavailableError extends Error {
  constructor() {
    super('FFmpeg 실행 파일을 찾을 수 없어요. 의존성을 다시 설치하거나 FFMPEG_PATH를 설정해 주세요.');
    this.name = 'FfmpegUnavailableError';
  }
}

export class FfmpegRunner {
  private readonly configuredPath: string;
  private resolvedPath: string | null = null;

  constructor(configuredPath: string = '') {
    this.configuredPath = configuredPath.trim();
  }

  resolvePath(): string {
    if (this.resolvedPath) return this.resolvedPath;
    const candidates = [this.configuredPath, (ffmpegStaticPath as unknown as string) || ''].filter(
      Boolean
    );
    for (const candidate of candidates) {
      if (existsSync(candidate)) {
        this.resolvedPath = candidate;
        return candidate;
      }
    }
    // PATH의 ffmpeg 폴백 (개발자 PC에 이미 설치된 경우)
    this.resolvedPath = 'ffmpeg';
    return 'ffmpeg';
  }

  isBundled(): boolean {
    const path = this.resolvePath();
    return path !== 'ffmpeg';
  }

  run(args: string[], options: RunFfmpegOptions = {}): Promise<RunFfmpegResult> {
    const binary = this.resolvePath();
    return new Promise((resolve) => {
      let stderr = '';
      let stdout = '';
      let settled = false;
      let cancelled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;

      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(binary, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (error) {
        resolve({
          ok: false,
          code: -1,
          stderr: error instanceof Error ? error.message : String(error),
          stdout: '',
          cancelled: false,
        });
        return;
      }

      const onAbort = () => {
        cancelled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // 이미 종료됨
        }
      };
      if (options.signal) {
        if (options.signal.aborted) onAbort();
        else options.signal.addEventListener('abort', onAbort, { once: true });
      }
      if (options.timeoutMs && options.timeoutMs > 0) {
        timer = setTimeout(() => onAbort(), options.timeoutMs);
      }

      const finish = (code: number, errorMessage?: string) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener('abort', onAbort);
        const finalStderr = errorMessage ? `${stderr}\n${errorMessage}` : stderr;
        resolve({ ok: code === 0 && !cancelled, code, stderr: finalStderr, stdout, cancelled });
      };

      child.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stderr += text;
        if (stderr.length > 200_000) stderr = stderr.slice(-100_000);
        if (options.onStderrLine) {
          for (const line of text.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (trimmed) options.onStderrLine(trimmed);
          }
        }
      });

      // -progress pipe:1 출력과 -version/-encoders 출력 모두 stdout으로 온다
      let stdoutBuffer = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stdout += text;
        if (stdout.length > 400_000) stdout = stdout.slice(-200_000);
        if (!options.onProgress) return;
        stdoutBuffer += text;
        const lines = stdoutBuffer.split(/\r?\n/);
        stdoutBuffer = lines.pop() ?? '';
        for (const line of lines) {
          const match = line.match(/^out_time_(?:us|ms)=(\d+)/);
          if (match && options.totalDurationSec && options.totalDurationSec > 0) {
            const timeSec = Number(match[1]) / 1_000_000;
            const pct = Math.min(1, Math.max(0, timeSec / options.totalDurationSec));
            options.onProgress(pct, line);
          }
        }
      });

      child.on('error', (error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') {
          finish(-2, 'FFmpeg 실행 파일을 찾을 수 없어요.');
          return;
        }
        finish(-1, error.message);
      });
      child.on('close', (code) => finish(code ?? -1));
    });
  }

  async getInfo(): Promise<FfmpegInfo> {
    const path = this.resolvePath();
    const versionResult = await this.run(['-hide_banner', '-version'], { timeoutMs: 15_000 });
    if (!versionResult.ok) {
      return { available: false, path, version: null, encoders: [] };
    }
    const versionText = versionResult.stdout || versionResult.stderr;
    const firstLine = versionText.split(/\r?\n/)[0] ?? '';
    const versionMatch = firstLine.match(/ffmpeg version (\S+)/i);
    const encodersResult = await this.run(['-hide_banner', '-encoders'], { timeoutMs: 15_000 });
    const encodersText = encodersResult.stdout || encodersResult.stderr;
    const encoders = encodersText
      .split(/\r?\n/)
      .map((line) => line.trim().split(/\s+/)[1])
      .filter((name): name is string => Boolean(name));
    return {
      available: true,
      path,
      version: versionMatch?.[1] ?? (firstLine || null),
      encoders,
    };
  }

  /** 파일의 오디오/영상 길이(초)를 ffmpeg stderr의 Duration 줄에서 읽는다. */
  async probeDurationSec(filePath: string): Promise<number | null> {
    const result = await this.run(['-hide_banner', '-i', filePath], { timeoutMs: 15_000 });
    return parseDurationFromStderr(result.stderr);
  }
}

export function parseDurationFromStderr(stderr: string): number | null {
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const total = hours * 3600 + minutes * 60 + seconds;
  return Number.isFinite(total) && total > 0 ? total : null;
}

export function parseFfmpegProgressUs(line: string): number | null {
  const match = line.match(/^out_time_(?:us|ms)=(\d+)/);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value / 1_000_000 : null;
}
