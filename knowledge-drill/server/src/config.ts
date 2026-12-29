import { join } from 'node:path';

const root = join(import.meta.dir, '..', '..');
const dataDir = process.env.KD_DATA_DIR ?? join(root, 'data');

function envString(...keys: string[]): string {
  for (const key of keys) {
    const value = process.env[key];
    if (value?.trim()) return value.trim();
  }
  return '';
}

function envNumber(key: string, fallback: number): number {
  const value = process.env[key];
  if (!value?.trim()) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  root,
  port: Number.parseInt(process.env.KD_PORT ?? process.env.PORT ?? '4100', 10),
  dbPath: process.env.KD_DB_PATH ?? join(dataDir, 'drill.sqlite'),
  webDist: join(root, 'web', 'dist'),
  kbDir: join(root, 'kb'),
  seedFile: join(root, 'kb', 'atoms.jsonl.gz'),
  sourceStateFile: join(root, 'kb', 'sources-state.json'),
  dataDir,
  reposDir: join(dataDir, 'repos'),
  auth: {
    user: envString('KD_AUTH_USER'),
    pass: envString('KD_AUTH_PASS'),
  },
  env: {
    llmProvider: envString('KD_LLM_PROVIDER', 'LLM_PROVIDER') || 'seedtick-gateway',
    llmBaseUrl: envString('KD_LLM_BASE_URL', 'LLM_BASE_URL'),
    llmApiKey: envString('KD_LLM_API_KEY', 'LLM_API_KEY', 'GATEWAY_SECRET', 'AI_GATEWAY_SECRET'),
    llmFastModel: envString('KD_LLM_FAST_MODEL', 'LLM_FAST_MODEL'),
    llmSmartModel: envString('KD_LLM_SMART_MODEL', 'LLM_SMART_MODEL'),
    llmEnabled: process.env.KD_LLM_ENABLED !== 'false',
    gatewaySecret: envString('GATEWAY_SECRET', 'AI_GATEWAY_SECRET'),
    ingestMaxDocs: Number.parseInt(process.env.KD_INGEST_MAX_DOCS ?? '700', 10),
    ingestMaxAtoms: Number.parseInt(process.env.KD_INGEST_MAX_ATOMS ?? '1200', 10),
    ingestUseLlm: process.env.KD_INGEST_USE_LLM === 'true',
    // 0이면 주기 자동 동기화를 끈다. 기본값은 24시간마다 head SHA만 가볍게 확인한다.
    autoSyncHours: envNumber('KD_AUTO_SYNC_HOURS', 24),
    autoSyncBootDelayMs: Math.max(0, envNumber('KD_AUTO_SYNC_BOOT_DELAY_MS', 30_000)),
  },
};

export type AppConfig = typeof config;
