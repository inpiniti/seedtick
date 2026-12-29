import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { config } from '../../server/src/config.ts';
import type { SourceConfig } from './registry.ts';

const GITHUB_API = 'https://api.github.com';
const RAW_BASE = 'https://raw.githubusercontent.com';

export interface TreeEntry {
  path: string;
  type: 'blob' | 'tree';
  size?: number;
}

export interface RepoTree {
  entries: TreeEntry[];
  commitSha: string | null;
  truncated: boolean;
  fromCache: boolean;
  fetchedAt: string;
}

function token(): string {
  return process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
}

function cachePath(source: SourceConfig): string {
  return join(config.dataDir, 'cache', 'trees', `${source.id.replaceAll('/', '__')}.json`);
}

function headers(): Record<string, string> {
  const result: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'knowledge-drill-ingest',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const current = token();
  if (current) result.Authorization = `Bearer ${current}`;
  return result;
}

async function requestJson<T>(url: string, timeoutMs = 45_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers: headers(), signal: controller.signal });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`GitHub API ${response.status}: ${body.slice(0, 240)}`);
    }
    return (await response.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

interface GitTreeResponse {
  sha: string;
  tree: { path: string; type: string; size?: number }[];
  truncated?: boolean;
}

export async function fetchHeadCommitSha(source: {
  repo: string;
  defaultBranch: string;
}): Promise<string | null> {
  try {
    const data = await requestJson<{ sha: string }>(
      `${GITHUB_API}/repos/${source.repo}/commits/${source.defaultBranch}`
    );
    return data.sha;
  } catch {
    return null;
  }
}

export async function fetchRepoTree(
  source: SourceConfig,
  options: { force?: boolean; maxAgeMs?: number } = {}
): Promise<RepoTree> {
  const cachedPath = cachePath(source);
  const maxAge = options.maxAgeMs ?? 6 * 60 * 60 * 1000;
  if (!options.force && existsSync(cachedPath)) {
    try {
      const cached = JSON.parse(readFileSync(cachedPath, 'utf8')) as RepoTree;
      if (Date.now() - new Date(cached.fetchedAt).getTime() < maxAge) {
        return { ...cached, fromCache: true };
      }
    } catch {
      // fall through to refetch
    }
  }

  try {
    const data = await requestJson<GitTreeResponse>(
      `${GITHUB_API}/repos/${source.repo}/git/trees/${source.defaultBranch}?recursive=1`
    );
    const result: RepoTree = {
      entries: data.tree
        .filter((entry) => entry.type === 'blob' || entry.type === 'tree')
        .map((entry) => ({
          path: entry.path,
          type: entry.type === 'tree' ? 'tree' : 'blob',
          size: entry.size,
        })),
      commitSha: await fetchHeadCommitSha(source),
      truncated: Boolean(data.truncated),
      fromCache: false,
      fetchedAt: new Date().toISOString(),
    };
    mkdirSync(dirname(cachedPath), { recursive: true });
    writeFileSync(cachedPath, JSON.stringify(result));
    return result;
  } catch (error) {
    if (existsSync(cachedPath)) {
      const cached = JSON.parse(readFileSync(cachedPath, 'utf8')) as RepoTree;
      return { ...cached, fromCache: true };
    }
    throw error;
  }
}

export async function fetchRawMarkdown(
  source: SourceConfig,
  path: string,
  retries = 2
): Promise<string> {
  const encodedPath = path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const url = `${RAW_BASE}/${source.repo}/${source.defaultBranch}/${encodedPath}`;
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(url, {
        headers: { 'User-Agent': 'knowledge-drill-ingest' },
        signal: controller.signal,
      });
      if (response.status === 404) throw new Error(`원문을 찾지 못했어요 (404): ${path}`);
      if (!response.ok) throw new Error(`원문 요청 실패 (${response.status}): ${path}`);
      return await response.text();
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`원문 요청 실패: ${path}`);
}

export function githubRateLimitHint(): string {
  return token()
    ? 'GITHUB_TOKEN이 설정되어 있어요.'
    : 'GITHUB_TOKEN이 없어 시간당 60회 제한에 걸릴 수 있어요. `GITHUB_TOKEN=$(gh auth token) bun run ingest:all`로 실행해 보세요.';
}
