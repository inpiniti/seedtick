// index.ts - Agent Board 로컬 러너 데몬 진입점

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDaemonApp } from './app.ts';
import {
  assertAiGatewayConfigured,
  assertSupabaseConfigured,
  loadDaemonEnv,
} from './config/env.ts';
import { SupabaseStore } from './domain/db/SupabaseStore.ts';
import { createLogger } from './domain/logger.ts';
import { RunnerDaemon } from './domain/runner/RunnerDaemon.ts';

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function isDaemonAlreadyListening(host: string, port: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const res = await fetch(`http://${host}:${port}/health`, { signal: controller.signal });
    if (!res.ok) return false;
    const body = (await res.json()) as { service?: string; ok?: boolean };
    return body.ok === true && body.service === 'agent-board-daemon';
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** 동일 PC에서 로컬 러너 데몬이 중복 실행되어 같은 글을 2번 돌리지 않도록 단일 인스턴스 락을 건다. */
async function acquireSingleInstanceLock(
  agentBoardRoot: string,
  host: string,
  port: number
): Promise<() => void> {
  if (await isDaemonAlreadyListening(host, port)) {
    throw new Error(
      `이미 Agent Board 로컬 러너가 실행 중이에요 (http://${host}:${port}). 기존 프로세스를 먼저 종료한 뒤 다시 실행해 주세요.`
    );
  }

  const stateDir = join(agentBoardRoot, '.agent-board');
  mkdirSync(stateDir, { recursive: true });
  const lockPath = join(stateDir, 'runner.lock');

  if (existsSync(lockPath)) {
    const rawPid = readFileSync(lockPath, 'utf8').trim();
    const existingPid = Number.parseInt(rawPid, 10);
    if (existingPid && existingPid !== process.pid && isProcessAlive(existingPid)) {
      throw new Error(
        `이미 Agent Board 로컬 러너(PID ${existingPid})가 실행 중이에요. 중복 실행을 막기 위해 종료합니다.`
      );
    }
  }

  writeFileSync(lockPath, String(process.pid), 'utf8');
  return () => {
    try {
      if (existsSync(lockPath) && readFileSync(lockPath, 'utf8').trim() === String(process.pid)) {
        rmSync(lockPath, { force: true });
      }
    } catch {
      // 종료 시 락 정리 오류 무시
    }
  };
}

async function main(): Promise<void> {
  const logger = createLogger('main');
  const env = loadDaemonEnv();
  assertSupabaseConfigured(env);
  assertAiGatewayConfigured(env);

  const releaseLock = await acquireSingleInstanceLock(env.agentBoardRoot, env.host, env.port);
  process.once('exit', releaseLock);

  const store = new SupabaseStore(env.supabaseUrl, env.supabaseServiceRoleKey);
  const daemon = new RunnerDaemon(env, store);
  const app = createDaemonApp({ env, store, daemon });

  // 초기 역량 동기화 중 중복 실행을 막기 위해 제어 서버 포트를 먼저 바인딩한다.
  app.listen({ hostname: env.host, port: env.port });
  logger.info('Agent Board 데몬 제어 서버 대기 중', {
    url: `http://${env.host}:${env.port}`,
    runnerKey: env.runnerKey,
  });

  try {
    await daemon.start();
  } catch (err) {
    releaseLock();
    throw err;
  }

  const shutdown = async (): Promise<void> => {
    logger.info('종료 시그널 수신 — 데몬 정리 중');
    await daemon.stop();
    releaseLock();
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
  process.on('unhandledRejection', (reason) => {
    const message = reason instanceof Error ? reason.stack || reason.message : String(reason);
    logger.error('처리되지 않은 Promise 거부 감지 (데몬 유지)', {
      error: message,
    });
    void daemon
      .reportDaemonError('DAEMON_UNHANDLED_REJECTION', message, { level: 'ERROR' })
      .catch(() => {});
  });
  process.on('uncaughtException', (err) => {
    const message = err.stack || err.message;
    logger.error('처리되지 않은 예외 감지', {
      error: message,
    });
    void daemon
      .reportDaemonError('DAEMON_UNCAUGHT_EXCEPTION', message, { level: 'CRITICAL' })
      .catch(() => {});
  });
}

if (import.meta.main) {
  main().catch((err) => {
    process.stderr.write(`데몬 실행 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
