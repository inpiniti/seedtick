// Windows·macOS 공용 개발 실행기 — API 서버와 Vite 웹을 한 번에 띄운다.
// (cmd.exe에서 `&`가 동작하지 않으므로 Bun.spawn으로 크로스 플랫폼 실행)

const children = [
  Bun.spawn(['bun', '--hot', 'src/server/index.ts'], { stdout: 'inherit', stderr: 'inherit', stdin: 'inherit' }),
  Bun.spawn(['bunx', 'vite', '--host', '127.0.0.1'], { stdout: 'inherit', stderr: 'inherit', stdin: 'inherit' }),
];

const stopAll = () => {
  for (const child of children) {
    try {
      child.kill();
    } catch {
      // 이미 종료됨
    }
  }
};

process.on('SIGINT', () => {
  stopAll();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopAll();
  process.exit(0);
});

const results = await Promise.all(children.map((child) => child.exited));
if (results.some((code) => code !== 0)) {
  stopAll();
  process.exit(results.find((code) => code !== 0) ?? 1);
}
