export interface EnvConfig {
  gatewaySecret: string;
  clineKeys: string[];
  kiloKeys: string[];
  openrouterKeys: string[];
  geminiKeys: string[];
  opencodeKeys: string[];
  opencodeBaseUrl: string;
  opencodeBridgeConfigured: boolean;
  opencodeAllowPublic: boolean;
  supabaseUrl: string;
  supabaseServiceKey: string;
}

function parseKeys(...values: (string | undefined)[]): string[] {
  const result: string[] = [];
  for (const value of values) {
    if (!value) continue;
    const parts = value
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k.length > 0);
    result.push(...parts);
  }
  return [...new Set(result)];
}

export function loadEnv(): EnvConfig {
  const rawOpencodeBridgeUrl = process.env.OPENCODE_BRIDGE_URL?.trim();
  return {
    gatewaySecret: process.env.GATEWAY_SECRET ?? '',
    clineKeys: parseKeys(process.env.CLINE_API_KEY, process.env.CLINE_API_KEYS),
    kiloKeys: parseKeys(process.env.KILO_API_KEY, process.env.KILO_API_KEYS),
    openrouterKeys: parseKeys(process.env.OPENROUTER_API_KEY, process.env.OPENROUTER_API_KEYS),
    geminiKeys: parseKeys(process.env.GEMINI_API_KEY, process.env.GEMINI_API_KEYS),
    opencodeKeys: parseKeys(process.env.OPENCODE_API_KEY, process.env.OPENCODE_API_KEYS),
    opencodeBaseUrl: rawOpencodeBridgeUrl || 'http://127.0.0.1:4096/v1/chat/completions',
    opencodeBridgeConfigured: Boolean(rawOpencodeBridgeUrl),
    opencodeAllowPublic: process.env.OPENCODE_ALLOW_PUBLIC !== 'false',
    supabaseUrl: process.env.SUPABASE_URL?.trim() ?? '',
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
  };
}

export const env = loadEnv();

export function isOpenCodeAvailable(config: EnvConfig = env): boolean {
  return (
    config.opencodeKeys.length > 0 ||
    (config.opencodeBridgeConfigured && config.opencodeAllowPublic)
  );
}

export function validateEnv(): string[] {
  const errors: string[] = [];
  if (!env.gatewaySecret) errors.push('GATEWAY_SECRET is required');
  if (!env.supabaseUrl || !env.supabaseServiceKey) {
    errors.push(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for DB-stored gateway keys (see supabase/migration_gateway_keys_logs.sql)'
    );
  }
  return errors;
}
