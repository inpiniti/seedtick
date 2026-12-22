import { createApiHandler } from './app';

const port = Number(Bun.env.PORT ?? 3001);

Bun.serve({
  hostname: '127.0.0.1',
  port,
  fetch: createApiHandler({ env: Bun.env }),
});

console.log(`Partners API listening on http://127.0.0.1:${port}`);
