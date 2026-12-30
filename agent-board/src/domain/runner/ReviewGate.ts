// ReviewGate.ts - 코드 변경 태스크 완료 후 독립 리뷰(review 상태) 경유 여부를 판정하는 순수 함수

import type { AgentProfile, BoardTask, CommentKind, PostStatus } from '../types.ts';

/** 쓰기 권한(코드 변경 가능)이 있는 태스크인지 판별한다. 담당 에이전트를 모르면 쓰기로 단정하지 않는다. */
export function isWriteCapableTask(
  _task: BoardTask,
  agent: AgentProfile | null | undefined
): boolean {
  if (!agent) return false;
  return agent.permission_mode !== 'read_only';
}

/** 독립 reviewer(read_only)가 수행한 리뷰 태스크인지 판별한다. */
export function isIndependentReviewTask(
  task: BoardTask,
  agent: AgentProfile | null | undefined
): boolean {
  if (!agent || agent.permission_mode !== 'read_only') return false;
  const role = `${agent.specialty_role} ${agent.slug}`.toLowerCase();
  if (role.includes('review') || role.includes('리뷰')) return true;
  const text = `${task.title} ${task.description_md}`.toLowerCase();
  return text.includes('review') || text.includes('리뷰') || text.includes('검토');
}

export interface AutoCompletionInput {
  postStatus: PostStatus;
  tasks: readonly BoardTask[];
  agentById: ReadonlyMap<string, AgentProfile>;
  lastClosingKind: CommentKind | null;
}

export interface AutoCompletionDecision {
  action: 'done' | 'review' | 'wait';
  reason: string;
}

/**
 * 모든 태스크가 done일 때 게시글을 어떻게 정리할지 판정한다.
 * - 코드 변경(write 권한) 태스크가 없으면 기존처럼 done
 * - write 태스크가 있고 독립 리뷰 태스크가 done이면 done
 * - write 태스크가 있고 리뷰 태스크가 없으면, 작업 중 상태에서는 review로 전환해 리뷰 게이트를 거친다
 * - 이미 review 상태라면 여기서는 대기한다(무한 루프 방지: PM 디스패치 완료 시 폴백 처리)
 */
export function decideAutoCompletion(input: AutoCompletionInput): AutoCompletionDecision {
  const { postStatus, tasks, agentById, lastClosingKind } = input;
  if (tasks.length === 0) return { action: 'wait', reason: '태스크 없음' };
  if (!tasks.every((t) => t.status === 'done')) {
    return { action: 'wait', reason: '미완료 태스크 존재' };
  }
  if (lastClosingKind !== 'result') {
    return { action: 'wait', reason: '마지막 종결 댓글이 result가 아님' };
  }
  const hasWriteTask = tasks.some((t) =>
    isWriteCapableTask(t, t.assigned_agent_id ? agentById.get(t.assigned_agent_id) : null)
  );
  if (!hasWriteTask) {
    return { action: 'done', reason: '코드 변경 태스크 없음' };
  }
  const hasReviewTask = tasks.some((t) =>
    isIndependentReviewTask(t, t.assigned_agent_id ? agentById.get(t.assigned_agent_id) : null)
  );
  if (hasReviewTask) {
    return { action: 'done', reason: '독립 리뷰 태스크 완료' };
  }
  if (postStatus === 'triaging' || postStatus === 'in_progress') {
    return { action: 'review', reason: '코드 변경 태스크 완료 — 독립 리뷰 필요' };
  }
  return {
    action: 'wait',
    reason: postStatus === 'review' ? '리뷰 게이트 진행 중' : `상태(${postStatus}) 전환 대상 아님`,
  };
}
