// drafts.ts - 브라우저 저장소(localStorage) 기반으로 작성 중인 글·댓글 초안을 보존한다.

import { replaceInlineAttachmentIds } from './attachmentEditor';
import type { PostType, Priority } from './types';

export interface DraftStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const STORAGE_PREFIX = 'agent-board:draft:v1:';

export const DRAFT_KEYS = {
  newPost: `${STORAGE_PREFIX}new-post`,
  comment: (postId: string) => `${STORAGE_PREFIX}comment:${postId}`,
  selectedPost: `${STORAGE_PREFIX}ui:selected-post`,
} as const;

export interface NewPostDraft {
  title: string;
  body: string;
  type: PostType;
  priority: Priority;
  tags: string;
  autoDispatch: boolean;
  composerOpen: boolean;
}

const POST_TYPES: PostType[] = ['request', 'discussion', 'incident', 'upgrade_report', 'report'];
const PRIORITIES: Priority[] = ['low', 'normal', 'high', 'urgent'];

/** 저장소를 쓸 수 있는 환경이면 localStorage를, 아니면 null을 돌려준다. */
export function resolveDraftStorage(): DraftStorage | null {
  try {
    const storage = (globalThis as { localStorage?: DraftStorage }).localStorage;
    if (!storage) return null;
    const probeKey = `${STORAGE_PREFIX}__probe__`;
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return storage;
  } catch {
    // 시크릿 모드·저장소 차단 환경에서는 초안 보존 없이 기존처럼 동작한다.
    return null;
  }
}

function readJson(storage: DraftStorage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJson(storage: DraftStorage | null, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // 용량 초과·저장 불가 환경에서는 조용히 무시한다.
  }
}

function removeKey(storage: DraftStorage | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // 삭제 실패는 치명적이지 않으므로 무시한다.
  }
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/** 새 요청 작성 중인 초안을 읽는다. 내용이 없으면 null을 돌려준다. */
export function readNewPostDraft(storage: DraftStorage | null): NewPostDraft | null {
  const raw = readJson(storage, DRAFT_KEYS.newPost);
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  const title = asString(record.title);
  const body = replaceInlineAttachmentIds(asString(record.body), {});
  const tags = asString(record.tags);
  const typeRaw = asString(record.type, 'request');
  const priorityRaw = asString(record.priority, 'normal');
  const composerOpen = record.composerOpen === true;
  if (!composerOpen && !title && !body && !tags) return null;
  return {
    title,
    body,
    type: POST_TYPES.includes(typeRaw as PostType) ? (typeRaw as PostType) : 'request',
    priority: PRIORITIES.includes(priorityRaw as Priority)
      ? (priorityRaw as Priority)
      : 'normal',
    tags,
    autoDispatch: record.autoDispatch !== false,
    composerOpen,
  };
}

/** 새 요청 작성 초안을 저장한다. 비어 있고 모달도 닫혀 있으면 저장본을 지운다. */
export function writeNewPostDraft(storage: DraftStorage | null, draft: NewPostDraft): void {
  if (!draft.composerOpen && !draft.title && !draft.body && !draft.tags) {
    removeKey(storage, DRAFT_KEYS.newPost);
    return;
  }
  writeJson(storage, DRAFT_KEYS.newPost, {
    title: draft.title,
    // 새로고침하면 첨부 파일(File)은 복원할 수 없으므로 인라인 첨부 토큰은 빼고 저장한다.
    body: replaceInlineAttachmentIds(draft.body, {}),
    type: draft.type,
    priority: draft.priority,
    tags: draft.tags,
    autoDispatch: draft.autoDispatch,
    composerOpen: draft.composerOpen,
  });
}

export function clearNewPostDraft(storage: DraftStorage | null): void {
  removeKey(storage, DRAFT_KEYS.newPost);
}

/** 특정 게시글에 작성 중인 댓글 초안을 읽는다. */
export function readCommentDraft(storage: DraftStorage | null, postId: string): string {
  if (!postId) return '';
  const raw = readJson(storage, DRAFT_KEYS.comment(postId));
  if (!raw || typeof raw !== 'object') return '';
  const record = raw as Record<string, unknown>;
  return replaceInlineAttachmentIds(asString(record.body), {});
}

/** 댓글 초안을 저장한다. 내용이 비어 있으면 저장본을 지운다. */
export function writeCommentDraft(
  storage: DraftStorage | null,
  postId: string,
  body: string
): void {
  if (!postId) return;
  const clean = replaceInlineAttachmentIds(body, {});
  if (!clean.trim()) {
    removeKey(storage, DRAFT_KEYS.comment(postId));
    return;
  }
  writeJson(storage, DRAFT_KEYS.comment(postId), { body: clean });
}

export function clearCommentDraft(storage: DraftStorage | null, postId: string): void {
  if (!postId) return;
  removeKey(storage, DRAFT_KEYS.comment(postId));
}

/** 마지막으로 열어 두었던 게시글 ID를 읽는다. */
export function readSelectedPostId(storage: DraftStorage | null): string | null {
  const raw = readJson(storage, DRAFT_KEYS.selectedPost);
  if (!raw || typeof raw !== 'object') return null;
  const postId = asString((raw as Record<string, unknown>).postId);
  return postId || null;
}

export function writeSelectedPostId(storage: DraftStorage | null, postId: string | null): void {
  if (!postId) {
    removeKey(storage, DRAFT_KEYS.selectedPost);
    return;
  }
  writeJson(storage, DRAFT_KEYS.selectedPost, { postId });
}
