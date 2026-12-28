// 서버 환경 설정. .env는 Bun이 자동으로 읽고, 테스트에서는 source를 주입한다.

import { resolve } from 'node:path';

export interface ServerEnv {
  port: number;
  gatewayUrl: string;
  gatewaySecret: string;
  dataDir: string;
  ffmpegPath: string;
  /** 곡 생성 동시 요청 수 (ZeroGPU 쿼터 보호를 위해 기본 1) */
  musicConcurrency: number;
}

export const DEFAULT_GATEWAY_URL = 'https://younginpiniti-ai-gateway.hf.space';
export const DEFAULT_PORT = 4180;

export function loadServerEnv(
  source: Record<string, string | undefined> = process.env,
  cwd: string = process.cwd()
): ServerEnv {
  const parsedPort = source.PORT ? Number.parseInt(source.PORT, 10) : Number.NaN;
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : DEFAULT_PORT;
  const parsedConcurrency = source.MUSIC_CONCURRENCY
    ? Number.parseInt(source.MUSIC_CONCURRENCY, 10)
    : Number.NaN;
  const musicConcurrency =
    Number.isFinite(parsedConcurrency) && parsedConcurrency > 0
      ? Math.min(3, parsedConcurrency)
      : 1;
  return {
    port,
    gatewayUrl: (source.REPORTIST_AI_GATEWAY_URL?.trim() || DEFAULT_GATEWAY_URL).replace(/\/+$/, ''),
    gatewaySecret: source.REPORTIST_AI_GATEWAY_SECRET?.trim() ?? '',
    dataDir: source.KIDS_DATA_DIR?.trim() ? resolve(cwd, source.KIDS_DATA_DIR.trim()) : resolve(cwd, 'data'),
    ffmpegPath: source.FFMPEG_PATH?.trim() ?? '',
    musicConcurrency,
  };
}
