// BoardView.tsx - 협업 게시판 (리스트/칸반 전환, 새 요청 작성, 상세 스레드·서브태스크·실시간 로그)

import {
  ArrowLeft,
  Bot,
  CheckCircle2,
  Circle,
  Columns3,
  FileText,
  Film,
  GitBranch,
  Image as ImageIcon,
  List,
  Loader2,
  MessageSquareText,
  Music,
  Paperclip,
  Play,
  Plus,
  Send,
  Square,
  Terminal,
  User,
  UserRound,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { collectInlineAttachmentIds, formatAttachmentSize } from '../attachmentEditor';
import { MAX_ATTACHMENTS_PER_TARGET, type PendingUpload, validateAttachmentFiles } from '../boardClient';
import {
  clearCommentDraft,
  clearNewPostDraft,
  readCommentDraft,
  readNewPostDraft,
  resolveDraftStorage,
  writeCommentDraft,
  writeNewPostDraft,
} from '../drafts';
import { TONES } from '../theme';
import { summarizeTaskVerification } from '../verificationSummary';
import type {
  AgentProfile,
  AgentRun,
  BoardAttachment,
  BoardComment,
  BoardDocument,
  BoardPost,
  BoardTask,
  PostStatus,
  PostType,
  Priority,
  RunEvent,
  SystemSettings,
} from '../types';
import {
  InlineBody,
  MediaComposer,
  type MediaComposerHandle,
  type PendingAttachment,
} from './AttachmentComposer';
import { DocumentViewerModal, formatDocumentLanguage } from './DocumentViewerModal';
import { Markdown } from './Markdown';
import { Modal, ModalCloseButton } from './Modal';
import {
  BoardSkeleton,
  CommentKindBadge,
  EmptyState,
  LineSkeleton,
  POST_STATUS_META,
  POST_TYPE_LABEL,
  PRIORITY_LABEL,
  PostStatusBadge,
  TASK_STATUS_META,
  formatRelativeTime,
} from './StatusBadges';

interface BoardViewProps {
  posts: BoardPost[];
  agents: AgentProfile[];
  settings: SystemSettings;
  selectedPostId: string | null;
  onSelectPost: (postId: string | null) => void;
  postDetail: {
    comments: BoardComment[];
    tasks: BoardTask[];
    runs: AgentRun[];
    events: RunEvent[];
    attachments: BoardAttachment[];
    documents: BoardDocument[];
  } | null;
  detailLoading: boolean;
  onCreatePost: (input: {
    title: string;
    body_md: string;
    post_type: PostType;
    priority: Priority;
    tags: string[];
    auto_dispatch_pm: boolean;
    attachments?: PendingUpload[];
  }) => Promise<void>;
  onAddComment: (
    postId: string,
    bodyMd: string,
    mentions: string[],
    attachments?: PendingUpload[]
  ) => Promise<void>;
  onUpdateStatus: (postId: string, status: PostStatus) => Promise<void>;
  onToggleAutoDispatch: (postId: string, nextValue: boolean) => Promise<void>;
  onDispatchPm: (postId: string) => Promise<void>;
  onCancelRun: (runId: string) => Promise<void>;
}

const STATUS_FILTER_ORDER: PostStatus[] = [
  'inbox',
  'triaging',
  'in_progress',
  'review',
  'blocked',
  'needs_human',
  'done',
  'cancelled',
];

const KANBAN_COLUMNS: Array<{ status: PostStatus; label: string }> = STATUS_FILTER_ORDER.map(
  (status) => ({ status, label: POST_STATUS_META[status].label })
);

function attachmentKindIcon(kind: BoardAttachment['kind']) {
  if (kind === 'image') return ImageIcon;
  if (kind === 'video') return Film;
  if (kind === 'audio') return Music;
  return Paperclip;
}

/** 본문에 경로가 흐릿해도 바로 열 수 있도록 문서 칩 목록을 보여 준다. */
function DocumentChips({
  documents,
  onOpen,
  className,
}: {
  documents: BoardDocument[];
  onOpen: (doc: BoardDocument) => void;
  className?: string;
}) {
  if (documents.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-2 ${className ?? ''}`}>
      {documents.map((doc) => (
        <button
          key={doc.id}
          type="button"
          onClick={() => onOpen(doc)}
          title={`${doc.file_path} 문서 열기`}
          className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[#26262b] bg-[#151518] px-2.5 py-1 text-xs text-[#6ea8ff] transition hover:border-[#32323a] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
        >
          <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate">{doc.file_name}</span>
          <span className="shrink-0 text-[10px] text-[#6d6d76]">
            · {formatDocumentLanguage(doc.language)}
          </span>
        </button>
      ))}
    </div>
  );
}

export function BoardView({
  posts,
  agents,
  settings,
  selectedPostId,
  onSelectPost,
  postDetail,
  detailLoading,
  onCreatePost,
  onAddComment,
  onUpdateStatus,
  onToggleAutoDispatch,
  onDispatchPm,
  onCancelRun,
}: BoardViewProps) {
  const draftStorage = useMemo(() => resolveDraftStorage(), []);
  const restoredPostDraft = useMemo(() => readNewPostDraft(draftStorage), [draftStorage]);

  const [viewMode, setViewMode] = useState<'list' | 'kanban'>('list');
  const [statusFilter, setStatusFilter] = useState<'all' | PostStatus>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | PostType>('all');
  const [composerOpen, setComposerOpen] = useState(restoredPostDraft?.composerOpen ?? false);

  const [newTitle, setNewTitle] = useState(restoredPostDraft?.title ?? '');
  const [newBody, setNewBody] = useState(restoredPostDraft?.body ?? '');
  const [newType, setNewType] = useState<PostType>(restoredPostDraft?.type ?? 'request');
  const [newPriority, setNewPriority] = useState<Priority>(
    restoredPostDraft?.priority ?? 'normal'
  );
  const [newTags, setNewTags] = useState(restoredPostDraft?.tags ?? '');
  const [autoDispatch, setAutoDispatch] = useState(restoredPostDraft?.autoDispatch ?? true);
  const [submittingPost, setSubmittingPost] = useState(false);

  const [newFiles, setNewFiles] = useState<PendingAttachment[]>([]);
  const [commentFiles, setCommentFiles] = useState<PendingAttachment[]>([]);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const commentDraftPostRef = useRef<string | null>(selectedPostId);
  const skipCommentDraftSaveRef = useRef(false);
  const [commentText, setCommentText] = useState(() =>
    selectedPostId ? readCommentDraft(draftStorage, selectedPostId) : ''
  );
  const [submittingComment, setSubmittingComment] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [showLiveLogs, setShowLiveLogs] = useState(true);
  const [openDocument, setOpenDocument] = useState<BoardDocument | null>(null);
  const logContainerRef = useRef<HTMLDivElement | null>(null);
  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  const postEditorRef = useRef<MediaComposerHandle | null>(null);
  const commentEditorRef = useRef<MediaComposerHandle | null>(null);

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);

  const selectedPost = useMemo(
    () => posts.find((p) => p.id === selectedPostId) ?? null,
    [posts, selectedPostId]
  );

  const filteredPosts = useMemo(() => {
    return posts.filter((post) => {
      if (statusFilter !== 'all' && post.status !== statusFilter) return false;
      if (typeFilter !== 'all' && post.post_type !== typeFilter) return false;
      return true;
    });
  }, [posts, statusFilter, typeFilter]);

  const needsHumanCount = useMemo(
    () => posts.filter((post) => post.status === 'needs_human').length,
    [posts]
  );

  // 게시글 상세 상단의 간단 사용량 요약(런 비용 합계·턴·상한). 미집계(T3 위임 등)는 별도로 표시한다.
  const postUsage = useMemo(() => {
    const runs = postDetail?.runs ?? [];
    let costUsd = 0;
    let untracked = false;
    for (const run of runs) {
      if (Number.isFinite(run.cost_usd)) costUsd += run.cost_usd;
      if (run.summary?.includes('토큰·비용 미집계')) untracked = true;
    }
    return { costUsd, untracked };
  }, [postDetail?.runs]);

  // 상태 변경은 중복 요청을 막고, 실패해도 버튼이 잠긴 채 남지 않도록 finally에서 해제한다.
  const handleStatusChange = async (postId: string, nextStatus: PostStatus) => {
    if (updatingStatus || selectedPost?.status === nextStatus) return;
    setUpdatingStatus(true);
    try {
      await onUpdateStatus(postId, nextStatus);
    } finally {
      setUpdatingStatus(false);
    }
  };

  const releasePendingPreviews = (list: PendingAttachment[]) => {
    for (const item of list) {
      if (item.previewUrl) {
        try {
          URL.revokeObjectURL(item.previewUrl);
        } catch {
          // 이미 해제된 URL은 무시한다.
        }
      }
    }
  };

  // 새 요청 작성 내용은 입력할 때마다 브라우저 저장소에 초안으로 보존한다.
  useEffect(() => {
    writeNewPostDraft(draftStorage, {
      title: newTitle,
      body: newBody,
      type: newType,
      priority: newPriority,
      tags: newTags,
      autoDispatch,
      composerOpen,
    });
  }, [
    draftStorage,
    composerOpen,
    newTitle,
    newBody,
    newType,
    newPriority,
    newTags,
    autoDispatch,
  ]);

  // 게시글을 전환해도 댓글 입력을 잃지 않도록, 이전 글 초안은 저장된 상태로 두고 새 글 초안을 불러온다.
  useEffect(() => {
    if (commentDraftPostRef.current === selectedPostId) return;
    commentDraftPostRef.current = selectedPostId;
    skipCommentDraftSaveRef.current = true;
    setCommentFiles((prev) => {
      releasePendingPreviews(prev);
      return [];
    });
    setAttachmentError(null);
    setCommentText(selectedPostId ? readCommentDraft(draftStorage, selectedPostId) : '');
  }, [selectedPostId, draftStorage]);

  // 댓글 입력값은 현재 게시글의 초안으로 즉시 저장한다.
  useEffect(() => {
    if (skipCommentDraftSaveRef.current) {
      skipCommentDraftSaveRef.current = false;
      return;
    }
    const postId = commentDraftPostRef.current;
    if (!postId || postId !== selectedPostId) return;
    writeCommentDraft(draftStorage, postId, commentText);
  }, [commentText, selectedPostId, draftStorage]);

  const latestEventId = postDetail?.events[postDetail.events.length - 1]?.id ?? null;
  useEffect(() => {
    if (!showLiveLogs || latestEventId === null) return;
    const el = logContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [latestEventId, showLiveLogs]);

  // 게시글을 열거나 새 댓글이 도착하면 대화 스레드를 가장 최근(맨 아래)으로 스크롤한다.
  const commentCount = postDetail?.comments.length ?? 0;
  useEffect(() => {
    setOpenDocument(null);
    if (!selectedPostId) return;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [selectedPostId]);
  useEffect(() => {
    if (!selectedPostId || detailLoading) return;
    const el = threadScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [selectedPostId, detailLoading, commentCount]);

  const handleSubmitPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const postUploads: PendingUpload[] = newFiles.map((item) => ({
      localId: item.id,
      file: item.file,
    }));
    const fileProblem = validateAttachmentFiles(postUploads.map((p) => p.file));
    if (fileProblem) {
      setAttachmentError(fileProblem);
      return;
    }
    setAttachmentError(null);
    setSubmittingPost(true);
    try {
      const tags = newTags
        .split(',')
        .map((t) => t.trim().toLowerCase())
        .filter(Boolean);
      await onCreatePost({
        title: newTitle.trim(),
        body_md: newBody.trim(),
        post_type: newType,
        priority: newPriority,
        tags,
        auto_dispatch_pm: autoDispatch,
        attachments: postUploads,
      });
      releasePendingPreviews(newFiles);
      clearNewPostDraft(draftStorage);
      setNewTitle('');
      setNewBody('');
      setNewTags('');
      setNewFiles([]);
      setNewType('request');
      setNewPriority('normal');
      setAutoDispatch(true);
      setComposerOpen(false);
    } catch (err) {
      // 첨부 검증/업로드 실패 시 입력 내용을 유지하고 오류를 보여 준다.
      setAttachmentError(
        err instanceof Error ? err.message : '요청을 올리지 못했어요. 잠시 뒤 다시 시도해 주세요.'
      );
    } finally {
      setSubmittingPost(false);
    }
  };

  const handleSubmitComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPost || (!commentText.trim() && commentFiles.length === 0)) return;
    const commentUploads: PendingUpload[] = commentFiles.map((item) => ({
      localId: item.id,
      file: item.file,
    }));
    const fileProblem = validateAttachmentFiles(commentUploads.map((p) => p.file));
    if (fileProblem) {
      setAttachmentError(fileProblem);
      return;
    }
    setAttachmentError(null);
    setSubmittingComment(true);
    try {
      const mentions = [...commentText.matchAll(/@([a-zA-Z0-9_-]+)/g)]
        .map((m) => m[1])
        .filter((slug): slug is string => Boolean(slug));
      const bodyText = commentText.trim() || '첨부 파일을 남겼어요.';
      await onAddComment(selectedPost.id, bodyText, mentions, commentUploads);
      releasePendingPreviews(commentFiles);
      clearCommentDraft(draftStorage, selectedPost.id);
      setCommentText('');
      setCommentFiles([]);
    } catch (err) {
      setAttachmentError(
        err instanceof Error ? err.message : '댓글을 보내지 못했어요. 잠시 뒤 다시 시도해 주세요.'
      );
    } finally {
      setSubmittingComment(false);
    }
  };

  const appendMention = (slug: string) => {
    setCommentText((prev) => `${prev ? `${prev} ` : ''}@${slug} `);
  };

  // 게시글 상세 화면
  if (selectedPost) {
    const runningRun = postDetail?.runs.find((r) => r.status === 'running');
    const latestRun = runningRun ?? postDetail?.runs[0] ?? null;
    const tasks = postDetail?.tasks ?? [];
    const comments = postDetail?.comments ?? [];
    const events = postDetail?.events ?? [];
    const doneCount = tasks.filter((t) => t.status === 'done').length;
    const allAttachments = postDetail?.attachments ?? [];
    const postAttachments = allAttachments.filter((a) => !a.comment_id);
    const allDocuments = postDetail?.documents ?? [];
    const postDocuments = allDocuments.filter((d) => !d.comment_id);
    const inlinePostIds = new Set(collectInlineAttachmentIds(selectedPost.body_md));
    // 본문 중간에 인라인으로 들어간 첨부는 본문에서 렌더링하고, 나머지만 하단 목록에 남긴다.
    const extraPostAttachments = postAttachments.filter((a) => !inlinePostIds.has(a.id));

    return (
      <div className="space-y-4 sm:space-y-5 lg:flex lg:h-[calc(100vh-7.5rem)] lg:flex-col lg:gap-4 lg:space-y-0">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3 lg:shrink-0">
          <button
            type="button"
            onClick={() => onSelectPost(null)}
            className="ab-btn-secondary inline-flex items-center gap-1.5 text-sm sm:gap-2"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">목록으로 돌아가기</span>
            <span className="sm:hidden">목록</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5">
              <span className="text-xs font-semibold text-[#9a9aa3]">상태</span>
              <select
                aria-label="게시글 상태 변경"
                value={selectedPost.status}
                disabled={updatingStatus}
                onChange={(e) =>
                  void handleStatusChange(selectedPost.id, e.target.value as PostStatus)
                }
                className="ab-input !w-auto text-sm font-semibold"
              >
                {(Object.keys(POST_STATUS_META) as PostStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {POST_STATUS_META[st].label}
                  </option>
                ))}
              </select>
              {updatingStatus ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#6ea8ff]" aria-hidden="true" />
              ) : null}
            </div>

            <button
              type="button"
              onClick={() => void onDispatchPm(selectedPost.id)}
              className="ab-btn-primary inline-flex items-center gap-1.5 text-sm sm:gap-2"
            >
              <Play className="h-4 w-4" />
              <span className="hidden sm:inline">PM에게 실행 요청하기</span>
              <span className="sm:hidden">PM 실행</span>
            </button>
          </div>
        </div>

        {selectedPost.status === 'needs_human' ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-3 sm:px-4"
            style={{ borderColor: 'var(--amber-border)', backgroundColor: TONES.amber.bg }}
          >
            <div className="min-w-0">
              <p
                className="inline-flex items-center gap-2 text-sm font-bold"
                style={{ color: TONES.amber.color }}
              >
                <UserRound className="h-4 w-4 shrink-0" aria-hidden="true" />
                사람이 할 일이 남아 있어요
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#c9c9d1]">
                대화에 남은 할 일을 마쳤다면 완료로 바꿔 주세요.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleStatusChange(selectedPost.id, 'done')}
              disabled={updatingStatus}
              className="ab-btn-secondary inline-flex items-center gap-1.5 text-sm"
              style={{ borderColor: 'var(--amber-border)', color: TONES.amber.color }}
            >
              {updatingStatus ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              )}
              완료로 바꾸기
            </button>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:min-h-0 lg:flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:overflow-hidden xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
          {/* 좌측: 본문 + 서브태스크 + 실행 상태/로그 (모바일에서는 각각 그리드 항목으로 펼쳐짐) */}
          <div className="contents lg:flex lg:min-h-0 lg:flex-col lg:gap-4 lg:overflow-y-auto lg:pr-2">
            <article className="ab-card order-1 min-w-0 p-4 sm:p-6 lg:order-none">
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#6d6d76]">
                <span className="font-semibold text-[#9a9aa3]">#{selectedPost.post_number}</span>
                <span>·</span>
                <span>{POST_TYPE_LABEL[selectedPost.post_type]}</span>
                <span>·</span>
                <span>우선순위 {PRIORITY_LABEL[selectedPost.priority]}</span>
                <span>·</span>
                <span>{formatRelativeTime(selectedPost.created_at)}</span>
              </div>

              <div className="mt-2.5 flex flex-wrap items-start justify-between gap-3">
                <h1 className="text-xl font-bold text-[#ececf1]">{selectedPost.title}</h1>
                <PostStatusBadge status={selectedPost.status} />
              </div>

              <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[#8a8a93]">
                <span>
                  비용 ${postUsage.costUsd.toFixed(4)}
                  {postUsage.untracked ? ' (일부 미집계)' : ''}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  턴 {selectedPost.auto_turn_count}/{settings.max_auto_turns_per_post}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  게시글 예산{' '}
                  {settings.post_budget_usd != null ? `$${settings.post_budget_usd}` : '제한 없음'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  일일 예산{' '}
                  {settings.daily_budget_usd != null
                    ? `$${settings.daily_budget_usd}`
                    : '제한 없음'}
                </span>
              </p>

              <InlineBody
                body={selectedPost.body_md || '작성된 본문이 없어요.'}
                attachments={postAttachments}
                documents={postDocuments}
                onOpenDocument={setOpenDocument}
                className="mt-4 text-[15px] leading-relaxed text-[#c9c9d1]"
              />

              <DocumentChips
                documents={postDocuments}
                onOpen={setOpenDocument}
                className="mt-3 border-t border-[#26262b] pt-3"
              />

              {extraPostAttachments.length > 0 ? (
                <div className="mt-4 flex flex-wrap gap-3 border-t border-[#26262b] pt-4">
                  {extraPostAttachments.map((a) => (
                    <a
                      key={a.id}
                      href={a.signed_url ?? undefined}
                      target="_blank"
                      rel="noreferrer"
                      className="block w-32 overflow-hidden rounded-lg border border-[#26262b] bg-[#151518] sm:w-40"
                      title={`${a.file_name} (${a.mime_type})`}
                    >
                      {a.kind === 'image' && a.signed_url ? (
                        <img
                          src={a.signed_url}
                          alt={a.file_name}
                          className="h-24 w-full object-cover sm:h-28"
                        />
                      ) : a.kind === 'video' && a.signed_url ? (
                        <video
                          src={a.signed_url}
                          controls
                          className="h-24 w-full object-cover sm:h-28"
                        />
                      ) : a.kind === 'audio' && a.signed_url ? (
                        <audio src={a.signed_url} controls className="w-full px-2 py-3" />
                      ) : (
                        <div className="flex h-24 items-center justify-center text-xs text-[#9a9aa3] sm:h-28">
                          첨부 파일
                        </div>
                      )}
                      <div className="truncate px-2 py-1.5 text-[11px] text-[#9a9aa3]">{a.file_name}</div>
                    </a>
                  ))}
                </div>
              ) : null}

              {selectedPost.tags.length > 0 ? (
                <div className="mt-5 flex flex-wrap gap-1.5 border-t border-[#26262b] pt-4">
                  {selectedPost.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-lg bg-[#1c1c20] px-2.5 py-1 text-xs font-medium text-[#9a9aa3]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              ) : null}
            </article>

            {/* PM이 분해한 서브태스크 체크리스트 */}
            <section className="ab-card order-2 min-w-0 p-4 sm:p-6 lg:order-none">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold text-[#ececf1]">PM 작업 분해 및 진행률</h2>
                  <p className="mt-0.5 text-xs text-[#6d6d76]">
                    PM이 필요한 전문 서브에이전트를 배정해 자율적으로 처리해요.
                  </p>
                </div>
                {tasks.length > 0 ? (
                  <span className="shrink-0 text-sm font-bold text-[#6ea8ff]">
                    {doneCount} / {tasks.length} 완료
                  </span>
                ) : null}
              </div>

              {detailLoading ? (
                <div className="mt-4 space-y-2.5">
                  {[1, 2].map((i) => (
                    <div key={i} className="h-12 animate-pulse rounded-xl bg-[#1c1c20]" />
                  ))}
                </div>
              ) : tasks.length === 0 ? (
                <p className="mt-4 rounded-xl bg-[#151518] px-4 py-4 text-sm text-[#9a9aa3]">
                  아직 분해된 서브태스크가 없어요. PM이 분석을 마치면 여기에 작업 목록이 나타나요.
                </p>
              ) : (
                <ul className="mt-4 divide-y divide-[#26262b]">
                  {tasks.map((task) => {
                    const assigned = task.assigned_agent_id
                      ? agentById.get(task.assigned_agent_id)
                      : null;
                    const meta = TASK_STATUS_META[task.status];
                    return (
                      <li key={task.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex min-w-0 items-start gap-2.5">
                          {task.status === 'done' ? (
                            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#3ecf8e]" />
                          ) : task.status === 'running' ? (
                            <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[#6ea8ff]" />
                          ) : (
                            <Circle className="mt-0.5 h-5 w-5 shrink-0 text-[#6d6d76]" />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#ececf1]">{task.title}</p>
                            {task.result_summary ? (
                              <Markdown
                                content={task.result_summary}
                                className="mt-1 text-xs leading-relaxed text-[#9a9aa3]"
                              />
                            ) : task.description_md ? (
                              <Markdown
                                content={task.description_md}
                                className="mt-1 text-xs leading-relaxed text-[#6d6d76]"
                              />
                            ) : null}
                            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#6d6d76]">
                              {assigned ? (
                                <span className="inline-flex items-center gap-1 font-medium text-[#6ea8ff]">
                                  <Bot className="h-3.5 w-3.5" />
                                  {assigned.display_name}
                                </span>
                              ) : null}
                              <span>
                                ·{' '}
                                {task.execution_mode === 't3_code'
                                  ? 'T3 Code'
                                  : task.execution_mode === 'opencode'
                                    ? 'OpenCode 직통'
                                    : task.execution_mode === 'auto'
                                      ? '자동 선택'
                                      : 'Claude 직접'}
                              </span>
                              {task.worktree_branch ? (
                                <span className="inline-flex items-center gap-1">
                                  <GitBranch className="h-3 w-3" />
                                  {task.worktree_branch}
                                </span>
                              ) : null}
                              {(() => {
                                const badge = summarizeTaskVerification(task.verification_json);
                                if (!badge) return null;
                                const color =
                                  badge.tone === 'passed'
                                    ? '#3ecf8e'
                                    : badge.tone === 'failed'
                                      ? '#ff6b6b'
                                      : '#9a9aa3';
                                return (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                                    style={{
                                      color,
                                      backgroundColor:
                                        badge.tone === 'passed'
                                          ? 'rgba(62, 207, 142, 0.12)'
                                          : badge.tone === 'failed'
                                            ? 'rgba(255, 107, 107, 0.12)'
                                            : 'rgba(154, 154, 163, 0.12)',
                                    }}
                                    title="데몬이 수집한 하네스 검증 증거 요약"
                                  >
                                    {badge.label}
                                  </span>
                                );
                              })()}
                            </div>
                          </div>
                        </div>
                        <span
                          className="inline-flex shrink-0 self-start rounded-full px-2.5 py-0.5 text-xs font-semibold"
                          style={{ backgroundColor: meta.bg, color: meta.color }}
                        >
                          {meta.label}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <aside className="order-4 min-w-0 space-y-4 sm:space-y-5 lg:order-none lg:space-y-5">
            <div className="ab-card p-4 sm:p-5">
              <h3 className="text-sm font-bold text-[#ececf1]">실행 상태</h3>
              <dl className="mt-3 space-y-2.5 text-sm">
                <div className="flex items-center justify-between">
                  <dt className="text-[#6d6d76]">PM 자동 실행</dt>
                  <dd>
                    <button
                      type="button"
                      onClick={() =>
                        void onToggleAutoDispatch(selectedPost.id, !selectedPost.auto_dispatch_pm)
                      }
                      aria-pressed={selectedPost.auto_dispatch_pm}
                      className="rounded-lg px-2 py-0.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                      style={{
                        backgroundColor: selectedPost.auto_dispatch_pm
                          ? TONES.green.bg
                          : TONES.amber.bg,
                        color: selectedPost.auto_dispatch_pm ? TONES.green.color : TONES.amber.color,
                      }}
                    >
                      {selectedPost.auto_dispatch_pm ? '켜짐' : '꺼짐 · 클릭해서 켜기'}
                    </button>
                  </dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#6d6d76]">자동 턴 횟수</dt>
                  <dd className="font-semibold text-[#ececf1]">{selectedPost.auto_turn_count}회</dd>
                </div>
                <div className="flex items-center justify-between">
                  <dt className="text-[#6d6d76]">마지막 실행</dt>
                  <dd className="font-semibold text-[#ececf1]">
                    {formatRelativeTime(selectedPost.last_dispatched_at)}
                  </dd>
                </div>
                {latestRun?.model_used ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#6d6d76]">최근 모델</dt>
                    <dd className="truncate font-mono text-xs font-semibold text-[#c9c9d1]">
                      {latestRun.model_used}
                    </dd>
                  </div>
                ) : null}
                {selectedPost.t3_thread_id ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#6d6d76]">T3 스레드</dt>
                    <dd className="truncate font-mono text-xs text-[#6ea8ff]">
                      {selectedPost.t3_thread_id}
                    </dd>
                  </div>
                ) : null}
                {selectedPost.pr_url ? (
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-[#6d6d76]">PR 링크</dt>
                    <dd>
                      <a
                        href={selectedPost.pr_url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs font-semibold text-[#6ea8ff] underline"
                      >
                        열기
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>

              {runningRun ? (
                <button
                  type="button"
                  onClick={() => void onCancelRun(runningRun.id)}
                  className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[rgba(242,85,90,0.1)] py-2.5 text-sm font-semibold text-[#ff8f94] transition hover:bg-[rgba(242,85,90,0.18)]"
                >
                  <Square className="h-4 w-4" />
                  진행 중인 실행 중단하기
                </button>
              ) : null}
            </div>

            <div className="ab-card p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h3 className="inline-flex items-center gap-1.5 text-sm font-bold text-[#ececf1]">
                  <Terminal className="h-4 w-4 text-[#6ea8ff]" />
                  실시간 실행 로그 ({events.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setShowLiveLogs((prev) => !prev)}
                  className="text-xs font-semibold text-[#9a9aa3] hover:text-[#ececf1]"
                >
                  {showLiveLogs ? '접기' : '펼치기'}
                </button>
              </div>

              {showLiveLogs ? (
                events.length === 0 ? (
                  <p className="mt-3 text-xs text-[#6d6d76]">
                    아직 수집된 실행 로그가 없어요. 로컬 러너가 작업을 시작하면 여기에 실시간으로 표시돼요.
                  </p>
                ) : (
                  <div
                    ref={logContainerRef}
                    className="mt-3 max-h-96 space-y-2 overflow-y-auto pr-1 font-mono text-xs"
                  >
                    {events.map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-lg bg-[#151518] px-3 py-2 text-[#c9c9d1]"
                      >
                        <div className="flex items-center justify-between text-[10px] text-[#6d6d76]">
                          <span
                            className="font-bold uppercase"
                            style={{
                              color:
                                ev.event_type === 'error'
                                  ? '#ff8f94'
                                  : ev.event_type === 'tool_use'
                                    ? '#6ea8ff'
                                    : '#9a9aa3',
                            }}
                          >
                            {ev.event_type}
                          </span>
                          <span>{formatRelativeTime(ev.created_at)}</span>
                        </div>
                        <p className="mt-1 break-words whitespace-pre-wrap">{ev.message}</p>
                      </div>
                    ))}
                  </div>
                )
              ) : null}
            </div>
          </aside>
          </div>

          {/* 대화 스레드: 데스크톱에서는 오른쪽 패널 전체 높이, 입력창은 패널 하단 고정 */}
          <section className="ab-card order-3 flex min-h-0 min-w-0 flex-col overflow-hidden lg:order-none lg:h-full">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#26262b] px-4 py-3 sm:px-5">
              <h2 className="text-base font-bold text-[#ececf1]">
                대화 스레드 ({comments.length})
              </h2>
              <span className="hidden text-xs text-[#6d6d76] xl:inline">
                댓글을 남기면 PM이 이어서 자동 처리해요
              </span>
            </div>

            <div
              ref={threadScrollRef}
              className="max-h-[60vh] min-h-0 flex-1 divide-y divide-[#26262b] overflow-y-auto px-4 sm:px-5 lg:max-h-none"
            >
              {comments.length === 0 ? (
                  <p className="flex min-h-[140px] items-center justify-center py-8 text-center text-sm text-[#6d6d76]">
                    아직 대화가 없어요. 추가 지시나 의견을 아래에 남겨 보세요.
                  </p>
                ) : (
                  comments.map((comment) => {
                    const isHuman = comment.author_type === 'human';
                    const commentAttachments = allAttachments.filter(
                      (a) => a.comment_id === comment.id
                    );
                    const commentDocuments = allDocuments.filter(
                      (d) => d.comment_id === comment.id
                    );
                    const inlineCommentIds = new Set(
                      collectInlineAttachmentIds(comment.body_md)
                    );
                    const extraCommentAttachments = commentAttachments.filter(
                      (a) => !inlineCommentIds.has(a.id)
                    );
                    return (
                      <div key={comment.id} className="py-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="inline-flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold"
                              style={{
                                backgroundColor: isHuman ? '#232329' : 'rgba(47,111,237,0.13)',
                                color: isHuman ? '#ececf1' : '#6ea8ff',
                              }}
                            >
                              {isHuman ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
                            </span>
                            <span className="text-sm font-bold text-[#ececf1]">
                              {isHuman ? '나' : comment.author_name}
                            </span>
                            {comment.comment_kind !== 'normal' ? (
                              <CommentKindBadge kind={comment.comment_kind} />
                            ) : null}
                          </div>
                          <span className="text-xs text-[#6d6d76]">
                            {formatRelativeTime(comment.created_at)}
                          </span>
                        </div>
                        <InlineBody
                          body={comment.body_md}
                          attachments={commentAttachments}
                          documents={commentDocuments}
                          onOpenDocument={setOpenDocument}
                          className="mt-2 text-sm leading-relaxed text-[#c9c9d1] sm:mt-2.5 sm:pl-9"
                        />
                        {extraCommentAttachments.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-2 sm:pl-9">
                            {extraCommentAttachments.map((a) => {
                              const KindIcon = attachmentKindIcon(a.kind);
                              return (
                                <a
                                  key={a.id}
                                  href={a.signed_url ?? undefined}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex max-w-full items-center gap-1 rounded-lg border border-[#26262b] bg-[#151518] px-2.5 py-1 text-xs text-[#6ea8ff] transition hover:border-[#32323a]"
                                >
                                  <KindIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  <span className="truncate">{a.file_name}</span>
                                </a>
                              );
                            })}
                          </div>
                        ) : null}
                        <DocumentChips
                          documents={commentDocuments}
                          onOpen={setOpenDocument}
                          className="mt-2 sm:pl-9"
                        />
                      </div>
                    );
                  })
                )}
              </div>

            {/* 댓글 입력: 패널 하단 고정 */}
            <form
              onSubmit={handleSubmitComment}
              className="shrink-0 border-t border-[#26262b] bg-[#0f0f11] p-3 sm:p-4"
            >
              <div className="ab-hscroll mb-2 flex items-center gap-1.5 pb-1 sm:flex-wrap sm:pb-0">
                <span className="shrink-0 text-xs text-[#6d6d76]">빠른 호출:</span>
                {agents
                  .filter((a) => a.status !== 'archived')
                  .slice(0, 6)
                  .map((agent) => (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => appendMention(agent.slug)}
                      className="shrink-0 whitespace-nowrap rounded-full bg-[#1c1c20] px-2.5 py-1 text-xs font-medium text-[#9a9aa3] transition hover:bg-[#26262b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                    >
                      @{agent.slug}
                    </button>
                  ))}
              </div>
              <MediaComposer
                ref={commentEditorRef}
                value={commentText}
                onChange={setCommentText}
                attachments={commentFiles}
                onAttachmentsChange={setCommentFiles}
                onError={setAttachmentError}
                placeholder="PM에게 추가 지시나 피드백을 남겨 주세요... (이미지 붙여넣기·드래그 가능)"
                ariaLabel="댓글 입력"
              />
              {attachmentError ? (
                <p className="mt-2 text-xs font-medium text-[#ff8a8a]" role="alert">
                  {attachmentError}
                </p>
              ) : null}
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => commentEditorRef.current?.openFilePicker()}
                    title="파일 선택 (Ctrl+V 붙여넣기·드래그앤드롭도 돼요)"
                    className="inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-xs font-semibold text-[#9a9aa3] hover:bg-[#1c1c20] hover:text-[#ececf1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                  >
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">
                      첨부 (최대 {MAX_ATTACHMENTS_PER_TARGET}개)
                    </span>
                    <span className="sm:hidden">첨부</span>
                  </button>
                  {commentFiles.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => commentEditorRef.current?.clearAttachments()}
                      className="text-xs font-medium text-[#9a9aa3] underline hover:text-[#ececf1]"
                    >
                      첨부 비우기
                    </button>
                  ) : null}
                </div>
                <button
                  type="submit"
                  disabled={
                    submittingComment || (!commentText.trim() && commentFiles.length === 0)
                  }
                  className="ab-btn-primary inline-flex shrink-0 items-center gap-1.5 text-sm"
                >
                  {submittingComment ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">댓글 보내기</span>
                  <span className="sm:hidden">보내기</span>
                </button>
              </div>
            </form>
          </section>

          {/* 좌측 하단: 실행 정보 + 실시간 스트림 로그 */}
        </div>

        {openDocument ? (
          <DocumentViewerModal
            document={openDocument}
            onClose={() => setOpenDocument(null)}
          />
        ) : null}
      </div>
    );
  }

  // 게시글 목록 / 칸반 화면
  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex items-center justify-between gap-2 sm:flex-wrap sm:gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-[#ececf1] sm:text-2xl">협업 게시판</h1>
          <p className="mt-1 hidden text-sm text-[#9a9aa3] sm:block">
            요청을 올리면 PM이 분석부터 전문 서브에이전트 생성·실행·완료 보고까지 알아서 처리해요.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setComposerOpen(true)}
          className="ab-btn-primary inline-flex shrink-0 items-center gap-1.5 text-sm sm:gap-2"
        >
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">새 요청 올리기</span>
          <span className="sm:hidden">새 요청</span>
        </button>
      </div>

      {/* 사람이 처리할 일이 남아 있으면 게시글을 열어 보지 않아도 바로 알 수 있게 안내한다 */}
      {needsHumanCount > 0 && statusFilter !== 'needs_human' ? (
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 sm:px-4"
          style={{ borderColor: 'var(--amber-border)', backgroundColor: TONES.amber.bg }}
        >
          <p
            className="inline-flex items-center gap-2 text-sm font-semibold"
            style={{ color: TONES.amber.color }}
          >
            <UserRound className="h-4 w-4 shrink-0" aria-hidden="true" />
            사람이 처리할 일이 {needsHumanCount}건 있어요
          </p>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('needs_human');
              setTypeFilter('all');
            }}
            className="ab-btn-secondary inline-flex items-center gap-1.5 text-sm"
            style={{ borderColor: 'var(--amber-border)', color: TONES.amber.color }}
          >
            할 일만 보기
          </button>
        </div>
      ) : null}

      {/* 필터 바: 모바일은 상태 칩 가로 스와이프 + 유형/보기 전환 한 줄 */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
        <div className="ab-hscroll -mx-3 flex items-center gap-1.5 px-3 pb-1 sm:mx-0 sm:flex-wrap sm:px-0 sm:pb-0">
          {(['all', ...STATUS_FILTER_ORDER] as const).map((st) => {
            const active = statusFilter === st;
            const count =
              st === 'all' ? posts.length : posts.filter((post) => post.status === st).length;
            const emphasizeNeedsHuman = st === 'needs_human' && count > 0;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                aria-pressed={active}
                className="shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed] sm:px-3.5 sm:py-2"
                style={{
                  backgroundColor: active
                    ? '#232329'
                    : emphasizeNeedsHuman
                      ? TONES.amber.bg
                      : '#151518',
                  color: active
                    ? '#ececf1'
                    : emphasizeNeedsHuman
                      ? TONES.amber.color
                      : '#9a9aa3',
                  border: `1px solid ${
                    emphasizeNeedsHuman
                      ? 'var(--amber-border)'
                      : active
                        ? '#32323a'
                        : '#26262b'
                  }`,
                }}
              >
                {st === 'all' ? `전체 (${count})` : `${POST_STATUS_META[st].label} (${count})`}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="유형 필터"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | PostType)}
            className="ab-input min-w-0 flex-1 font-medium sm:!w-auto"
          >
            <option value="all">모든 유형</option>
            {(Object.keys(POST_TYPE_LABEL) as PostType[]).map((pt) => (
              <option key={pt} value={pt}>
                {POST_TYPE_LABEL[pt]}
              </option>
            ))}
          </select>

          <div className="inline-flex shrink-0 rounded-lg border border-[#26262b] bg-[#101012] p-1">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="리스트 보기"
              aria-pressed={viewMode === 'list'}
              className={`rounded-lg p-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed] ${viewMode === 'list' ? 'bg-[rgba(47,111,237,0.13)] text-[#6ea8ff]' : 'text-[#6d6d76] hover:text-[#ececf1]'}`}
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('kanban')}
              aria-label="칸반 보기"
              aria-pressed={viewMode === 'kanban'}
              className={`rounded-lg p-2 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed] ${viewMode === 'kanban' ? 'bg-[rgba(47,111,237,0.13)] text-[#6ea8ff]' : 'text-[#6d6d76] hover:text-[#ececf1]'}`}
            >
              <Columns3 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* 게시글 목록 */}
      {filteredPosts.length === 0 ? (
        <EmptyState
          icon={MessageSquareText}
          title={statusFilter === 'all' && typeFilter === 'all' ? '아직 등록된 요청이 없어요' : '조건에 맞는 요청이 없어요'}
          description={
            statusFilter === 'all' && typeFilter === 'all'
              ? '새 요청을 올리면 PM이 바로 분석하고 필요한 전문 에이전트를 만들어 작업을 시작해요.'
              : '다른 상태나 유형으로 필터를 바꿔 보세요.'
          }
          action={
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="ab-btn-primary inline-flex items-center gap-2 text-sm"
            >
              <Plus className="h-4 w-4" />
              첫 요청 올리기
            </button>
          }
        />
      ) : viewMode === 'list' ? (
        <div className="ab-card divide-y divide-[#26262b] overflow-hidden">
          {filteredPosts.map((post) => {
            const assigned = post.assigned_agent_id ? agentById.get(post.assigned_agent_id) : null;
            return (
              <button
                key={post.id}
                type="button"
                onClick={() => onSelectPost(post.id)}
                className="flex w-full flex-col gap-2 px-4 py-3.5 text-left transition hover:bg-[#1c1c20] focus-visible:outline-2 focus-visible:outline-[#2f6fed] sm:px-6 sm:py-4"
                style={
                  post.status === 'needs_human'
                    ? { boxShadow: 'inset 3px 0 0 var(--amber)' }
                    : undefined
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[#6d6d76]">#{post.post_number}</span>
                    <span className="rounded-md bg-[#1c1c20] px-2 py-0.5 text-[11px] font-medium text-[#9a9aa3]">
                      {POST_TYPE_LABEL[post.post_type]}
                    </span>
                    <span className="text-[15px] font-bold text-[#ececf1]">{post.title}</span>
                  </div>
                  <PostStatusBadge status={post.status} />
                </div>

                {post.body_md ? (
                  <p className="line-clamp-2 text-sm text-[#9a9aa3]">{post.body_md}</p>
                ) : null}

                <div className="flex flex-wrap items-center gap-3 text-xs text-[#6d6d76]">
                  <span>작성: {post.author_name}</span>
                  {assigned ? (
                    <span className="inline-flex items-center gap-1 font-medium text-[#6ea8ff]">
                      <Bot className="h-3.5 w-3.5" />
                      {assigned.display_name}
                    </span>
                  ) : null}
                  <span>우선순위: {PRIORITY_LABEL[post.priority]}</span>
                  <span>{formatRelativeTime(post.updated_at)}</span>
                  {post.tags.slice(0, 4).map((tag) => (
                    <span key={tag} className="text-[#9a9aa3]">
                      #{tag}
                    </span>
                  ))}
                </div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex snap-x gap-4 overflow-x-auto pb-2">
          {KANBAN_COLUMNS.map((col) => {
            const colPosts = filteredPosts.filter((p) => p.status === col.status);
            const emphasizeNeedsHuman = col.status === 'needs_human' && colPosts.length > 0;
            return (
              <div
                key={col.status}
                className="ab-card flex w-64 shrink-0 snap-start flex-col p-4 sm:w-72"
                style={
                  emphasizeNeedsHuman ? { borderColor: 'var(--amber-border)' } : undefined
                }
              >
                <div className="mb-3 flex items-center justify-between">
                  <span
                    className="inline-flex items-center gap-2 text-sm font-bold text-[#ececf1]"
                    style={emphasizeNeedsHuman ? { color: TONES.amber.color } : undefined}
                  >
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: POST_STATUS_META[col.status].color }}
                      aria-hidden="true"
                    />
                    {col.label}
                  </span>
                  <span
                    className="rounded-full bg-[#1c1c20] px-2 py-0.5 text-xs font-semibold text-[#9a9aa3]"
                    style={
                      emphasizeNeedsHuman
                        ? { backgroundColor: TONES.amber.bg, color: TONES.amber.color }
                        : undefined
                    }
                  >
                    {colPosts.length}
                  </span>
                </div>
                <div className="divide-y divide-[#26262b]">
                  {colPosts.length === 0 ? (
                    <p className="py-6 text-center text-xs text-[#6d6d76]">비어 있어요</p>
                  ) : (
                    colPosts.map((post) => (
                      <button
                        key={post.id}
                        type="button"
                        onClick={() => onSelectPost(post.id)}
                        className="w-full rounded-lg py-3 text-left transition hover:bg-[#1c1c20] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                      >
                        <div className="flex items-center gap-1.5 px-1 text-xs text-[#6d6d76]">
                          <span>#{post.post_number}</span>
                          <span>·</span>
                          <span>{POST_TYPE_LABEL[post.post_type]}</span>
                        </div>
                        <p className="mt-1 px-1 text-sm font-semibold text-[#ececf1]">
                          {post.title}
                        </p>
                        <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-[#6d6d76]">
                          <span>{formatRelativeTime(post.updated_at)}</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#6ea8ff]">
                            <Bot className="h-3.5 w-3.5" />
                            {post.assigned_agent_id
                              ? (agentById.get(post.assigned_agent_id)?.display_name ?? 'PM')
                              : 'PM'}
                          </span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 새 요청 작성 모달 */}
      <Modal
        open={composerOpen}
        onClose={() => setComposerOpen(false)}
        labelledBy="composer-title"
        className="w-full max-w-xl"
      >
        <form
          onSubmit={handleSubmitPost}
          className="ab-card max-h-[88vh] overflow-y-auto p-4 sm:p-6"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="composer-title" className="text-base font-bold text-[#ececf1] sm:text-lg">
                새 요청 올리기
              </h2>
              <p className="mt-1 text-xs text-[#9a9aa3]">
                글을 올리면 로컬 러너가 감지해 PM에게 바로 전달해요.
              </p>
            </div>
            <ModalCloseButton onClick={() => setComposerOpen(false)} />
          </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#9a9aa3]" htmlFor="post-title">
                  제목
                </label>
                <input
                  id="post-title"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="예: 로그인 화면 모바일 레이아웃 다듬고 테스트 추가해 주세요"
                  className="ab-input"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#9a9aa3]" htmlFor="post-type">
                    유형
                  </label>
                  <select
                    id="post-type"
                    value={newType}
                    onChange={(e) => setNewType(e.target.value as PostType)}
                    className="ab-input"
                  >
                    <option value="request">작업 요청</option>
                    <option value="discussion">설계 논의</option>
                    <option value="incident">버그 · 장애</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-[#9a9aa3]" htmlFor="post-priority">
                    우선순위
                  </label>
                  <select
                    id="post-priority"
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value as Priority)}
                    className="ab-input"
                  >
                    <option value="low">낮음</option>
                    <option value="normal">보통</option>
                    <option value="high">높음</option>
                    <option value="urgent">긴급</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#9a9aa3]" htmlFor="post-body">
                  상세 내용
                </label>
                <MediaComposer
                  ref={postEditorRef}
                  id="post-body"
                  value={newBody}
                  onChange={setNewBody}
                  attachments={newFiles}
                  onAttachmentsChange={setNewFiles}
                  onError={setAttachmentError}
                  placeholder="원하시는 결과나 대상 서비스, 참고 사항을 자유롭게 적어 주세요. (이미지 붙여넣기·드래그 가능)"
                  ariaLabel="상세 내용"
                />
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => postEditorRef.current?.openFilePicker()}
                    title="파일 선택 (Ctrl+V 붙여넣기·드래그앤드롭도 돼요)"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#26262b] bg-[#151518] px-2.5 py-1.5 text-xs font-semibold text-[#9a9aa3] transition hover:border-[#32323a] hover:text-[#ececf1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                  >
                    <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
                    첨부 미디어 (이미지·영상·오디오 · 최대 {MAX_ATTACHMENTS_PER_TARGET}개)
                  </button>
                  {newFiles.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => postEditorRef.current?.clearAttachments()}
                      className="text-xs font-medium text-[#9a9aa3] underline hover:text-[#ececf1]"
                    >
                      첨부 비우기
                    </button>
                  ) : null}
                </div>
                <p className="mt-1 text-[11px] text-[#6d6d76]">
                  선택·붙여넣기한 이미지는 썸네일로 미리 보기되고, 입력 위치에 파일명 칩으로 들어가 본문 중간에
                  배치돼요.
                </p>
                {attachmentError ? (
                  <p className="mt-1.5 text-xs font-medium text-[#ff8a8a]" role="alert">
                    {attachmentError}
                  </p>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-[#9a9aa3]" htmlFor="post-tags">
                  태그 (쉼표로 구분)
                </label>
                <input
                  id="post-tags"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="css, security, typescript"
                  className="ab-input"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-[#ececf1]">
                <input
                  type="checkbox"
                  checked={autoDispatch}
                  onChange={(e) => setAutoDispatch(e.target.checked)}
                  className="h-4 w-4 accent-[#2f6fed]"
                />
                등록 즉시 PM에게 자동으로 맡기기
              </label>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="ab-btn-secondary text-sm"
              >
                닫기
              </button>
              <button
                type="submit"
                disabled={submittingPost || !newTitle.trim()}
                className="ab-btn-primary inline-flex items-center gap-2 text-sm"
              >
                {submittingPost ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                요청 올리기
              </button>
            </div>
          </form>
      </Modal>
    </div>
  );
}
