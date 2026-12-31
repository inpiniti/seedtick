// SkillScanner.ts - 로컬 스킬 스캔, 역할×언어 태그 추론, 보안 정적 검증 및 MCP 헬스체크

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { scanSkillSecurity } from '../security/secretMasker.ts';
import type {
  McpHealthStatus,
  McpServerRecord,
  SkillRecord,
  SkillSourceType,
  UpsertMcpServerInput,
  UpsertSkillInput,
} from '../types.ts';

interface ParsedFrontmatter {
  name?: string;
  description?: string;
  roles: string[];
  languages: string[];
  version?: string;
}

const ROLE_KEYWORDS: Array<{ role: string; patterns: RegExp[] }> = [
  { role: 'orchestrator', patterns: [/orchestrat/i, /\bpm\b/i, /subagent/i, /delegat/i] },
  {
    role: 'design',
    patterns: [/design/i, /toss-design/i, /\bui\b/i, /\bux\b/i, /layout/i, /디자인/i],
  },
  { role: 'security', patterns: [/security/i, /audit/i, /\brls\b/i, /owasp/i, /보안/i, /취약점/i] },
  {
    role: 'testing',
    patterns: [/\btest/i, /\btdd\b/i, /vitest/i, /pytest/i, /playwright/i, /테스트/i],
  },
  {
    role: 'debugging',
    patterns: [/debug/i, /diagnos/i, /bug/i, /troubleshoot/i, /디버깅/i, /버그/i],
  },
  { role: 'frontend', patterns: [/react/i, /next\.?js/i, /vite/i, /component/i, /프론트/i] },
  { role: 'backend', patterns: [/elysia/i, /fastapi/i, /api/i, /server/i, /백엔드/i] },
  {
    role: 'architecture',
    patterns: [/domain/i, /\bddd\b/i, /architecture/i, /아키텍처/i, /도메인/i],
  },
  { role: 'upgrade', patterns: [/upgrade/i, /maintenance/i, /curat/i, /업그레이드/i] },
];

const LANGUAGE_KEYWORDS: Array<{ lang: string; patterns: RegExp[] }> = [
  { lang: 'typescript', patterns: [/typescript/i, /\bts\b/i, /tsx/i] },
  { lang: 'javascript', patterns: [/javascript/i, /\bjs\b/i, /jsx/i, /bun\b/i, /node\b/i] },
  { lang: 'css', patterns: [/\bcss\b/i, /tailwind/i, /scss/i, /style/i, /토큰/i] },
  { lang: 'react', patterns: [/react/i, /next\.?js/i, /vercel/i] },
  { lang: 'python', patterns: [/python/i, /fastapi/i, /pytest/i, /ruff/i] },
  { lang: 'sql', patterns: [/\bsql\b/i, /postgres/i, /supabase/i, /\brls\b/i] },
];

function parseInlineArray(raw: string): string[] {
  const trimmed = raw.trim();
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed.slice(1, -1) : trimmed;
  return inner
    .split(',')
    .map((item) =>
      item
        .trim()
        .replace(/^['"]|['"]$/g, '')
        .toLowerCase()
    )
    .filter(Boolean);
}

/** SKILL.md 상단 YAML frontmatter에서 이름·설명·태그를 안전하게 파싱한다. */
export function parseSkillFrontmatter(raw: string): ParsedFrontmatter {
  const result: ParsedFrontmatter = { roles: [], languages: [] };
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match?.[1]) return result;

  const lines = match[1].split(/\r?\n/);
  for (const line of lines) {
    const kv = line.match(/^\s*([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
    if (!kv?.[1] || !kv[2]) continue;
    const key = kv[1].toLowerCase();
    const val = kv[2].trim().replace(/^['"]|['"]$/g, '');
    if (key === 'name') result.name = val;
    else if (key === 'description') result.description = val;
    else if (key === 'version') result.version = val;
    else if (key === 'roles' || key === 'role_tags') result.roles.push(...parseInlineArray(kv[2]));
    else if (key === 'languages' || key === 'language_tags') {
      result.languages.push(...parseInlineArray(kv[2]));
    }
  }
  return result;
}

export function inferSkillTags(
  slug: string,
  description: string,
  body: string,
  explicit: { roles: string[]; languages: string[] }
): { roleTags: string[]; languageTags: string[] } {
  const haystack = `${slug}\n${description}\n${body.slice(0, 1500)}`;
  const roles = new Set<string>(explicit.roles);
  const languages = new Set<string>(explicit.languages);

  for (const rule of ROLE_KEYWORDS) {
    if (rule.patterns.some((p) => p.test(haystack))) {
      roles.add(rule.role);
    }
  }
  for (const rule of LANGUAGE_KEYWORDS) {
    if (rule.patterns.some((p) => p.test(haystack))) {
      languages.add(rule.lang);
    }
  }

  if (roles.size === 0) roles.add('general');
  return {
    roleTags: [...roles],
    languageTags: [...languages],
  };
}

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export function scanDirectory(dirPath: string, sourceType: SkillSourceType): UpsertSkillInput[] {
  if (!existsSync(dirPath)) return [];
  let entries: string[];
  try {
    entries = readdirSync(dirPath);
  } catch {
    return [];
  }

  const now = new Date().toISOString();
  const discovered: UpsertSkillInput[] = [];

  for (const entry of entries) {
    const fullDir = join(dirPath, entry);
    try {
      if (!statSync(fullDir).isDirectory()) continue;
    } catch {
      continue;
    }

    const skillFile = join(fullDir, 'SKILL.md');
    if (!existsSync(skillFile)) continue;

    let raw = '';
    try {
      raw = readFileSync(skillFile, 'utf8');
    } catch {
      continue;
    }

    const fm = parseSkillFrontmatter(raw);
    const slug = (fm.name ?? entry)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!slug) continue;

    const description = fm.description ?? `${slug} 로컬 스킬`;
    const { roleTags, languageTags } = inferSkillTags(slug, description, raw, {
      roles: fm.roles,
      languages: fm.languages,
    });
    const security = scanSkillSecurity(raw);
    // 신뢰 경계: 워크스페이스/레포 내부(repo_local, board_core)만 자동으로 verified 승격한다.
    // ~/.claude/skills 같은 외부(global_claude) 소스는 안전 검사를 통과해도 community까지만 허용한다.
    const isTrustedLocalSource = sourceType === 'repo_local' || sourceType === 'board_core';

    discovered.push({
      slug,
      name: fm.name ?? entry,
      description: description.slice(0, 500),
      role_tags: roleTags,
      language_tags: languageTags,
      source_type: sourceType,
      source_uri: null,
      local_path: resolve(skillFile),
      version: fm.version ?? '1.0.0',
      content_hash: sha256(raw),
      content_preview: raw.slice(0, 2000),
      trust_level: security.safe ? (isTrustedLocalSource ? 'verified' : 'community') : 'blocked',
      security_notes: security.findings.length > 0 ? security.findings.join('\n') : null,
      enabled: security.safe,
      last_checked_at: now,
    });
  }

  return discovered;
}

/** 보드 코어 스킬, 모노레포 .agents/skills, 글로벌 ~/.claude/skills를 모두 스캔한다. */
export function scanLocalSkills(options: {
  agentBoardRoot: string;
  workspaceRoot: string;
  includeGlobalClaude?: boolean;
}): UpsertSkillInput[] {
  const bySlug = new Map<string, UpsertSkillInput>();
  const dirs: Array<{ path: string; source: SkillSourceType }> = [];

  if (options.includeGlobalClaude !== false) {
    dirs.push({ path: join(homedir(), '.claude', 'skills'), source: 'global_claude' });
  }
  dirs.push({ path: join(options.workspaceRoot, '.agents', 'skills'), source: 'repo_local' });
  dirs.push({ path: join(options.agentBoardRoot, 'skills'), source: 'board_core' });

  // 뒤에 오는 소스가 더 높은 우선순위를 가진다 (board_core > repo_local > global_claude).
  for (const target of dirs) {
    for (const skill of scanDirectory(target.path, target.source)) {
      bySlug.set(skill.slug, skill);
    }
  }
  return [...bySlug.values()];
}

/** PM·오케스트레이션 전용 스킬 slug 목록 (서브에이전트 자동 장착·주입 대상에서 제외). */
export const PM_ONLY_SKILL_SLUGS = new Set([
  'pm-orchestration',
  'subagent-factory',
  'biweekly-upgrade-auditor',
  'skill-curator',
]);

const PM_ONLY_ROLES = new Set(['orchestrator', 'pm', 'delegation', 'upgrade']);

const COMPATIBLE_SECONDARY_ROLES: Record<string, readonly string[]> = {
  frontend: ['design'],
  design: ['frontend'],
  review: ['security', 'testing', 'debugging'],
  security: ['review'],
  testing: ['debugging'],
  debugging: ['testing'],
  implementation: ['debugging', 'testing', 'frontend', 'backend'],
  backend: ['debugging', 'testing', 'security'],
};

/** PM 오케스트레이터 전용 스킬인지 판별한다(서브에이전트에 주입하면 토큰 낭비·역할 혼동을 유발). */
export function isPmOnlySkill(
  skill: Pick<SkillRecord, 'slug' | 'source_type' | 'role_tags'>
): boolean {
  if (skill.source_type === 'board_core') return true;
  if (PM_ONLY_SKILL_SLUGS.has(skill.slug.toLowerCase())) return true;
  if (skill.role_tags.length === 0) return false;
  return skill.role_tags.every((tag) => PM_ONLY_ROLES.has(tag.toLowerCase()));
}

/** 역할 및 언어 태그에 가장 잘 맞는 검증된 스킬 목록을 점수순으로 반환한다. */
export function matchSkillsForRoleAndLanguages(
  skills: SkillRecord[],
  specialtyRole: string,
  languages: string[],
  maxSkills = 5,
  options: { excludePmOnly?: boolean } = {}
): SkillRecord[] {
  const targetRole = specialtyRole.trim().toLowerCase() || 'general';
  const targetLangs = new Set(languages.map((l) => l.trim().toLowerCase()).filter(Boolean));
  const compatibleRoles = COMPATIBLE_SECONDARY_ROLES[targetRole] ?? [];

  const scored = skills
    .filter((skill) => {
      if (!skill.enabled || skill.trust_level === 'blocked') return false;
      if (options.excludePmOnly && isPmOnlySkill(skill)) return false;
      return true;
    })
    .map((skill) => {
      let roleScore = 0;
      let langScore = 0;
      const roleSet = new Set(skill.role_tags.map((t) => t.toLowerCase()));
      const langSet = new Set(skill.language_tags.map((t) => t.toLowerCase()));

      if (roleSet.has(targetRole)) roleScore += 10;
      else if (compatibleRoles.some((compat) => roleSet.has(compat))) roleScore += 4;
      else if (roleSet.has('general')) roleScore += 3;
      if (targetRole === 'orchestrator' && skill.source_type === 'board_core') roleScore += 8;

      for (const lang of targetLangs) {
        if (langSet.has(lang)) langScore += 5;
      }

      // 특정 역할이 지정된 경우 역할 관련성이 전혀 없는 스킬이 언어 1개(예: typescript)만 겹친다는
      // 이유로 자동 장착되는 오염(예: expo-react-native, add-domain 등)을 차단한다.
      if (targetRole !== 'general' && roleScore === 0) {
        return { skill, score: 0 };
      }

      let score = roleScore + langScore;
      if (score > 0) {
        if (skill.trust_level === 'verified') score += 2;
        if (skill.source_type === 'repo_local' || skill.source_type === 'board_core') score += 1;
      }

      return { skill, score };
    })
    .filter((entry) => entry.score >= 5)
    .sort((a, b) => b.score - a.score || a.skill.slug.localeCompare(b.skill.slug));

  return scored.slice(0, maxSkills).map((entry) => entry.skill);
}

/** PM 기본 탑재용 코어 MCP 카탈로그 템플릿을 생성한다 (시크릿 값은 저장하지 않고 키 이름만 기록). */
export function buildDefaultMcpServers(agentBoardRoot: string): UpsertMcpServerInput[] {
  const mcpEntry = resolve(agentBoardRoot, 'src', 'mcp', 'server.ts');
  const now = new Date().toISOString();

  return [
    {
      slug: 'agent-board',
      name: 'Agent Board MCP',
      description: '게시판 조회·댓글·서브태스크·서브에이전트 생성/배정 전용 코어 MCP 서버',
      transport: 'stdio',
      command_or_url: 'bun',
      args_json: [mcpEntry],
      required_env_keys: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
      scope_tags: ['pm', 'subagent', 'board', 'orchestrator'],
      version: '0.1.0',
      trust_level: 'verified',
      health_status: 'unknown',
      health_detail: null,
      enabled: true,
      last_checked_at: now,
    },
    {
      slug: 'context7',
      name: 'Context7 Docs MCP',
      description: '최신 라이브러리·프레임워크 공식 문서를 조회하는 문서 검색 MCP',
      transport: 'stdio',
      command_or_url: 'npx',
      args_json: ['-y', '@upstash/context7-mcp@latest'],
      required_env_keys: [],
      scope_tags: ['pm', 'frontend', 'backend', 'testing', 'debugging'],
      version: 'latest',
      trust_level: 'verified',
      health_status: 'unknown',
      health_detail: null,
      enabled: true,
      last_checked_at: now,
    },
    {
      slug: 'github',
      name: 'GitHub MCP',
      description:
        '이슈·PR·리포지토리 메타데이터 조회용 GitHub MCP (GITHUB_PERSONAL_ACCESS_TOKEN 필요)',
      transport: 'stdio',
      command_or_url: 'npx',
      args_json: ['-y', '@modelcontextprotocol/server-github'],
      required_env_keys: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
      scope_tags: ['pm', 'architecture', 'security'],
      version: 'latest',
      trust_level: 'verified',
      health_status: 'unknown',
      health_detail: null,
      enabled: true,
      last_checked_at: now,
    },
  ];
}

/** MCP 서버 목록의 로컬 환경변수 충족 여부와 실행 커맨드 가용성을 점검한다. */
export function evaluateMcpHealth(
  server: Pick<McpServerRecord, 'slug' | 'transport' | 'command_or_url' | 'required_env_keys'>,
  env: Record<string, string | undefined> = process.env
): { status: McpHealthStatus; detail: string } {
  const missingKeys = server.required_env_keys.filter((key) => !(env[key] ?? '').trim());
  if (missingKeys.length > 0) {
    return {
      status: 'missing_env',
      detail: `로컬 .env에 필요한 키가 비어 있어요: ${missingKeys.join(', ')}`,
    };
  }

  if (server.transport === 'http' || server.transport === 'sse') {
    if (!/^https?:\/\//i.test(server.command_or_url)) {
      return {
        status: 'degraded',
        detail: `유효하지 않은 MCP URL 형식: ${server.command_or_url}`,
      };
    }
    return { status: 'healthy', detail: '원격 MCP 엔드포인트 설정 완료' };
  }

  const cmd = server.command_or_url.trim();
  if (!cmd) {
    return { status: 'degraded', detail: '실행 명령어가 비어 있어요.' };
  }
  return { status: 'healthy', detail: `stdio 명령어(${cmd}) 준비 완료` };
}
