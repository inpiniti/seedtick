export interface EnvConfig {
  vaultAccessSecret: string;
  vaultEncryptionKey: string;
  supabaseUrl: string;
  supabaseServiceKey: string;
}

export function loadEnv(): EnvConfig {
  return {
    vaultAccessSecret: process.env.VAULT_ACCESS_SECRET?.trim() ?? '',
    vaultEncryptionKey: process.env.VAULT_ENCRYPTION_KEY?.trim() ?? '',
    supabaseUrl: process.env.SUPABASE_URL?.trim() ?? '',
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '',
  };
}

export const env = loadEnv();
