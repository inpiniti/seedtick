// Markdown.tsx - 게시글·댓글·서브태스크 본문용 다크 테마 마크다운 렌더러

import { type ReactNode, useMemo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { BoardDocument } from '../types';
import {
  InlineDocumentLink,
  buildDocumentCandidates,
  documentIdFromHref,
  linkifyMarkdownDocuments,
} from './DocumentLinks';

function MarkdownLink({ href, children }: { href?: string; children?: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="break-words text-[#6ea8ff] underline underline-offset-2 transition-colors hover:text-[#8ab8ff]"
    >
      {children}
    </a>
  );
}

// 원시 HTML(rehype-raw)은 쓰지 않는다. 링크는 새 탭에서 열고, 표·취소선은 GFM으로 처리한다.
// singleTilde:false → AI가 범위·근사 표기로 쓰는 단일 물결표(10~20개 등)가 취소선으로 오해석되지 않게 한다.
const REMARK_PLUGINS: Parameters<typeof ReactMarkdown>[0]['remarkPlugins'] = [
  [remarkGfm, { singleTilde: false }],
];

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mt-5 mb-2 text-[1.3em] leading-snug font-bold text-[#ececf1]">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-4 mb-2 text-[1.15em] leading-snug font-bold text-[#ececf1]">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-3.5 mb-1.5 text-[1.05em] leading-snug font-bold text-[#ececf1]">{children}</h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-3 mb-1.5 text-[1em] leading-snug font-semibold text-[#c9c9d1]">{children}</h4>
  ),
  p: ({ children }) => <p className="my-2 leading-relaxed">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-2 list-disc space-y-1 pl-5 marker:text-[#6d6d76]">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-2 list-decimal space-y-1 pl-5 marker:text-[#6d6d76]">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="leading-relaxed [&_ol]:my-1 [&_p]:my-1 [&_ul]:my-1">{children}</li>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-[#32323a] pl-3 text-[#9a9aa3] [&_p]:my-1">
      {children}
    </blockquote>
  ),
  a: ({ href, children }) => <MarkdownLink href={href}>{children}</MarkdownLink>,
  strong: ({ children }) => <strong className="font-semibold text-[#ececf1]">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="text-[#9a9aa3] line-through">{children}</del>,
  code: ({ children }) => (
    <code className="rounded border border-[#26262b] bg-[#1c1c20] px-1 py-0.5 font-mono text-[0.9em] text-[#c9c9d1]">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="my-3 max-w-full overflow-x-auto rounded-lg border border-[#26262b] bg-[#151518] p-3 font-mono text-[0.9em] leading-relaxed text-[#c9c9d1] [&_code]:border-0 [&_code]:bg-transparent [&_code]:p-0 [&_code]:text-[1em] [&_code]:text-inherit">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="my-3 max-w-full overflow-x-auto rounded-lg border border-[#26262b]">
      <table className="w-full border-collapse text-left text-[0.92em]">{children}</table>
    </div>
  ),
  thead: ({ children }) => (
    <thead className="border-b border-[#26262b] bg-[#151518] font-semibold text-[#ececf1]">
      {children}
    </thead>
  ),
  tbody: ({ children }) => <tbody className="divide-y divide-[#26262b]">{children}</tbody>,
  tr: ({ children }) => <tr>{children}</tr>,
  th: ({ children }) => (
    <th className="px-2.5 py-1.5 font-semibold whitespace-nowrap text-[#ececf1]">{children}</th>
  ),
  td: ({ children }) => <td className="px-2.5 py-1.5 align-top text-[#c9c9d1]">{children}</td>,
  hr: () => <hr className="my-4 border-[#26262b]" />,
  img: ({ src, alt }) =>
    src ? (
      <img
        src={src}
        alt={alt ?? ''}
        loading="lazy"
        className="my-2 max-w-full rounded-lg border border-[#26262b] bg-[#151518]"
      />
    ) : null,
  input: ({ checked }) => (
    <input
      type="checkbox"
      checked={checked}
      disabled
      readOnly
      className="mr-1.5 h-3.5 w-3.5 align-middle accent-[#2f6fed]"
    />
  ),
};

/** 마크다운 문자열을 다크 테마 토큰에 맞춰 렌더링한다. 문서가 주어지면 본문 속 문서 경로를 클릭 가능한 링크로 바꾼다. */
export function Markdown({
  content,
  className,
  documents,
  onOpenDocument,
}: {
  content: string;
  className?: string;
  documents?: BoardDocument[];
  onOpenDocument?: (doc: BoardDocument) => void;
}) {
  const candidates = useMemo(
    () =>
      documents && documents.length > 0 && onOpenDocument
        ? buildDocumentCandidates(documents)
        : [],
    [documents, onOpenDocument]
  );
  const documentsById = useMemo(
    () => new Map((documents ?? []).map((document) => [document.id, document])),
    [documents]
  );
  const source = useMemo(
    () => (candidates.length > 0 ? linkifyMarkdownDocuments(content, candidates) : content),
    [content, candidates]
  );
  const components = useMemo<Components>(() => {
    if (!onOpenDocument || documentsById.size === 0) return MARKDOWN_COMPONENTS;
    return {
      ...MARKDOWN_COMPONENTS,
      a: ({ href, children }) => {
        const documentId = documentIdFromHref(href);
        const document = documentId ? documentsById.get(documentId) : undefined;
        if (document && onOpenDocument) {
          return (
            <InlineDocumentLink document={document} onOpen={onOpenDocument}>
              {children}
            </InlineDocumentLink>
          );
        }
        return <MarkdownLink href={href}>{children}</MarkdownLink>;
      },
    };
  }, [documentsById, onOpenDocument]);

  return (
    <div
      className={`min-w-0 break-words [&>*:first-child]:mt-0 [&>*:last-child]:mb-0 ${className ?? ''}`}
    >
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={components}>
        {source}
      </ReactMarkdown>
    </div>
  );
}
