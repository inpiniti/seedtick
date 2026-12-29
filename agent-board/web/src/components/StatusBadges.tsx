// StatusBadges.tsx - 토스 스타일 상태 배지, 스켈레톤, 빈 상태, 날짜 포맷 유틸

import { UserRound, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { TONES } from '../theme';
import type { PostStatus, PostType, Priority, RunnerRecord, TaskStatus } from '../types';

export const POST_STATUS_META: Record<
  PostStatus,
  { label: string; bg: string; color: string; border?: string }
> = {
  inbox: { label: '접수됨', bg: TONES.neutral.bg, color: TONES.neutral.color },
  triaging: { label: 'PM 분석 중', bg: TONES.blue.bg, color: TONES.blue.color },
  in_progress: { label: '작업 중', bg: TONES.blue.bg, color: TONES.blueStrong.color },
  review: { label: '검토 중', bg: TONES.amber.bg, color: TONES.amber.color },
  blocked: { label: '답변 필요', bg: TONES.red.bg, color: TONES.red.color },
  needs_human: {
    label: '할 일 있어요',
    bg: TONES.amber.bg,
    color: TONES.amber.color,
    border: '1px solid var(--amber-border)',
  },
  done: { label: '완료됨', bg: TONES.green.bg, color: TONES.green.color },
  cancelled: { label: '취소됨', bg: TONES.neutral.bg, color: TONES.neutral.color },
};

export const POST_TYPE_LABEL: Record<PostType, string> = {
  request: '작업 요청',
  discussion: '설계 논의',
  incident: '버그 · 장애',
  upgrade_report: '업그레이드 리포트',
  report: '완료 보고',
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: '낮음',
  normal: '보통',
  high: '높음',
  urgent: '긴급',
};

export const TASK_STATUS_META: Record<TaskStatus, { label: string; color: string; bg: string }> = {
  todo: { label: '대기', color: TONES.neutral.color, bg: TONES.neutral.bg },
  running: { label: '실행 중', color: TONES.blue.color, bg: TONES.blue.bg },
  review: { label: '검토', color: TONES.amber.color, bg: TONES.amber.bg },
  done: { label: '완료', color: TONES.green.color, bg: TONES.green.bg },
  failed: { label: '실패', color: TONES.red.color, bg: TONES.red.bg },
  blocked: { label: '보류', color: TONES.red.color, bg: TONES.red.bg },
};

export const COMMENT_KIND_META: Record<string, { label: string; bg: string; color: string }> = {
  normal: { label: '메시지', bg: TONES.neutral.bg, color: TONES.neutral.color },
  plan: { label: '계획', bg: TONES.blue.bg, color: TONES.blue.color },
  status_update: { label: '진행 상황', bg: TONES.neutral.bg, color: TONES.neutral.color },
  result: { label: '결과 보고', bg: TONES.green.bg, color: TONES.green.color },
  question: { label: '질문', bg: TONES.amber.bg, color: TONES.amber.color },
  upgrade_summary: { label: '업그레이드 요약', bg: TONES.blue.bg, color: TONES.blueStrong.color },
};

export function getCommentKindMeta(kind: string): { label: string; bg: string; color: string } {
  return (
    COMMENT_KIND_META[kind] ?? {
      label: kind.replace(/_/g, ' '),
      bg: TONES.neutral.bg,
      color: TONES.neutral.color,
    }
  );
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '기록 없음';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return '방금 전';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}분 전`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}시간 전`;
  return `${Math.floor(diffSec / 86400)}일 전`;
}

export function formatDday(iso: string | null | undefined): string {
  if (!iso) return '미예약';
  const diffDays = Math.ceil((new Date(iso).getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return '오늘 점검 예정';
  return `D-${diffDays}`;
}

export function isRunnerFresh(runner: RunnerRecord | undefined): boolean {
  if (!runner || runner.status === 'offline') return false;
  return Date.now() - new Date(runner.last_heartbeat_at).getTime() < 90_000;
}

export function PostStatusBadge({ status }: { status: PostStatus }) {
  const meta = POST_STATUS_META[status];
  return (
    <span
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold"
      style={{ backgroundColor: meta.bg, color: meta.color, border: meta.border }}
    >
      {status === 'needs_human' ? <UserRound className="h-3 w-3" aria-hidden="true" /> : null}
      {meta.label}
    </span>
  );
}

export function CommentKindBadge({ kind }: { kind: string }) {
  const meta = getCommentKindMeta(kind);
  return (
    <span
      className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold"
      style={{ backgroundColor: meta.bg, color: meta.color }}
    >
      {meta.label}
    </span>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="ab-card flex flex-col items-center justify-center px-4 py-10 text-center sm:px-6 sm:py-14">
      <div
        className="mb-3.5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[rgba(47,111,237,0.13)] text-[#6ea8ff]"
        aria-hidden="true"
      >
        <Icon className="h-6 w-6" />
      </div>
      <h3 className="text-base font-bold text-[#ececf1]">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-[#9a9aa3]">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function BoardSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="불러오는 중">
      {[1, 2, 3].map((idx) => (
        <div key={idx} className="ab-card animate-pulse p-4 sm:p-5">
          <div className="flex items-center justify-between">
            <div className="h-5 w-2/5 rounded-md bg-[#26262b]" />
            <div className="h-6 w-20 rounded-full bg-[#26262b]" />
          </div>
          <div className="mt-3 h-4 w-4/5 rounded-md bg-[#1c1c20]" />
          <div className="mt-4 flex gap-2">
            <div className="h-5 w-16 rounded-full bg-[#1c1c20]" />
            <div className="h-5 w-20 rounded-full bg-[#1c1c20]" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function LineSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-2.5" aria-hidden="true">
      {Array.from({ length: rows }, (_, idx) => (
        <div key={idx} className="h-4 animate-pulse rounded-md bg-[#1c1c20]" />
      ))}
    </div>
  );
}
