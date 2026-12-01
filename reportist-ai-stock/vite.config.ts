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
  server: {
    port: 5179,
    proxy: {
      '/v1': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://127.0.0.1:3000',
        changeOrigin: true,
      },
    },
  },
});
