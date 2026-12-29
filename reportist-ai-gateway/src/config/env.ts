export interface EnvConfig {
  gatewaySecret: string;
  supabaseUrl: string;
  supabaseServiceKey: string;
}

export function loadEnv(): EnvConfig {
  return {
    gatewaySecret: process.env.GATEWAY_SECRET ?? '',
    supabaseUrl: process.env.SUPABASE_URL?.trim() ?? '',
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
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
