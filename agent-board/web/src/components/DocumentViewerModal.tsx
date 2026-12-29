// DocumentViewerModal.tsx - 게시글·댓글에 연결된 문서(파일 경로)를 모달에서 미리 보고 복사한다.

import { Check, Copy, FileText, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { formatAttachmentSize } from '../attachmentEditor';
import type { BoardDocument } from '../types';
import { Modal, ModalCloseButton } from './Modal';

/** 문서 언어 표기 (예: sql → SQL, 값이 없으면 TEXT) */
export function formatDocumentLanguage(language: string | null | undefined): string {
  const trimmed = (language ?? '').trim();
  return trimmed ? trimmed.toUpperCase() : 'TEXT';
}

interface DocumentViewerModalProps {
  document: BoardDocument;
  onClose: () => void;
}

export function DocumentViewerModal({ document, onClose }: DocumentViewerModalProps) {
  const titleId = useId();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const content = document.content ?? '';

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setCopyState('idle');
  }, [document.id]);

  const handleCopy = async () => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error('clipboard unavailable');
      }
      await navigator.clipboard.writeText(content);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
    resetTimerRef.current = setTimeout(() => setCopyState('idle'), 2200);
  };

  return (
    <Modal
      open
      onClose={onClose}
      labelledBy={titleId}
      className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#26262b] bg-[#0f0f11]"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#26262b] px-4 py-3.5 sm:px-5">
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            className="flex items-center gap-2 text-sm font-bold text-[#ececf1]"
            title={document.file_path}
          >
            <FileText className="h-4 w-4 shrink-0 text-[#6ea8ff]" aria-hidden="true" />
            <span className="truncate">{document.file_path}</span>
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
            <span className="rounded-md border border-[#26262b] bg-[#1c1c20] px-1.5 py-0.5 text-[#9a9aa3]">
              {formatDocumentLanguage(document.language)}
            </span>
            <span className="rounded-md border border-[#26262b] bg-[#1c1c20] px-1.5 py-0.5 text-[#9a9aa3]">
              {formatAttachmentSize(document.size_bytes)}
            </span>
            {document.truncated ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-[rgba(245,196,81,0.45)] bg-[rgba(245,196,81,0.1)] px-1.5 py-0.5 text-[#f5c451]">
                <TriangleAlert className="h-3 w-3" aria-hidden="true" />
                일부만 표시돼요
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#32323a] bg-[#26262c] px-2.5 text-xs font-semibold text-[#ececf1] transition hover:bg-[#303038] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
          >
            {copyState === 'copied' ? (
              <Check className="h-3.5 w-3.5 text-[#3ecf8e]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copyState === 'copied' ? '복사했어요' : '복사'}
          </button>
          <ModalCloseButton onClick={onClose} />
        </div>
      </div>

      <span role="status" aria-live="polite" className="sr-only">
        {copyState === 'copied'
          ? '문서 내용을 클립보드에 복사했어요.'
          : copyState === 'error'
            ? '복사하지 못했어요. 내용을 직접 선택해서 복사해 주세요.'
            : ''}
      </span>

      {copyState === 'error' ? (
        <p
          role="alert"
          className="shrink-0 border-b border-[rgba(242,85,90,0.45)] bg-[rgba(242,85,90,0.1)] px-4 py-2 text-xs font-medium text-[#ff8f94] sm:px-5"
        >
          복사하지 못했어요. 내용을 직접 선택해서 복사해 주세요.
        </p>
      ) : null}

      {content ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <pre
            className="m-0 max-h-[70vh] overflow-x-auto whitespace-pre px-4 py-4 font-mono text-xs leading-relaxed text-[#c9c9d1] sm:px-5"
            style={{ fontFamily: 'var(--code-font)' }}
            tabIndex={0}
          >
            <code>{content}</code>
          </pre>
        </div>
      ) : (
        <p className="px-4 py-10 text-center text-sm text-[#9a9aa3]">내용이 비어 있어요.</p>
      )}

      {document.truncated ? (
        <p className="shrink-0 border-t border-[#26262b] px-4 py-2 text-[11px] text-[#9a9aa3] sm:px-5">
          문서가 길어 앞부분만 표시돼요. 전체 내용은 저장된 파일에서 확인해 주세요.
        </p>
      ) : null}
    </Modal>
  );
}
