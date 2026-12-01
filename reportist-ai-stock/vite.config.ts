import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const engineEntry = fileURLToPath(
  new URL('../packages/dialogue-engine/src/index.ts', import.meta.url)
);

/** 로컬 게이트웨이가 없어도 되도록 다른 앱들과 동일하게 배포 게이트웨이를 기본값으로 쓴다. */
const gatewayTarget =
  process.env.STOCK_GATEWAY_URL?.trim() || 'https://seedtick-ai-gateway.vercel.app';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@seedtick/dialogue-engine': engineEntry },
  },
  server: {
    port: 5179,
    proxy: {
      '/v1': {
        target: gatewayTarget,
        changeOrigin: true,
      },
      '/health': {
        target: gatewayTarget,
        changeOrigin: true,
      },
    },
  },
});
