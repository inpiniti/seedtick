// AttachmentComposer.tsx - 인라인 미디어 입력창(썸네일 미리보기·본문 중간 삽입·붙여넣기/드롭)과 본문 인라인 렌더러

import { Film, Image as ImageIcon, Music, Paperclip, X } from 'lucide-react';
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  attachmentKindFromMime,
  collectInlineAttachmentIds,
  formatAttachmentSize,
  makeInlineAttachmentToken,
  normalizePastedFile,
  parseInlineBody,
  removeInlineAttachmentToken,
  replaceInlineAttachmentIds,
} from '../attachmentEditor';
import { validateAttachmentFiles } from '../boardClient';
import type { AttachmentKind, BoardAttachment, BoardDocument } from '../types';
import { Markdown } from './Markdown';

export interface PendingAttachment {
  id: string;
  file: File;
  name: string;
  size: number;
  kind: AttachmentKind;
  /** 이미지·영상 미리보기용 object URL */
  previewUrl: string | null;
}

export interface MediaComposerHandle {
  openFilePicker: () => void;
  focus: () => void;
  clearAttachments: () => void;
}

interface MediaComposerProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  attachments: PendingAttachment[];
  onAttachmentsChange: (next: PendingAttachment[]) => void;
  onError?: (message: string | null) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}

const KIND_ICON_SVG: Record<AttachmentKind, string> = {
  image:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>',
  video:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M7 3v18"/><path d="M3 7.5h4"/><path d="M3 12h18"/><path d="M3 16.5h4"/><path d="M17 3v18"/><path d="M17 7.5h4"/><path d="M17 16.5h4"/></svg>',
  audio:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
  file: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>',
};

function createTokenSpan(attachment: PendingAttachment): HTMLSpanElement {
  const span = document.createElement('span');
  span.setAttribute('contenteditable', 'false');
  span.dataset.attachId = attachment.id;
  span.setAttribute(
    'title',
    `${attachment.name} (${formatAttachmentSize(attachment.size)})`
  );
  span.className =
    'mx-0.5 inline-flex max-w-[220px] select-none items-center gap-1 rounded-md border border-[#26262b] bg-[#1c1c20] px-1.5 py-0.5 align-middle text-xs font-medium text-[#6ea8ff]';
  const icon = document.createElement('span');
  icon.className = 'inline-flex shrink-0 items-center';
  icon.innerHTML = KIND_ICON_SVG[attachment.kind] ?? KIND_ICON_SVG.file;
  const label = document.createElement('span');
  label.className = 'truncate';
  label.textContent = `${attachment.name} ${formatAttachmentSize(attachment.size)}`;
  span.append(icon, label);
  return span;
}

function serializeEditor(root: HTMLElement): string {
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += (node.textContent ?? '').replace(/\u00a0/g, ' ');
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const attachId = el.dataset.attachId;
    if (attachId) {
      out += makeInlineAttachmentToken(attachId);
      return;
    }
    if (el.tagName === 'BR') {
      out += '\n';
      return;
    }
    el.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  // 빈 입력창에 브라우저가 넣는 자리표시용 <br> 하나는 빈 문자열로 본다.
  if (out === '\n' && root.querySelector('[data-attach-id]') === null) return '';
  return out;
}

function createNodesFromText(text: string): Node[] {
  const nodes: Node[] = [];
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    if (line.length > 0) nodes.push(document.createTextNode(line));
    if (index < lines.length - 1) nodes.push(document.createElement('br'));
  });
  return nodes;
}

function rebuildEditorDom(
  root: HTMLElement,
  value: string,
  attachments: PendingAttachment[]
): void {
  root.replaceChildren();
  const byId = new Map(attachments.map((a) => [a.id, a]));
  for (const segment of parseInlineBody(value)) {
    if (segment.type === 'text') {
      for (const node of createNodesFromText(segment.text ?? '')) root.appendChild(node);
      continue;
    }
    const attachment = segment.attachmentId ? byId.get(segment.attachmentId) : undefined;
    if (attachment) {
      root.appendChild(createTokenSpan(attachment));
    } else {
      const fallback = document.createElement('span');
      fallback.setAttribute('contenteditable', 'false');
      fallback.dataset.attachId = segment.attachmentId ?? '';
      fallback.className =
        'mx-0.5 inline-flex items-center gap-1 rounded-md border border-[#26262b] bg-[#1c1c20] px-1.5 py-0.5 align-middle text-xs font-medium text-[#6ea8ff]';
      fallback.textContent = '첨부 파일';
      root.appendChild(fallback);
    }
  }
}

function releasePreview(attachment: PendingAttachment): void {
  if (attachment.previewUrl) {
    try {
      URL.revokeObjectURL(attachment.previewUrl);
    } catch {
      // 이미 해제된 URL은 무시한다.
    }
  }
}

function placeCaretAtEnd(root: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function extractClipboardFiles(event: React.ClipboardEvent<HTMLDivElement>): File[] {
  const data = event.clipboardData;
  if (!data) return [];
  const files: File[] = [];
  const items = Array.from(data.items ?? []);
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) files.push(normalizePastedFile(file, item.type));
  }
  if (files.length === 0 && data.files && data.files.length > 0) {
    for (const file of Array.from(data.files)) {
      files.push(normalizePastedFile(file));
    }
  }
  return files;
}

export const MediaComposer = forwardRef<MediaComposerHandle, MediaComposerProps>(
  function MediaComposer(
    {
      id,
      value,
      onChange,
      attachments,
      onAttachmentsChange,
      onError,
      placeholder,
      ariaLabel,
      className,
    },
    ref
  ) {
    const editorRef = useRef<HTMLDivElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const savedRangeRef = useRef<Range | null>(null);
    const composingRef = useRef(false);
    const [dragOver, setDragOver] = useState(false);

    const attachmentsRef = useRef(attachments);
    const valueRef = useRef(value);
    const onChangeRef = useRef(onChange);
    const onAttachmentsChangeRef = useRef(onAttachmentsChange);
    const onErrorRef = useRef(onError);
    valueRef.current = value;
    onChangeRef.current = onChange;
    onAttachmentsChangeRef.current = onAttachmentsChange;
    onErrorRef.current = onError;

    const updateAttachments = (next: PendingAttachment[]) => {
      attachmentsRef.current = next;
      onAttachmentsChangeRef.current(next);
    };

    useEffect(() => {
      // 부모에서 attachments를 바꾼 경우(제출 후 비우기 등)도 ref를 맞춰 둔다.
      attachmentsRef.current = attachments;
    }, [attachments]);

    const emitChange = () => {
      const root = editorRef.current;
      if (!root) return;
      const next = serializeEditor(root);
      onChangeRef.current(next);
      const ids = new Set(collectInlineAttachmentIds(next));
      const current = attachmentsRef.current;
      const kept = current.filter((a) => ids.has(a.id));
      if (kept.length !== current.length) {
        for (const removed of current) {
          if (!ids.has(removed.id)) releasePreview(removed);
        }
        updateAttachments(kept);
      }
    };

    const saveSelection = () => {
      const root = editorRef.current;
      const selection = window.getSelection();
      if (!root || !selection || selection.rangeCount === 0) return;
      const range = selection.getRangeAt(0);
      if (root.contains(range.startContainer) && root.contains(range.endContainer)) {
        savedRangeRef.current = range.cloneRange();
      }
    };

    useEffect(() => {
      const onSelectionChange = () => saveSelection();
      document.addEventListener('selectionchange', onSelectionChange);
      return () => document.removeEventListener('selectionchange', onSelectionChange);
    }, []);

    // 외부 value 변경(초기화·토큰 제거 등)을 편집 영역 DOM에 반영한다.
    useEffect(() => {
      const root = editorRef.current;
      if (!root) return;
      if (serializeEditor(root) === value) return;
      const focused = document.activeElement === root;
      rebuildEditorDom(root, value, attachmentsRef.current);
      if (focused) placeCaretAtEnd(root);
    }, [value]);

    const insertNodesAtCursor = (nodes: Node[]) => {
      const root = editorRef.current;
      if (!root) return;
      root.focus();
      let range = savedRangeRef.current;
      if (!range || !root.contains(range.startContainer) || !root.contains(range.endContainer)) {
        range = document.createRange();
        range.selectNodeContents(root);
        range.collapse(false);
      }
      range.deleteContents();
      const fragment = document.createDocumentFragment();
      for (const node of nodes) fragment.appendChild(node);
      const tail = document.createTextNode('');
      fragment.appendChild(tail);
      range.insertNode(fragment);
      const nextRange = document.createRange();
      nextRange.setStart(tail, 0);
      nextRange.collapse(true);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(nextRange);
      savedRangeRef.current = nextRange;
      emitChange();
    };

    const addFiles = (incoming: File[]) => {
      if (incoming.length === 0) return;
      const normalized = incoming.map((file) => normalizePastedFile(file));
      const current = attachmentsRef.current;
      const problem = validateAttachmentFiles([
        ...current.map((a) => a.file),
        ...normalized,
      ]);
      if (problem) {
        onErrorRef.current?.(problem);
        return;
      }
      onErrorRef.current?.(null);
      const created: PendingAttachment[] = normalized.map((file) => {
        const kind = attachmentKindFromMime(file.type);
        return {
          id: `local-${crypto.randomUUID().slice(0, 8)}`,
          file,
          name: file.name,
          size: file.size,
          kind,
          previewUrl:
            kind === 'image' || kind === 'video' ? URL.createObjectURL(file) : null,
        };
      });
      updateAttachments([...current, ...created]);
      const nodes: Node[] = created.map((a) => createTokenSpan(a));
      insertNodesAtCursor(nodes);
    };

    const removeAttachment = (attachmentId: string) => {
      const target = attachmentsRef.current.find((a) => a.id === attachmentId);
      if (target) releasePreview(target);
      updateAttachments(attachmentsRef.current.filter((a) => a.id !== attachmentId));
      const nextValue = removeInlineAttachmentToken(valueRef.current, attachmentId);
      onChangeRef.current(nextValue);
    };

    useImperativeHandle(ref, () => ({
      openFilePicker: () => fileInputRef.current?.click(),
      focus: () => editorRef.current?.focus(),
      clearAttachments: () => {
        for (const attachment of attachmentsRef.current) releasePreview(attachment);
        updateAttachments([]);
        onChangeRef.current(replaceInlineAttachmentIds(valueRef.current, {}));
      },
    }));

    const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
      event.preventDefault();
      saveSelection();
      const files = extractClipboardFiles(event);
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (text) {
        const nodes = createNodesFromText(text);
        insertNodesAtCursor(nodes);
      }
      if (files.length > 0) addFiles(files);
    };

    const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragOver(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length > 0) addFiles(files);
    };

    return (
      <div className={className}>
        {attachments.length > 0 ? (
          <div className="mb-2 flex flex-wrap gap-2.5" aria-label="첨부한 미디어 미리보기">
            {attachments.map((attachment) => (
              <div key={attachment.id} className="w-20">
                <div className="relative flex h-20 w-20 items-center justify-center overflow-hidden rounded-lg border border-[#26262b] bg-[#151518]">
                  {attachment.kind === 'image' && attachment.previewUrl ? (
                    <img
                      src={attachment.previewUrl}
                      alt={attachment.name}
                      className="h-full w-full object-cover"
                    />
                  ) : attachment.kind === 'video' && attachment.previewUrl ? (
                    <video
                      src={attachment.previewUrl}
                      muted
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  ) : attachment.kind === 'video' ? (
                    <Film className="h-6 w-6 text-[#6ea8ff]" aria-hidden="true" />
                  ) : attachment.kind === 'audio' ? (
                    <Music className="h-6 w-6 text-[#6ea8ff]" aria-hidden="true" />
                  ) : (
                    <Paperclip className="h-6 w-6 text-[#6ea8ff]" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    aria-label={`${attachment.name} 첨부 삭제`}
                    onClick={() => removeAttachment(attachment.id)}
                    className="absolute right-1 top-1 inline-flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-[#ececf1] transition hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#2f6fed]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
                <p
                  className="mt-1 truncate text-[10px] text-[#9a9aa3]"
                  title={`${attachment.name} ${formatAttachmentSize(attachment.size)}`}
                >
                  {attachment.name} {formatAttachmentSize(attachment.size)}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        <div className="relative">
          {!value ? (
            <span className="pointer-events-none absolute left-3 top-2.5 text-sm text-[#6d6d76]">
              {placeholder}
            </span>
          ) : null}
          <div
            id={id}
            ref={editorRef}
            role="textbox"
            aria-multiline="true"
            aria-label={ariaLabel ?? placeholder ?? '내용 입력'}
            contentEditable
            suppressContentEditableWarning
            onInput={() => {
              if (composingRef.current) return;
              emitChange();
            }}
            onCompositionStart={() => {
              composingRef.current = true;
            }}
            onCompositionEnd={() => {
              composingRef.current = false;
              emitChange();
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                insertNodesAtCursor([document.createElement('br')]);
              }
            }}
            onPaste={handlePaste}
            onDrop={handleDrop}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onBlur={() => {
              saveSelection();
              if (composingRef.current) return;
              emitChange();
            }}
            className={`ab-input min-h-[64px] w-full cursor-text overflow-y-auto whitespace-pre-wrap break-words leading-relaxed outline-none ${dragOver ? '!border-[#2f6fed]' : ''}`}
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/*,audio/*"
          className="hidden"
          onChange={(event) => {
            const input = event.currentTarget;
            addFiles(Array.from(input.files ?? []));
            input.value = '';
          }}
        />
      </div>
    );
  }
);

function InlineAttachment({ attachment }: { attachment?: BoardAttachment }) {
  if (!attachment) {
    return (
      <span className="mx-0.5 inline-flex items-center gap-1 rounded-lg border border-[#26262b] bg-[#151518] px-2 py-1 align-middle text-xs text-[#9a9aa3]">
        <Paperclip className="h-3 w-3" aria-hidden="true" />
        첨부 파일
      </span>
    );
  }
  const url = attachment.signed_url ?? undefined;
  if (attachment.kind === 'image' && url) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="my-2 block w-fit max-w-full overflow-hidden rounded-xl border border-[#26262b] bg-[#151518]"
        title={`${attachment.file_name} 크게 보기`}
      >
        <img
          src={url}
          alt={attachment.file_name}
          loading="lazy"
          className="max-h-72 max-w-full object-contain"
        />
      </a>
    );
  }
  if (attachment.kind === 'video' && url) {
    return (
      <span className="my-2 block w-full max-w-md overflow-hidden rounded-xl border border-[#26262b] bg-[#151518]">
        <video src={url} controls playsInline className="max-h-72 w-full" />
      </span>
    );
  }
  if (attachment.kind === 'audio' && url) {
    return (
      <span className="my-2 block w-full max-w-md">
        <audio src={url} controls className="w-full" />
      </span>
    );
  }
  const KindIcon =
    attachment.kind === 'image'
      ? ImageIcon
      : attachment.kind === 'video'
        ? Film
        : attachment.kind === 'audio'
          ? Music
          : Paperclip;
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      className="mx-0.5 inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#26262b] bg-[#151518] px-2.5 py-1 align-middle text-xs text-[#6ea8ff] transition hover:border-[#32323a]"
      title={`${attachment.file_name} (${attachment.mime_type})`}
    >
      <KindIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="truncate">{attachment.file_name}</span>
      <span className="shrink-0 text-[10px] text-[#6d6d76]">
        {formatAttachmentSize(attachment.size_bytes)}
      </span>
    </a>
  );
}

/** 본문 문자열을 마크다운으로 렌더링한다. `[[attach:<id>]]` 토큰은 해당 첨부의 인라인 미디어로, 문서 경로는 클릭 가능한 링크로 표시한다. */
export function InlineBody({
  body,
  attachments,
  documents,
  onOpenDocument,
  className,
}: {
  body: string;
  attachments: BoardAttachment[];
  documents?: BoardDocument[];
  onOpenDocument?: (doc: BoardDocument) => void;
  className?: string;
}) {
  const segments = useMemo(() => parseInlineBody(body), [body]);
  const byId = useMemo(
    () => new Map(attachments.map((attachment) => [attachment.id, attachment])),
    [attachments]
  );
  const hasInlineAttachment = segments.some((segment) => segment.type === 'attachment');
  if (!hasInlineAttachment) {
    return (
      <Markdown
        content={body}
        documents={documents}
        onOpenDocument={onOpenDocument}
        className={className}
      />
    );
  }
  return (
    <div className={`min-w-0 break-words ${className ?? ''}`}>
      {segments.map((segment, index) =>
        segment.type === 'text' ? (
          <Markdown
            key={`text-${index}`}
            content={segment.text ?? ''}
            documents={documents}
            onOpenDocument={onOpenDocument}
          />
        ) : (
          <InlineAttachment
            key={`att-${segment.attachmentId ?? index}-${index}`}
            attachment={segment.attachmentId ? byId.get(segment.attachmentId) : undefined}
          />
        )
      )}
    </div>
  );
}
