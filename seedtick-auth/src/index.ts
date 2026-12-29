import { app } from './app.ts';

if (import.meta.main) {
  const port = Number.parseInt(process.env.PORT ?? '3000', 10);
  const server = Bun.serve({ fetch: app.fetch, port });
  console.info(`[seedtick-auth] Server running on http://localhost:${server.port}`);
}

export default app;
