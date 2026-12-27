// ExternalSkillDiscovery.ts - skills.sh / GitHub / 웹 검색에서 최신 에이전트 스킬을 발굴·검증·설치

import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scanSkillSecurity } from '../security/secretMasker.ts';
import type { UpsertSkillInput } from '../types.ts';
import { inferSkillTags } from './SkillScanner.ts';

export interface ExternalSkillCandidate {
  slug: string;
  name: string;
  description: string;
  sourceUrl: string;
  markdown: string;
  roleTags: string[];
  languageTags: string[];
  safe: boolean;
  securityNotes: string[];
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface ExternalDiscoveryOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const SITEMAP_URLS = [
  'https://www.skills.sh/sitemap-skills-1.xml',
  'https://www.skills.sh/sitemap-skills-2.xml',
];

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'skill',
  'skills',
  'agent',
  'agents',
  'claude',
]);

function normalizeKeyword(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9가-힣]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function queryTokens(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9가-힣]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|li|h[1-6]|pre|tr|div)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** skills.sh 사이트맵 XML에서 스킬 페이지 URL 목록을 추출한다. */
export function parseSkillsShSitemap(xml: string): string[] {
  const urls: string[] = [];
  for (const match of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
    const url = match[1]?.trim();
    if (url?.includes('skills.sh/') && !url.endsWith('.xml')) urls.push(url);
  }
  return urls;
}

/** skills.sh 스킬 페이지에서 GitHub 설치 커맨드(저장소·스킬명)를 추출한다. */
export function extractSkillsShInstall(
  html: string
): { repoUrl: string; owner: string; repo: string; skillName: string } | null {
  const match = html.match(
    /npx\s+skills\s+add\s+(https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+))(?:\s+--skill\s+([a-z0-9][a-z0-9-]*))?/i
  );
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const skillFromUrl = match[1].split('/').filter(Boolean).pop() ?? match[3];
  return {
    repoUrl: match[1].replace(/\/+$/, ''),
    owner: match[2],
    repo: match[3],
    skillName: match[4] ?? skillFromUrl,
  };
}

/** skills.sh 스킬 페이지 본문에서 렌더링된 SKILL.md 텍스트를 추출한다. */
export function extractSkillsShMarkdown(html: string): string | null {
  const marker = html.indexOf('SKILL.md');
  const start = html.indexOf('class="prose', marker >= 0 ? marker : 0);
  if (start === -1) return null;
  const contentStart = html.indexOf('>', start);
  if (contentStart === -1) return null;
  const rest = html.slice(contentStart + 1);
  const endIdx = rest.indexOf('<div class="bg-');
  const section = endIdx === -1 ? rest.slice(0, 20000) : rest.slice(0, endIdx);
  const text = stripHtml(section);
  return text.length > 80 ? text : null;
}

/** 스킬 본문이 frontmatter 없이도 개별 SKILL.md로 동작하도록 보정한다. */
export function ensureSkillFrontmatter(
  markdown: string,
  meta: { slug: string; description: string; roleTags: string[]; languageTags: string[] }
): string {
  const trimmed = markdown.trim();
  if (/^---\r?\n[\s\S]*?\r?\n---/.test(trimmed)) return `${trimmed}\n`;
  return [
    '---',
    `name: ${meta.slug}`,
    `description: ${meta.description.replace(/\r?\n/g, ' ').slice(0, 300)}`,
    `roles: [${meta.roleTags.join(', ')}]`,
    `languages: [${meta.languageTags.join(', ')}]`,
    '---',
    '',
    trimmed,
    '',
  ].join('\n');
}

export class ExternalSkillDiscovery {
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private sitemapCache: string[] | null = null;

  constructor(options: ExternalDiscoveryOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 10_000;
  }

  private async fetchText(url: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const res = await this.fetchImpl(url, {
        signal: controller.signal,
        headers: {
          'user-agent': 'agent-board-skill-discovery/0.1',
          accept: '*/*',
        },
      });
      if (!res.ok) return null;
      return await res.text();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  private async loadSkillsShIndex(): Promise<string[]> {
    if (this.sitemapCache) return this.sitemapCache;
    const urls: string[] = [];
    for (const sitemapUrl of SITEMAP_URLS) {
      const xml = await this.fetchText(sitemapUrl);
      if (xml) urls.push(...parseSkillsShSitemap(xml));
    }
    this.sitemapCache = [...new Set(urls)];
    return this.sitemapCache;
  }

  /** skills.sh 디렉터리에서 키워드와 관련된 스킬 페이지 URL을 검색한다. */
  async searchSkillsSh(query: string, limit = 5): Promise<string[]> {
    const tokens = queryTokens(query);
    if (tokens.length === 0) return [];
    const urls = await this.loadSkillsShIndex();
    const scored = urls
      .map((url) => {
        const path = (url.split('skills.sh/')[1] ?? '').toLowerCase();
        let score = 0;
        for (const token of tokens) {
          if (path.includes(token)) score += 3;
        }
        return { url, score };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.url.localeCompare(b.url));
    return scored.slice(0, limit).map((e) => e.url);
  }

  private async fetchRawGithubMarkdown(install: {
    owner: string;
    repo: string;
    skillName: string;
  }): Promise<string | null> {
    const candidates = [
      `https://raw.githubusercontent.com/${install.owner}/${install.repo}/main/skills/${install.skillName}/SKILL.md`,
      `https://raw.githubusercontent.com/${install.owner}/${install.repo}/main/${install.skillName}/SKILL.md`,
      `https://raw.githubusercontent.com/${install.owner}/${install.repo}/master/skills/${install.skillName}/SKILL.md`,
      `https://raw.githubusercontent.com/${install.owner}/${install.repo}/master/${install.skillName}/SKILL.md`,
      `https://raw.githubusercontent.com/${install.owner}/${install.repo}/main/SKILL.md`,
    ];
    for (const url of candidates) {
      const markdown = await this.fetchText(url);
      if (markdown && markdown.trim().length > 40) return markdown;
    }
    return null;
  }

  /** skills.sh 스킬 페이지 1건을 조회해 후보 스킬로 변환한다. */
  async fetchSkillFromPage(pageUrl: string): Promise<ExternalSkillCandidate | null> {
    const html = await this.fetchText(pageUrl);
    if (!html) return null;
    const install = extractSkillsShInstall(html);
    const slugRaw = install?.skillName ?? pageUrl.split('/').filter(Boolean).pop() ?? '';
    const slug = normalizeKeyword(slugRaw);
    if (!slug) return null;

    const markdown =
      (install ? await this.fetchRawGithubMarkdown(install) : null) ??
      extractSkillsShMarkdown(html);
    if (!markdown) return null;

    const titleMatch = markdown.match(/^#\s+(.+)$/m);
    const descriptionMatch = markdown.match(/^description:\s*(.+)$/m);
    const description =
      descriptionMatch?.[1]?.trim() ?? `${titleMatch?.[1]?.trim() ?? slug} (skills.sh: ${pageUrl})`;
    const { roleTags, languageTags } = inferSkillTags(slug, description, markdown, {
      roles: [],
      languages: [],
    });
    const security = scanSkillSecurity(markdown);
    return {
      slug,
      name: titleMatch?.[1]?.trim() ?? slug,
      description: description.slice(0, 500),
      sourceUrl: pageUrl,
      markdown: ensureSkillFrontmatter(markdown, { slug, description, roleTags, languageTags }),
      roleTags,
      languageTags,
      safe: security.safe,
      securityNotes: security.findings,
    };
  }

  /** GitHub 저장소 검색으로 SKILL.md를 가진 저장소 후보를 찾는다. */
  async searchGitHub(query: string, limit = 3): Promise<ExternalSkillCandidate[]> {
    const q = encodeURIComponent(`${query} claude skills`);
    const raw = await this.fetchText(
      `https://api.github.com/search/repositories?q=${q}&sort=stars&order=desc&per_page=${limit}`
    );
    if (!raw) return [];
    let data: {
      items?: Array<{
        full_name?: string;
        name?: string;
        description?: string | null;
        html_url?: string;
        default_branch?: string;
      }>;
    };
    try {
      data = JSON.parse(raw) as typeof data;
    } catch {
      return [];
    }
    const results: ExternalSkillCandidate[] = [];
    for (const item of data.items ?? []) {
      if (!item.full_name || !item.name) continue;
      const branch = item.default_branch ?? 'main';
      const url = `https://raw.githubusercontent.com/${item.full_name}/${branch}/SKILL.md`;
      const markdown = await this.fetchText(url);
      if (!markdown || markdown.trim().length < 40) continue;
      const slug = normalizeKeyword(item.name);
      if (!slug) continue;
      const description = item.description ?? `${item.name} skill`;
      const { roleTags, languageTags } = inferSkillTags(slug, description, markdown, {
        roles: [],
        languages: [],
      });
      const security = scanSkillSecurity(markdown);
      results.push({
        slug,
        name: item.name,
        description: description.slice(0, 500),
        sourceUrl: item.html_url ?? url,
        markdown: ensureSkillFrontmatter(markdown, { slug, description, roleTags, languageTags }),
        roleTags,
        languageTags,
        safe: security.safe,
        securityNotes: security.findings,
      });
    }
    return results;
  }

  /** DuckDuckGo HTML 검색으로 최신 스킬/워크플로우 사례 링크를 훑는다. */
  async searchWeb(query: string, limit = 5): Promise<WebSearchResult[]> {
    const html = await this.fetchText(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`
    );
    if (!html) return [];
    const results: WebSearchResult[] = [];
    const pattern =
      /<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
    for (const match of html.matchAll(pattern)) {
      const url = match[1]?.replace(/&amp;/g, '&');
      if (!url) continue;
      results.push({
        url,
        title: stripHtml(match[2] ?? ''),
        snippet: stripHtml(match[3] ?? ''),
      });
      if (results.length >= limit) break;
    }
    return results;
  }

  /** skills.sh 우선, 부족하면 GitHub 검색으로 후보 스킬 목록을 모은다. */
  async discover(
    query: string,
    options: { limit?: number; includeGithub?: boolean } = {}
  ): Promise<ExternalSkillCandidate[]> {
    const limit = options.limit ?? 5;
    const pages = await this.searchSkillsSh(query, Math.min(limit * 2, 10));
    const candidates: ExternalSkillCandidate[] = [];
    const seen = new Set<string>();
    for (const page of pages) {
      if (candidates.length >= limit) break;
      const candidate = await this.fetchSkillFromPage(page);
      if (candidate && !seen.has(candidate.slug)) {
        seen.add(candidate.slug);
        candidates.push(candidate);
      }
    }
    if (candidates.length < limit && options.includeGithub !== false) {
      for (const repoCandidate of await this.searchGitHub(query, limit)) {
        if (candidates.length >= limit) break;
        if (seen.has(repoCandidate.slug)) continue;
        seen.add(repoCandidate.slug);
        candidates.push(repoCandidate);
      }
    }
    return candidates;
  }

  /** 후보를 SKILL.md 파일로 저장하고 스킬 카탈로그 Upsert 입력으로 변환한다. */
  toUpsertInput(candidate: ExternalSkillCandidate, skillsRootDir: string): UpsertSkillInput {
    const targetDir = resolve(join(skillsRootDir, 'registry', candidate.slug));
    mkdirSync(targetDir, { recursive: true });
    const filePath = join(targetDir, 'SKILL.md');
    writeFileSync(filePath, candidate.markdown, 'utf8');
    return {
      slug: candidate.slug,
      name: candidate.name,
      description: candidate.description,
      role_tags: candidate.roleTags,
      language_tags: candidate.languageTags,
      source_type: 'registry',
      source_uri: candidate.sourceUrl,
      local_path: filePath,
      version: '1.0.0',
      content_hash: null,
      content_preview: candidate.markdown.slice(0, 2000),
      trust_level: candidate.safe ? 'community' : 'blocked',
      security_notes:
        candidate.securityNotes.length > 0 ? candidate.securityNotes.join('\n') : null,
      enabled: candidate.safe,
      last_checked_at: new Date().toISOString(),
    };
  }
}
