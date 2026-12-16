// index.ts - Bun / Vercel 엔트리포인트

import { existsSync } from 'node:fs';
import { app } from './app.ts';
import { env, validateEnv } from './config/env.ts';
import { proxyService } from './domain/proxy/ProxyService.ts';

interface ShimProcess {
  pid: number;
  exited: Promise<number>;
  kill: () => void;
}

declare const Bun: {
  serve: (options: { fetch: (req: Request) => Response | Promise<Response>; port: number }) => {
    port: number;
  };
  spawn: (
    cmd: string[],
    options: { cwd?: string; env?: Record<string, string>; stdout?: string; stderr?: string }
  ) => ShimProcess;
};

// 환경변수 검증 로그 (서버리스 환경에서 프로세스가 죽지 않도록 warn만 로깅)
const envErrors = validateEnv();
if (envErrors.length > 0) {
  console.warn('[Gateway] Environment validation warning:');
  for (const err of envErrors) {
    console.warn(`  - ${err}`);
  }
}

// 프록시 서비스 초기화 (인메모리 쿨다운/할당량 상태 정리)
try {
  await proxyService.initialize();
} catch (err) {
  console.error('[Gateway] Failed to initialize proxyService:', err);
}

// 롱런 모드(HF Space/Docker)에서는 OpenCode shim 동거 프로세스를 띄운다.
// 이전에는 analyzer가 브릿지 역할이었지만, gateway가 HF로 옮기면서 shim을 직접 소유한다.
// shim은 127.0.0.1:4096에 바인딩되고 GATEWAY_SECRET을 시크릿으로 검증하므로 외부 노출이 없다.
// 종료되면 워치독이 지수 백오프로 재시작한다. 끄려면 OPENCODE_SHIM_AUTOSTART=false.
let shimProc: ShimProcess | null = null;
let shimStopping = false;
let shimRestartDelayMs = 1_000;

function spawnOpenCodeShim(shimDir: string): void {
  try {
    shimProc = Bun.spawn(['bun', 'src/server.ts'], {
      cwd: shimDir,
      env: {
        ...(process.env as Record<string, string>),
        OPENCODE_SHIM_PORT: process.env.OPENCODE_SHIM_PORT ?? '4096',
        OPENCODE_SHIM_SECRET: env.gatewaySecret,
      },
      stdout: 'inherit',
      stderr: 'inherit',
    });
    console.info(`[Gateway] OpenCode shim spawned (pid=${shimProc.pid}, dir=${shimDir})`);
    shimRestartDelayMs = 1_000;
    shimProc.exited.then((code) => {
      shimProc = null;
      if (shimStopping) return;
      console.error(
        `[Gateway] OpenCode shim exited (code=${code}); restarting in ${shimRestartDelayMs}ms`
      );
      setTimeout(() => spawnOpenCodeShim(shimDir), shimRestartDelayMs);
      shimRestartDelayMs = Math.min(shimRestartDelayMs * 2, 30_000);
    });
  } catch (error) {
    console.error('[Gateway] OpenCode shim spawn failed:', error);
  }
}

function startOpenCodeShim(): void {
  if (process.env.OPENCODE_SHIM_AUTOSTART === 'false') return;
  const shimDir = `${import.meta.dir}/../opencode-shim`;
  if (!existsSync(`${shimDir}/src/server.ts`)) {
    console.warn(`[Gateway] OpenCode shim not found at ${shimDir}; skipping autostart`);
    return;
  }
  spawnOpenCodeShim(shimDir);
  const stopShim = () => {
    shimStopping = true;
    shimProc?.kill();
  };
  process.on('SIGTERM', stopShim);
  process.on('SIGINT', stopShim);
}

// 로컬/HF에서 직접 메인 파일로 실행할 때만 포트 리슨 (Vercel 함수 환경에서는 실행되지 않음)
// HF Space에서는 Bun.serve 롱런 모드가 정석이며, shim도 함께 기동된다.
if (import.meta.main) {
  startOpenCodeShim();
  const port = process.env.PORT ? Number.parseInt(process.env.PORT) : 3000;
  const server = Bun.serve({
    fetch: app.fetch,
    port,
  });
  console.info(`[Gateway] Server running on http://localhost:${server.port}`);
  console.info('[Gateway] Ready to accept requests');
}

// Vercel Serverless Function 배포를 위해 Elysia 인스턴스를 default export
export default app;
