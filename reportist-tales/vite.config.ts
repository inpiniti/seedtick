import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const engineEntry = fileURLToPath(
  new URL('../packages/dialogue-engine/src/index.ts', import.meta.url)
);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@seedtick/dialogue-engine': engineEntry },
  },
  server: { port: 5178 },
});
