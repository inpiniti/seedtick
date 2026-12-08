/**
 * 개발 모드 러너: API 서버(:4100)와 Vite 개발 서버(:4101)를 함께 띄운다.
 * 사용법: bun run dev
 */
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

const children = [
  Bun.spawn(['bun', 'run', 'server'], {
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
    env: { ...process.env, FORCE_COLOR: '1' },
  }),
  Bun.spawn(['bun', 'run', 'web'], {
    cwd: root,
    stdout: 'inherit',
    stderr: 'inherit',
    env: { ...process.env, FORCE_COLOR: '1' },
  }),
];

let shuttingDown = false;

function shutdown(code = 0): void {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill();
    } catch {
      // 이미 종료된 프로세스는 무시한다.
    }
  }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

const firstExit = await Promise.race(children.map((child) => child.exited));
shutdown(firstExit);
