// config/env.ts - toss-broker 환경변수 로드 (로컬 PC 전용)

import type { ExecutionMode } from '../types.ts';

export interface BrokerEnvConfig {
  port: number;
  host: string;
  brokerApiToken: string;
  swingMode: ExecutionMode;
  liveCapitalCapPct: number;
  killSwitch: boolean;
  shadowInitialEquityUsd: number;
  tossRestUrl: string;
  tossProxyUrl: string;
  tossClientId: string;
  tossClientSecret: string;
  tossAccessToken: string;
  tossAccountSeq: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  accountId: string;
  discordWebhookUrl: string;
  analyzerUrl: string;
  analyzerToken: string;
  gatewayUrl: string;
  autoOrchestrate: boolean;
}

function clampCap(raw: string | undefined, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(1.0, Math.max(0.05, num));
}

export function loadBrokerEnv(
  source: Record<string, string | undefined> = process.env
): BrokerEnvConfig {
  const rawMode = (source.SWING_MODE ?? 'SHADOW').trim().toUpperCase();
  const swingMode: ExecutionMode = rawMode === 'LIVE' ? 'LIVE' : 'SHADOW';
  const rawPort = Number.parseInt(source.PORT ?? '3100', 10);

  return {
    port: Number.isFinite(rawPort) && rawPort > 0 ? rawPort : 3100,
    host: source.HOST?.trim() || '127.0.0.1',
    brokerApiToken: source.BROKER_API_TOKEN?.trim() || '',
    swingMode,
    liveCapitalCapPct: clampCap(source.LIVE_CAPITAL_CAP_PCT, 0.3),
    killSwitch: source.AI_SWING_KILL_SWITCH?.trim().toLowerCase() === 'true',
    shadowInitialEquityUsd: Math.max(
      100,
      Number(source.SHADOW_INITIAL_EQUITY_USD ?? 10000) || 10000
    ),
    tossRestUrl: (source.TOSS_REST_URL?.trim() || 'https://openapi.tossinvest.com').replace(
      /\/+$/,
      ''
    ),
    tossProxyUrl: source.TOSS_PROXY_URL?.trim() || '',
    tossClientId: source.TOSS_CLIENT_ID?.trim() || '',
    tossClientSecret: source.TOSS_CLIENT_SECRET?.trim() || '',
    tossAccessToken: source.TOSS_ACCESS_TOKEN?.trim() || '',
    tossAccountSeq: source.TOSS_ACCOUNT_SEQ?.trim() || '1',
    supabaseUrl: (source.SUPABASE_URL?.trim() || '').replace(/\/+$/, ''),
    supabaseServiceRoleKey: source.SUPABASE_SERVICE_ROLE_KEY?.trim() || '',
    accountId: source.SWING_ACCOUNT_ID?.trim() || 'default',
    discordWebhookUrl: source.DISCORD_WEBHOOK_URL?.trim() || '',
    analyzerUrl: (
      source.ANALYZER_URL?.trim() || 'https://younginpiniti-coin-bridge.hf.space'
    ).replace(/\/+$/, ''),
    analyzerToken: source.ANALYZER_BATCH_TOKEN?.trim() || '',
    gatewayUrl: (source.GATEWAY_URL?.trim() || 'https://seedtick-ai-gateway.vercel.app').replace(
      /\/+$/,
      ''
    ),
    autoOrchestrate: !['false', '0', 'off'].includes(
      (source.AUTO_ORCHESTRATE ?? '').trim().toLowerCase()
    ),
  };
}
