export interface EnvConfig {
  gatewaySecret: string;
  opencodeBaseUrl: string;
  opencodeBridgeConfigured: boolean;
  opencodeAllowPublic: boolean;
  supabaseUrl: string;
  supabaseServiceKey: string;
  vaultEncryptionKey: string;
}

export function loadEnv(): EnvConfig {
  const rawOpencodeBridgeUrl = process.env.OPENCODE_BRIDGE_URL?.trim();
  return {
    gatewaySecret: process.env.GATEWAY_SECRET ?? '',
    opencodeBaseUrl: rawOpencodeBridgeUrl || 'http://127.0.0.1:4096/v1/chat/completions',
    opencodeBridgeConfigured: Boolean(rawOpencodeBridgeUrl),
    opencodeAllowPublic: process.env.OPENCODE_ALLOW_PUBLIC !== 'false',
    supabaseUrl: process.env.SUPABASE_URL?.trim() ?? '',
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
    vaultEncryptionKey: process.env.VAULT_ENCRYPTION_KEY?.trim() ?? '',
  };
}

export const env = loadEnv();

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
