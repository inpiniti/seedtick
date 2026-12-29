// DocumentLinks.tsx - 본문 속 문서 경로를 클릭 가능한 문서 링크로 바꾸는 유틸리티와 인라인 링크 컴포넌트

import { FileText } from 'lucide-react';
import type { ReactNode } from 'react';
import type { BoardDocument } from '../types';

export interface DocumentCandidate {
  needle: string;
  document: BoardDocument;
}

export function escapeDocumentRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 본문에서 찾을 문서 경로 후보(전체 경로·agent-board/ 접두 제거 경로·파일명)를 긴 것부터 만든다. */
export function buildDocumentCandidates(documents: BoardDocument[]): DocumentCandidate[] {
  interface DocumentNeedles {
    document: BoardDocument;
    fullPaths: string[];
    shortPaths: string[];
    baseName: string;
  }

  // Windows 백슬래시 경로(`agent-board\supabase\schema.sql`)도 본문에서 찾을 수 있게 두 구분자를 모두 후보로 만든다.
  const pathVariants = (value: string): string[] => {
    const trimmed = value.trim();
    if (!trimmed) return [];
    const variants = new Set<string>([trimmed]);
    if (trimmed.includes('/')) variants.add(trimmed.replace(/\//g, '\\'));
    if (trimmed.includes('\\')) variants.add(trimmed.replace(/\\/g, '/'));
    return [...variants];
  };

  const needlesByDocument: DocumentNeedles[] = documents.map((document) => {
    const filePath = (document.file_path ?? '').trim();
    const strippedPath = filePath.replace(/^agent-board[\\/]/i, '');
    return {
      document,
      fullPaths: pathVariants(filePath),
      shortPaths: strippedPath !== filePath ? pathVariants(strippedPath) : [],
      baseName: (document.file_name ?? '').trim(),
    };
  });

  // 같은 needle이 서로 다른 문서 2개 이상에서 나오면 오링크 위험이 있으므로 basename·짧은 경로는 등록하지 않는다.
  const ownersByNeedle = new Map<string, Set<BoardDocument>>();
  const recordOwner = (needle: string, document: BoardDocument) => {
    if (!needle) return;
    const owners = ownersByNeedle.get(needle) ?? new Set<BoardDocument>();
    owners.add(document);
    ownersByNeedle.set(needle, owners);
  };
  for (const entry of needlesByDocument) {
    for (const needle of [...entry.fullPaths, ...entry.shortPaths, entry.baseName]) {
      recordOwner(needle, entry.document);
    }
  }
  const isUniqueNeedle = (needle: string): boolean =>
    Boolean(needle) && (ownersByNeedle.get(needle)?.size ?? 0) === 1;

  const byNeedle = new Map<string, BoardDocument>();
  // 전체 file_path는 항상 등록한다.
  for (const entry of needlesByDocument) {
    for (const needle of entry.fullPaths) {
      if (!byNeedle.has(needle)) byNeedle.set(needle, entry.document);
    }
  }
  for (const entry of needlesByDocument) {
    for (const needle of entry.shortPaths) {
      if (isUniqueNeedle(needle) && !byNeedle.has(needle)) {
        byNeedle.set(needle, entry.document);
      }
    }
    if (entry.baseName && isUniqueNeedle(entry.baseName) && !byNeedle.has(entry.baseName)) {
      byNeedle.set(entry.baseName, entry.document);
    }
  }
  return [...byNeedle.entries()]
    .sort((a, b) => b[0].length - a[0].length)
    .map(([needle, document]) => ({ needle, document }));
}

export type DocumentTextPart =
  | { type: 'text'; text: string }
  | { type: 'document'; text: string; document: BoardDocument };

const DOCUMENT_BOUNDARY_BEFORE = String.raw`(?<![A-Za-z0-9_./\\-])`;
const DOCUMENT_BOUNDARY_AFTER = String.raw`(?![A-Za-z0-9_/\\-])`;

function buildDocumentPattern(candidates: DocumentCandidate[]): RegExp {
  const pattern = candidates.map((candidate) => escapeDocumentRegExp(candidate.needle)).join('|');
  return new RegExp(`${DOCUMENT_BOUNDARY_BEFORE}(?:${pattern})${DOCUMENT_BOUNDARY_AFTER}`, 'g');
}

/** 일반 텍스트 구간을 문서 경로 등장 지점 기준으로 쪼갠다. 경로 일부만 겹치는 오탐을 줄이기 위해 경계를 확인한다. */
export function splitTextByDocuments(
  text: string,
  candidates: DocumentCandidate[]
): DocumentTextPart[] {
  if (!text || candidates.length === 0) return [{ type: 'text', text }];
  const regex = buildDocumentPattern(candidates);
  const documentByNeedle = new Map(candidates.map((c) => [c.needle, c.document]));
  const parts: DocumentTextPart[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) parts.push({ type: 'text', text: text.slice(lastIndex, index) });
    const matched = match[0];
    const document = documentByNeedle.get(matched);
    if (document) {
      parts.push({ type: 'document', text: matched, document });
    } else {
      parts.push({ type: 'text', text: matched });
    }
    lastIndex = index + matched.length;
  }
  if (lastIndex < text.length) parts.push({ type: 'text', text: text.slice(lastIndex) });
  return parts;
}

const FENCE_LINE_RE = /^\s{0,3}(```|~~~)/;
const EXISTING_MARKDOWN_LINK_RE = /!?\[[^\]\n]*\]\([^)\n]*\)/g;
const PROTECTED_TOKEN_PATTERN = /@@ABDOC(\d+)@@/g;
export const DOCUMENT_LINK_HREF_PREFIX = '#board-doc:';

/** 마크다운 링크 라벨 안에서 의미가 바뀌는 문자를 이스케이프한다. */
function escapeMarkdownLabel(value: string): string {
  return value.replace(/[\\`*_{}[\]()#+\-.!|<>]/g, '\\$1');
}

/** 한 줄(펜스 코드 블록 밖)의 문서 경로를 내부 문서 링크 마크다운으로 바꾼다. */
function linkifyMarkdownLine(line: string, candidates: DocumentCandidate[]): string {
  if (!line || !line.includes('/') && !line.includes('.')) return line;
  // 기존 마크다운 링크(`[라벨](대상)`)는 건드리지 않도록 임시 토큰으로 가린다.
  const protectedParts: string[] = [];
  const masked = line.replace(EXISTING_MARKDOWN_LINK_RE, (match) => {
    const token = `@@ABDOC${protectedParts.length}@@`;
    protectedParts.push(match);
    return token;
  });

  const regex = buildDocumentPattern(candidates);
  const documentByNeedle = new Map(candidates.map((c) => [c.needle, c.document]));
  let result = '';
  let lastIndex = 0;
  for (const match of masked.matchAll(regex)) {
    const index = match.index ?? 0;
    const matched = match[0];
    const document = documentByNeedle.get(matched);
    if (!document) continue;
    let start = index;
    let end = index + matched.length;
    const label = matched;
    // 인라인 코드(`...`)로 감싼 경로는 백틱을 링크 라벨에서 떼고 링크로 대체한다.
    if (
      masked[start - 1] === '`' &&
      masked[end] === '`' &&
      masked[start - 2] !== '`' &&
      masked[end + 1] !== '`'
    ) {
      start -= 1;
      end += 1;
    }
    if (start < lastIndex) continue;
    result += masked.slice(lastIndex, start);
    result += `[${escapeMarkdownLabel(label)}](${DOCUMENT_LINK_HREF_PREFIX}${document.id})`;
    lastIndex = end;
  }
  result += masked.slice(lastIndex);
  return result.replace(PROTECTED_TOKEN_PATTERN, (_m, index: string) => protectedParts[Number(index)] ?? '');
}

/** 마크다운 원문에서 문서 경로를 내부 문서 링크로 바꾼다. 펜스 코드 블록 안은 건드리지 않는다. */
export function linkifyMarkdownDocuments(
  text: string,
  candidates: DocumentCandidate[]
): string {
  if (!text || candidates.length === 0) return text;
  let inFence = false;
  return text
    .split('\n')
    .map((line) => {
      if (FENCE_LINE_RE.test(line)) {
        inFence = !inFence;
        return line;
      }
      if (inFence) return line;
      return linkifyMarkdownLine(line, candidates);
    })
    .join('\n');
}

/** 내부 문서 링크 href에서 문서 id를 꺼낸다. */
export function documentIdFromHref(href: string | undefined): string | null {
  if (!href || !href.startsWith(DOCUMENT_LINK_HREF_PREFIX)) return null;
  return href.slice(DOCUMENT_LINK_HREF_PREFIX.length) || null;
}

export function InlineDocumentLink({
  document,
  onOpen,
  children,
}: {
  document: BoardDocument;
  onOpen: (doc: BoardDocument) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(document)}
      title={`${document.file_path} 문서 열기`}
      className="mx-0.5 inline-flex max-w-full items-center gap-1 rounded-md border border-[#26262b] bg-[#151518] px-1.5 py-0.5 align-middle font-mono text-[0.92em] text-[#6ea8ff] underline decoration-[#6ea8ff]/40 underline-offset-2 transition hover:border-[#32323a] hover:decoration-[#6ea8ff] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
    >
      <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="break-all">{children}</span>
    </button>
  );
}
