// documentSnapshots.ts - 댓글 본문의 로컬 문서 경로 추출 및 안전한 스냅샷 수집

import { closeSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { maskSecrets } from '../security/secretMasker.ts';
import type { CreateDocumentInput } from '../types.ts';

export const MAX_DOCUMENT_SNAPSHOTS = 5;
export const MAX_DOCUMENT_BYTES = 200_000;

const EXT_ALTERNATION =
  '(?:env\\.example|sql|md|tsx?|jsx?|mjs|cjs|json|css|html|py|yml|yaml|toml|txt|sh|ps1)';

const HAS_DOCUMENT_EXTENSION_RE = new RegExp(`\\.${EXT_ALTERNATION}$`, 'i');
const LINE_SUFFIX_RE = new RegExp(`(\\.${EXT_ALTERNATION})(?::\\d+(?:(?:-|:|,)\\d+)*)$`, 'i');
const READ_MARGIN_BYTES = 64;
const INLINE_CODE_RE = /`([^`\n]+)`/g;
const MARKDOWN_LINK_RE = /\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
const PATH_TOKEN_RE = /[A-Za-z0-9_./\\@:+-]+/g;

const ALLOWED_EXTENSIONS = new Set([
  'sql',
  'md',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'css',
  'html',
  'py',
  'yml',
  'yaml',
  'toml',
  'txt',
  'sh',
  'ps1',
  'env.example',
]);

const LANGUAGE_BY_EXT: Record<string, string> = {
  sql: 'sql',
  md: 'markdown',
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  css: 'css',
  html: 'html',
  py: 'python',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  txt: 'text',
  sh: 'bash',
  ps1: 'powershell',
  'env.example': 'ini',
};

const EXCLUDED_SEGMENTS = new Set(['node_modules', '.git', '.agent-board', 'dist', 'build']);

function cleanCandidate(raw: string): string | null {
  let candidate = raw.trim();
  if (!candidate || /\s/.test(candidate)) return null;

  candidate = candidate.replace(/^[<'"`]+/, '').replace(/[>'"`]+$/, '');
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(candidate)) return null;

  // 한국어 문장 끝 마침표·괄호·백틱 등 후행 구두점 제거
  candidate = candidate.replace(/[)\]}>"'`.,;:!?。、，．）】」』]+$/u, '');
  if (!candidate) return null;

  const hashIndex = candidate.indexOf('#');
  if (hashIndex > 0) candidate = candidate.slice(0, hashIndex);

  candidate = candidate.replace(LINE_SUFFIX_RE, '$1');
  candidate = candidate.replace(/[)\]}>"'`.,;:!?。、，．）】」』]+$/u, '');
  if (!candidate || /\s/.test(candidate)) return null;
  if (!HAS_DOCUMENT_EXTENSION_RE.test(candidate)) return null;
  return candidate;
}

/**
 * 댓글 본문에서 로컬 문서 경로 후보를 등장 순서대로 추출한다.
 * 백틱 인라인 코드, 마크다운 링크, 일반 텍스트 경로 토큰을 모두 인식하며 중복은 제거한다.
 */
export function extractDocumentPaths(text: string): string[] {
  if (!text) return [];
  const hits: Array<{ path: string; index: number }> = [];

  for (const match of text.matchAll(INLINE_CODE_RE)) {
    const cleaned = cleanCandidate(match[1] ?? '');
    if (cleaned) hits.push({ path: cleaned, index: match.index ?? 0 });
  }

  for (const match of text.matchAll(MARKDOWN_LINK_RE)) {
    const target = match[2] ?? '';
    const cleaned = cleanCandidate(target);
    if (cleaned) {
      const offset = match[0].indexOf(target);
      hits.push({
        path: cleaned,
        index: (match.index ?? 0) + (offset > 0 ? offset : 0),
      });
    }
  }

  for (const match of text.matchAll(PATH_TOKEN_RE)) {
    const cleaned = cleanCandidate(match[0]);
    if (cleaned) hits.push({ path: cleaned, index: match.index ?? 0 });
  }

  hits.sort((a, b) => a.index - b.index);
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const hit of hits) {
    if (seen.has(hit.path)) continue;
    seen.add(hit.path);
    paths.push(hit.path);
  }
  return paths;
}

function toPosixPath(value: string): string {
  return value.split('\\').join('/');
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  if (!rel) return true;
  if (isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`);
}

function hasParentTraversal(rawPath: string): boolean {
  return rawPath
    .replace(/\\/g, '/')
    .split('/')
    .some((segment) => segment === '..');
}

function hasExcludedSegment(relPath: string): boolean {
  return relPath
    .split(/[\\/]+/)
    .filter(Boolean)
    .some((segment) => EXCLUDED_SEGMENTS.has(segment.toLowerCase()));
}

function documentExtension(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (lower === '.env' || (lower.startsWith('.env.') && lower !== '.env.example')) {
    return null;
  }
  if (lower.endsWith('.env.example')) return 'env.example';
  const dotIndex = lower.lastIndexOf('.');
  if (dotIndex <= 0) return null;
  const ext = lower.slice(dotIndex + 1);
  return ALLOWED_EXTENSIONS.has(ext) ? ext : null;
}

interface RootEntry {
  realPath: string;
  isAgentBoard: boolean;
}

function safeRealpath(target: string): string | null {
  try {
    return realpathSync(target);
  } catch {
    return null;
  }
}

/**
 * 허용 루트 목록을 우선순위(extraRoots → workspaceRoot → agentBoardRoot)대로 구성한다.
 * 중복 루트는 제거하고, 실제 경로 기준으로 정규화한다.
 */
function buildRootEntries(
  extraRoots: string[],
  workspaceRoot: string,
  agentBoardRoot: string
): RootEntry[] {
  const boardReal = safeRealpath(resolve(agentBoardRoot));
  const rawRoots = [...extraRoots, workspaceRoot, agentBoardRoot];
  const entries: RootEntry[] = [];
  const seen = new Set<string>();
  for (const raw of rawRoots) {
    if (!raw) continue;
    const real = safeRealpath(resolve(raw));
    if (!real || seen.has(real)) continue;
    seen.add(real);
    entries.push({ realPath: real, isAgentBoard: boardReal !== null && real === boardReal });
  }
  return entries;
}

function toStoredPath(entry: RootEntry, realRel: string): string {
  const posix = toPosixPath(realRel);
  if (entry.isAgentBoard) return posix ? `agent-board/${posix}` : 'agent-board';
  return posix;
}

interface ResolvedDocumentCandidate {
  realAbsPath: string;
  storedPath: string;
  fileName: string;
  extension: string;
}

function resolveDocumentCandidate(
  candidate: string,
  roots: RootEntry[]
): ResolvedDocumentCandidate | null {
  if (hasParentTraversal(candidate)) return null;
  if (roots.length === 0) return null;

  const tryPaths: string[] = [];
  if (isAbsolute(candidate)) {
    tryPaths.push(resolve(candidate));
  } else {
    for (const root of roots) {
      const abs = resolve(root.realPath, candidate);
      if (!tryPaths.includes(abs)) tryPaths.push(abs);
    }
  }

  for (const absPath of tryPaths) {
    // 심볼릭 링크 우회 방지: 후보의 실제 경로를 확인한다.
    const realAbs = safeRealpath(absPath);
    if (!realAbs) continue;
    // 실제 파일이 실제 허용 루트 내부일 때만 허용한다(우선순위 순).
    const entry = roots.find((root) => isInside(root.realPath, realAbs));
    if (!entry) continue;

    const realRel = relative(entry.realPath, realAbs);
    if (hasExcludedSegment(realRel)) continue;

    const fileName = basename(absPath);
    const extension = documentExtension(fileName);
    if (!extension) continue;

    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(realAbs);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;

    return {
      realAbsPath: realAbs,
      storedPath: toStoredPath(entry, realRel),
      fileName,
      extension,
    };
  }
  return null;
}

/**
 * 파일 전체를 읽지 않고 최대 maxBytes + 여분 바이트만 읽어 미리보기를 만든다.
 * NUL 바이트가 포함된 바이너리성 파일은 null을 반환해 건너뛴다.
 */
function readPreviewFile(
  absPath: string,
  maxBytes: number
): { raw: string; truncated: boolean } | null {
  let fd: number | null = null;
  try {
    fd = openSync(absPath, 'r');
    const buffer = Buffer.alloc(maxBytes + READ_MARGIN_BYTES);
    let total = 0;
    while (total < buffer.length) {
      const bytesRead = readSync(fd, buffer, total, buffer.length - total, null);
      if (bytesRead <= 0) break;
      total += bytesRead;
    }
    const slice = buffer.subarray(0, total);
    if (slice.includes(0)) return null;
    return {
      raw: slice.toString('utf8'),
      truncated: total > maxBytes,
    };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

function truncateToBytes(
  content: string,
  maxBytes: number
): { content: string; truncated: boolean } {
  const buffer = Buffer.from(content, 'utf8');
  if (buffer.length <= maxBytes) return { content, truncated: false };
  const sliced = buffer.subarray(0, Math.max(0, maxBytes));
  const decoded = new TextDecoder('utf-8', { fatal: false }).decode(sliced, { stream: true });
  return { content: decoded, truncated: true };
}

export interface CollectDocumentSnapshotsOptions {
  body_md: string;
  post_id: string;
  comment_id?: string | null;
  workspaceRoot: string;
  agentBoardRoot: string;
  extraRoots?: string[];
  extraSecrets?: string[];
  maxDocs?: number;
  maxBytes?: number;
}

/**
 * 댓글 본문의 로컬 문서 경로를 워크스페이스/에이전트보드 루트 기준으로 안전하게 해석해
 * 저장용 문서 스냅샷 입력을 만든다. 읽기 실패·위험 경로는 조용히 건너뛴다.
 */
export function collectDocumentSnapshots(
  options: CollectDocumentSnapshotsOptions
): CreateDocumentInput[] {
  const { body_md, post_id, workspaceRoot, agentBoardRoot } = options;
  const commentId = options.comment_id ?? null;
  const maxDocs = Math.max(0, options.maxDocs ?? MAX_DOCUMENT_SNAPSHOTS);
  const maxBytes = Math.max(1, options.maxBytes ?? MAX_DOCUMENT_BYTES);
  const extraSecrets = options.extraSecrets ?? [];
  const roots = buildRootEntries(options.extraRoots ?? [], workspaceRoot, agentBoardRoot);

  const snapshots: CreateDocumentInput[] = [];
  const seenPaths = new Set<string>();

  for (const candidate of extractDocumentPaths(body_md)) {
    if (snapshots.length >= maxDocs) break;
    const resolved = resolveDocumentCandidate(candidate, roots);
    if (!resolved) continue;
    if (seenPaths.has(resolved.storedPath)) continue;

    const preview = readPreviewFile(resolved.realAbsPath, maxBytes);
    if (!preview) continue;

    const masked = maskSecrets(preview.raw, extraSecrets);
    const truncatedResult = truncateToBytes(masked, maxBytes);
    seenPaths.add(resolved.storedPath);
    snapshots.push({
      post_id,
      comment_id: commentId,
      file_path: resolved.storedPath,
      file_name: resolved.fileName,
      language: LANGUAGE_BY_EXT[resolved.extension] ?? 'text',
      mime_type: 'text/plain',
      size_bytes: Buffer.byteLength(truncatedResult.content, 'utf8'),
      content: truncatedResult.content,
      truncated: preview.truncated || truncatedResult.truncated,
    });
  }

  return snapshots;
}
