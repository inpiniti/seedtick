import { env } from '../../config/env.ts';
import {
  VaultEncryptionError,
  decryptVaultValue,
  encryptVaultValue,
  isVaultEncryptionConfigured,
  isVaultValueEncrypted,
} from './VaultEncryption.ts';

export interface VaultServiceOption {
  id: string;
  label: string;
  desc: string;
  loginUrl: string;
}

export interface VaultAccount {
  id: string;
  service: string;
  alias: string;
  loginId: string | null;
  loginUrl: string | null;
  note: string | null;
}

export interface VaultSecret {
  id: string;
  accountId: string;
  kind: string;
  label: string;
  masked: string;
}

export interface VaultProject {
  id: string;
  accountId: string;
  name: string;
  url: string | null;
  note: string | null;
}

export interface VaultState {
  supabaseConfigured: boolean;
  services: VaultServiceOption[];
  accounts: VaultAccount[];
  secrets: VaultSecret[];
  projects: VaultProject[];
}

export type VaultResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string };

interface AccountRow {
  id: string;
  service: string;
  alias: string;
  login_id: string | null;
  login_url: string | null;
  note: string | null;
}

interface SecretRow {
  id: string;
  account_id: string;
  kind: string;
  label: string;
  value: string;
}

interface ProjectRow {
  id: string;
  account_id: string;
  name: string;
  url: string | null;
  note: string | null;
}

const VAULT_SERVICES: VaultServiceOption[] = [
  {
    id: 'supabase',
    label: 'Supabase',
    desc: 'DB·파일 서버',
    loginUrl: 'https://supabase.com/dashboard',
  },
  { id: 'vercel', label: 'Vercel', desc: '호스팅', loginUrl: 'https://vercel.com/dashboard' },
  {
    id: 'railway',
    label: 'Railway',
    desc: '상시 호스팅',
    loginUrl: 'https://railway.app/dashboard',
  },
  { id: 'github', label: 'GitHub', desc: '코드 저장소', loginUrl: 'https://github.com' },
  {
    id: 'huggingface',
    label: 'Hugging Face',
    desc: '모델·스페이스',
    loginUrl: 'https://huggingface.co',
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare',
    desc: '도메인·엣지',
    loginUrl: 'https://dash.cloudflare.com',
  },
  { id: 'fly', label: 'Fly.io', desc: '호스팅', loginUrl: 'https://fly.io/apps' },
  { id: 'render', label: 'Render', desc: '호스팅', loginUrl: 'https://dashboard.render.com' },
  { id: 'other', label: '기타', desc: '직접 입력', loginUrl: '' },
];

const SECRET_KINDS = [
  'password',
  'api_key',
  'token',
  'secret_key',
  'service_role',
  'other',
] as const;
type SecretKind = (typeof SECRET_KINDS)[number];

const MIGRATION_HINT =
  '아직 볼트 저장소가 설정되지 않았어요. supabase/migration_vault_accounts.sql을 SQL Editor에서 실행한 뒤 다시 시도해 주세요.';
const ENCRYPTION_KEY_HINT =
  '볼트 암호화 키가 없거나 형식이 맞지 않아요. Base64 32바이트 VAULT_ENCRYPTION_KEY를 서버 환경변수로 설정해 주세요.';
const STORAGE_ERROR = '볼트 저장소에 연결하지 못했어요. Supabase 설정과 네트워크를 확인해 주세요.';

function success<T>(data: T): VaultResult<T> {
  return { ok: true, status: 200, data };
}

function failure<T>(status: number, message: string): VaultResult<T> {
  return { ok: false, status, message };
}

function supabaseConfigured(): boolean {
  return Boolean(env.supabaseUrl && env.supabaseServiceKey);
}

function vaultConfigured(): boolean {
  return supabaseConfigured() && isVaultEncryptionConfigured();
}

function vaultConfigurationHint(): string {
  return supabaseConfigured() ? ENCRYPTION_KEY_HINT : MIGRATION_HINT;
}

function sbHeaders(prefer?: string): Record<string, string> {
  const headers: Record<string, string> = {
    apikey: env.supabaseServiceKey,
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (!env.supabaseServiceKey.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${env.supabaseServiceKey}`;
  }
  if (prefer) headers.Prefer = prefer;
  return headers;
}

function sbUrl(path: string): string {
  return `${env.supabaseUrl.replace(/\/+$/, '')}/rest/v1/${path}`;
}

async function sbFetch(path: string, init?: RequestInit): Promise<Response | null> {
  if (!supabaseConfigured()) return null;
  try {
    return await fetch(sbUrl(path), init);
  } catch {
    return null;
  }
}

async function encryptStoredValue(
  table: 'vault_accounts' | 'vault_secrets',
  id: string,
  column: 'login_id' | 'value',
  value: string
): Promise<boolean> {
  const encrypted = encryptVaultValue(value);
  const res = await sbFetch(`${table}?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: sbHeaders('return=minimal'),
    body: JSON.stringify({ [column]: encrypted }),
  });
  return Boolean(res?.ok);
}

async function fetchAccounts(): Promise<AccountRow[] | null> {
  const res = await sbFetch(
    'vault_accounts?select=id,service,alias,login_id,login_url,note&order=service.asc,created_at.asc',
    { headers: sbHeaders() }
  );
  if (!res?.ok) return null;
  const rows = (await res.json()) as AccountRow[];
  for (const row of rows) {
    if (
      row.login_id &&
      !isVaultValueEncrypted(row.login_id) &&
      !(await encryptStoredValue('vault_accounts', row.id, 'login_id', row.login_id))
    ) {
      return null;
    }
  }
  return rows;
}

async function fetchSecrets(): Promise<SecretRow[] | null> {
  const res = await sbFetch(
    'vault_secrets?select=id,account_id,kind,label,value&order=created_at.asc',
    { headers: sbHeaders() }
  );
  if (!res?.ok) return null;
  const rows = (await res.json()) as SecretRow[];
  for (const row of rows) {
    if (
      !isVaultValueEncrypted(row.value) &&
      !(await encryptStoredValue('vault_secrets', row.id, 'value', row.value))
    ) {
      return null;
    }
  }
  return rows;
}

async function fetchProjects(): Promise<ProjectRow[] | null> {
  const res = await sbFetch(
    'vault_projects?select=id,account_id,name,url,note&order=created_at.asc',
    { headers: sbHeaders() }
  );
  if (!res?.ok) return null;
  return (await res.json()) as ProjectRow[];
}

function maskValue(kind: string, value: string): string {
  if (kind === 'password') return '••••••••';
  if (value.length <= 8) return '***';
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

function mapAccount(row: AccountRow): VaultAccount {
  return {
    id: row.id,
    service: row.service,
    alias: row.alias,
    loginId: row.login_id ? decryptVaultValue(row.login_id) : null,
    loginUrl: row.login_url,
    note: row.note,
  };
}

function mapSecret(row: SecretRow): VaultSecret {
  return {
    id: row.id,
    accountId: row.account_id,
    kind: row.kind,
    label: row.label,
    masked: maskValue(row.kind, decryptVaultValue(row.value)),
  };
}

function mapProject(row: ProjectRow): VaultProject {
  return { id: row.id, accountId: row.account_id, name: row.name, url: row.url, note: row.note };
}

export class VaultService {
  private async run<T>(action: () => Promise<VaultResult<T>>): Promise<VaultResult<T>> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof VaultEncryptionError) return failure(503, error.message);
      throw error;
    }
  }

  async getState(): Promise<VaultResult<VaultState>> {
    return this.run(async () => {
      if (!supabaseConfigured()) {
        return success({
          supabaseConfigured: false,
          services: VAULT_SERVICES,
          accounts: [],
          secrets: [],
          projects: [],
        });
      }
      if (!isVaultEncryptionConfigured()) return failure(503, ENCRYPTION_KEY_HINT);
      const [accounts, secrets, projects] = await Promise.all([
        fetchAccounts(),
        fetchSecrets(),
        fetchProjects(),
      ]);
      if (!accounts || !secrets || !projects) return failure(503, STORAGE_ERROR);
      return success({
        supabaseConfigured: true,
        services: VAULT_SERVICES,
        accounts: accounts.map(mapAccount),
        secrets: secrets.map(mapSecret),
        projects: projects.map(mapProject),
      });
    });
  }

  async createAccount(input: { service: string; alias: string }): Promise<
    VaultResult<VaultAccount>
  > {
    const alias = input.alias.trim();
    if (!VAULT_SERVICES.some((service) => service.id === input.service)) {
      return failure(400, '지원하지 않는 서비스예요. 서비스를 선택해 주세요.');
    }
    if (!alias) return failure(400, '계정 별칭을 입력해 주세요. 예: 메인 supabase, 회사 vercel');
    if (alias.length > 80) return failure(400, '별칭이 너무 길어요. 80자 이내로 입력해 주세요.');
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const res = await sbFetch('vault_accounts', {
      method: 'POST',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify({ service: input.service, alias }),
    });
    if (!res?.ok) return failure(502, `계정 저장에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as AccountRow[];
    const row = rows[0];
    if (!row) return failure(502, '계정 저장 응답을 확인하지 못했어요. 목록을 새로고침해 주세요.');
    return this.run(async () => success(mapAccount(row)));
  }

  async updateAccount(
    id: string,
    input: { alias?: string; loginId?: string; loginUrl?: string; note?: string }
  ): Promise<VaultResult<VaultAccount>> {
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    let touched = false;
    if (input.alias !== undefined) {
      if (!input.alias.trim()) return failure(400, '별칭은 비워둘 수 없어요.');
      patch.alias = input.alias.trim();
      touched = true;
    }
    for (const [key, column] of [
      ['loginId', 'login_id'],
      ['loginUrl', 'login_url'],
      ['note', 'note'],
    ] as const) {
      const value = input[key];
      if (value !== undefined) {
        const normalized = value.trim();
        patch[column] =
          column === 'login_id' && normalized ? encryptVaultValue(normalized) : normalized || null;
        touched = true;
      }
    }
    if (!touched) return failure(400, '수정할 내용이 없어요. 값을 입력한 뒤 저장해 주세요.');
    const res = await sbFetch(`vault_accounts?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify(patch),
    });
    if (!res?.ok) return failure(502, `계정 수정에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as AccountRow[];
    if (rows.length === 0)
      return failure(404, '수정할 계정을 찾지 못했어요. 목록을 새로고침해 주세요.');
    return this.run(async () => success(mapAccount(rows[0] as AccountRow)));
  }

  async deleteAccount(id: string): Promise<VaultResult<{ deleted: true }>> {
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const res = await sbFetch(`vault_accounts?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: sbHeaders('return=representation'),
    });
    if (!res?.ok) return failure(502, `계정 삭제에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as unknown[];
    if (rows.length === 0)
      return failure(404, '삭제할 계정을 찾지 못했어요. 이미 삭제됐을 수 있어요.');
    return success({ deleted: true });
  }

  async createSecret(input: {
    accountId: string;
    kind?: string;
    label: string;
    value: string;
  }): Promise<VaultResult<VaultSecret>> {
    const accountId = input.accountId.trim();
    const kind = (input.kind ?? 'api_key').trim() as SecretKind;
    const label = input.label.trim();
    if (!accountId) return failure(400, '계정을 먼저 선택해 주세요.');
    if (!SECRET_KINDS.includes(kind)) return failure(400, '지원하지 않는 종류예요.');
    if (!label) return failure(400, '라벨을 입력해 주세요. 예: 로그인 비밀번호, API 키');
    if (!input.value.trim()) return failure(400, '값을 붙여넣어 주세요.');
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const res = await sbFetch('vault_secrets', {
      method: 'POST',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify({
        account_id: accountId,
        kind,
        label,
        value: encryptVaultValue(input.value),
      }),
    });
    if (!res?.ok) return failure(502, `저장에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as SecretRow[];
    const row = rows[0];
    if (!row) return failure(502, '저장 응답을 확인하지 못했어요. 목록을 새로고침해 주세요.');
    return this.run(async () => success(mapSecret(row)));
  }

  async updateSecret(
    id: string,
    input: { label?: string; kind?: string; value?: string }
  ): Promise<VaultResult<VaultSecret>> {
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    let touched = false;
    if (input.label !== undefined) {
      if (!input.label.trim()) return failure(400, '라벨은 비워둘 수 없어요.');
      patch.label = input.label.trim();
      touched = true;
    }
    if (input.kind !== undefined) {
      const kind = input.kind.trim();
      if (!SECRET_KINDS.includes(kind as SecretKind))
        return failure(400, '지원하지 않는 종류예요.');
      patch.kind = kind;
      touched = true;
    }
    if (input.value?.trim()) {
      patch.value = encryptVaultValue(input.value);
      touched = true;
    }
    if (!touched) return failure(400, '수정할 내용이 없어요. 값을 입력한 뒤 저장해 주세요.');
    const res = await sbFetch(`vault_secrets?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify(patch),
    });
    if (!res?.ok) return failure(502, `수정에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as SecretRow[];
    if (rows.length === 0)
      return failure(404, '수정할 항목을 찾지 못했어요. 목록을 새로고침해 주세요.');
    return this.run(async () => success(mapSecret(rows[0] as SecretRow)));
  }

  async deleteSecret(id: string): Promise<VaultResult<{ deleted: true }>> {
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const res = await sbFetch(`vault_secrets?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: sbHeaders('return=representation'),
    });
    if (!res?.ok) return failure(502, `삭제에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as unknown[];
    if (rows.length === 0)
      return failure(404, '삭제할 항목을 찾지 못했어요. 이미 삭제됐을 수 있어요.');
    return success({ deleted: true });
  }

  async revealSecret(
    id: string
  ): Promise<VaultResult<{ kind: string; label: string; value: string }>> {
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const res = await sbFetch(
      `vault_secrets?id=eq.${encodeURIComponent(id)}&select=id,kind,label,value`,
      { headers: sbHeaders() }
    );
    if (!res?.ok) return failure(502, `값을 가져오지 못했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as SecretRow[];
    const row = rows[0];
    if (!row) return failure(404, '값을 찾지 못했어요. 목록을 새로고침해 주세요.');
    if (
      !isVaultValueEncrypted(row.value) &&
      !(await encryptStoredValue('vault_secrets', row.id, 'value', row.value))
    ) {
      return failure(502, STORAGE_ERROR);
    }
    return this.run(async () =>
      success({ kind: row.kind, label: row.label, value: decryptVaultValue(row.value) })
    );
  }

  async createProject(input: {
    accountId: string;
    name: string;
    url?: string;
    note?: string;
  }): Promise<VaultResult<VaultProject>> {
    const accountId = input.accountId.trim();
    const name = input.name.trim();
    const url = input.url?.trim() ?? '';
    const note = input.note?.trim() ?? '';
    if (!accountId) return failure(400, '계정을 먼저 선택해 주세요.');
    if (!name) return failure(400, '프로젝트명을 입력해 주세요.');
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const res = await sbFetch('vault_projects', {
      method: 'POST',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify({
        account_id: accountId,
        name,
        url: url || null,
        note: note || null,
      }),
    });
    if (!res?.ok) return failure(502, `프로젝트 저장에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as ProjectRow[];
    const row = rows[0];
    if (!row)
      return failure(502, '프로젝트 저장 응답을 확인하지 못했어요. 목록을 새로고침해 주세요.');
    return success(mapProject(row));
  }

  async updateProject(
    id: string,
    input: { name?: string; url?: string; note?: string }
  ): Promise<VaultResult<VaultProject>> {
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    let touched = false;
    if (input.name !== undefined) {
      if (!input.name.trim()) return failure(400, '프로젝트명은 비워둘 수 없어요.');
      patch.name = input.name.trim();
      touched = true;
    }
    for (const column of ['url', 'note'] as const) {
      const value = input[column];
      if (value !== undefined) {
        patch[column] = value.trim() || null;
        touched = true;
      }
    }
    if (!touched) return failure(400, '수정할 내용이 없어요. 값을 입력한 뒤 저장해 주세요.');
    const res = await sbFetch(`vault_projects?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: sbHeaders('return=representation'),
      body: JSON.stringify(patch),
    });
    if (!res?.ok) return failure(502, `프로젝트 수정에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as ProjectRow[];
    if (rows.length === 0) return failure(404, '수정할 프로젝트를 찾지 못했어요.');
    return success(mapProject(rows[0] as ProjectRow));
  }

  async deleteProject(id: string): Promise<VaultResult<{ deleted: true }>> {
    if (!vaultConfigured()) return failure(503, vaultConfigurationHint());
    const res = await sbFetch(`vault_projects?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: sbHeaders('return=representation'),
    });
    if (!res?.ok) return failure(502, `프로젝트 삭제에 실패했어요 (HTTP ${res?.status ?? 0}).`);
    const rows = (await res.json()) as unknown[];
    if (rows.length === 0)
      return failure(404, '삭제할 프로젝트를 찾지 못했어요. 이미 삭제됐을 수 있어요.');
    return success({ deleted: true });
  }
}

export const vaultService = new VaultService();
