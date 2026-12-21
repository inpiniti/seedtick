import { env } from '../src/config/env.ts';

const TEST_VAULT_ACCESS_SECRET = 'test-vault-access-secret';

export function authHeader(): Record<string, string> {
  env.vaultAccessSecret = TEST_VAULT_ACCESS_SECRET;
  return { authorization: `Bearer ${TEST_VAULT_ACCESS_SECRET}` };
}
