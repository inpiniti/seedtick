import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const webRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: webRoot,
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': resolve(webRoot, '..', 'shared'),
    },
  },
  server: {
    port: 4101,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.KD_API_URL ?? 'http://localhost:4100',
        changeOrigin: true,
      },
    },
    fs: {
      allow: [resolve(webRoot, '..')],
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
