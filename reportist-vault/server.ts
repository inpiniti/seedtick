import { app } from './src/app.ts';

const port = Number.parseInt(process.env.PORT ?? '3000', 10);

Bun.serve({ fetch: app.fetch, port });
