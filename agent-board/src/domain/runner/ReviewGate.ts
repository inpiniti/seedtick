// ReviewGate.ts - 코드 변경 태스크 완료 후 독립 리뷰(review 상태) 경유 여부를 판정하는 순수 함수

import type { AgentProfile, BoardTask, CommentKind, PostStatus } from '../types.ts';

/**
 * 쓰기 권한(코드 변경 가능)이 있는 태스크인지 판별한다.
 * 담당 에이전트 조회에 실패한 경우 게이트를 건너뛰지 않도록 보수적으로 쓰기 가능으로 취급한다.
 */
export function isWriteCapableTask(
  _task: BoardTask,
  agent: AgentProfile | null | undefined
): boolean {
  if (!agent) return true;
  return agent.permission_mode !== 'read_only';
}

/** read_only reviewer가 맡은 독립 리뷰 태스크인지(상태 무관) 판별한다. */
export function isReadOnlyReviewTask(
  task: BoardTask,
  agent: AgentProfile | null | undefined
): boolean {
  if (!agent || agent.permission_mode !== 'read_only') return false;
  const role = `${agent.specialty_role} ${agent.slug}`.toLowerCase();
  if (role.includes('review') || role.includes('리뷰')) return true;
  const text = `${task.title} ${task.description_md}`.toLowerCase();
  return text.includes('review') || text.includes('리뷰') || text.includes('검토');
}

/** 완료된 독립 reviewer(read_only) 리뷰 태스크인지 판별한다. */
export function isIndependentReviewTask(
  task: BoardTask,
  agent: AgentProfile | null | undefined
): boolean {
  if (task.status !== 'done') return false;
  return isReadOnlyReviewTask(task, agent);
}

function parseTime(value: string | null | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

/** 동일 게시글에서 자동 독립 리뷰 실패 후 재시도할 최대 횟수 (무한 리뷰↔수정 핑퐁 방지) */
export const MAX_AUTO_REVIEW_RETRIES = 2;

/** 게시글에 누적된 실패(failed) read_only 리뷰 태스크 수를 센다. */
export function countFailedReadOnlyReviewTasks(
  tasks: readonly BoardTask[],
  agentById: ReadonlyMap<string, AgentProfile>
): number {
  let count = 0;
  for (const task of tasks) {
    if (task.status !== 'failed') continue;
    const agent = task.assigned_agent_id ? agentById.get(task.assigned_agent_id) : null;
    if (isReadOnlyReviewTask(task, agent)) count += 1;
  }
  return count;
}

/**
 * 후속 수정 쓰기 태스크 완료 또는 후속 통과 리뷰 완료로 대체된 과거 실패 리뷰 태스크인지 판별한다.
 * 리뷰 실패를 보완·재검토한 뒤, 과거 실패 리뷰가 새 리뷰·완료를 영구 차단하지 않게 한다.
 */
export function isSupersededFailedReviewTask(
  task: BoardTask,
  supersededBeforeAt: number,
  agent: AgentProfile | null | undefined
): boolean {
  if (task.status !== 'failed') return false;
  if (supersededBeforeAt <= 0) return false;
  if (!isReadOnlyReviewTask(task, agent)) return false;
  return parseTime(task.updated_at) < supersededBeforeAt;
}

/**
 * 대체된 과거 실패 리뷰 태스크를 제외한 모든 유효 태스크가 done인지 판별한다.
 * 쓰기 태스크 실패나 최신 쓰기·리뷰 이후 발생한 리뷰 실패는 절대 무시하지 않는다.
 */
export function areAllEffectiveTasksDone(
  tasks: readonly BoardTask[],
  agentById: ReadonlyMap<string, AgentProfile>
): boolean {
  const writeTasks = tasks.filter((t) =>
    isWriteCapableTask(t, t.assigned_agent_id ? agentById.get(t.assigned_agent_id) : null)
  );
  const completedWriteTasks = writeTasks.filter((t) => t.status === 'done');
  const latestCompletedWriteAt = completedWriteTasks.reduce(
    (max, t) => Math.max(max, parseTime(t.updated_at)),
    0
  );
  const validReviewTask =
    completedWriteTasks.length > 0
      ? findValidReviewTask(tasks, completedWriteTasks, agentById)
      : null;
  const supersededBeforeAt = Math.max(
    latestCompletedWriteAt,
    validReviewTask ? parseTime(validReviewTask.updated_at) : 0
  );

  return tasks.every((task) => {
    if (task.status === 'done') return true;
    const agent = task.assigned_agent_id ? agentById.get(task.assigned_agent_id) : null;
    return isSupersededFailedReviewTask(task, supersededBeforeAt, agent);
  });
}

/**
 * 유효한 독립 리뷰 태스크를 찾는다.
 * - read_only 에이전트가 수행한 완료(done) 리뷰 태스크
 * - 쓰기 태스크 담당자와 다른 에이전트(독립성)
 * - 쓰기 태스크가 완료(마지막 갱신)된 이후 생성·완료된 태스크
 */
export function findValidReviewTask(
  tasks: readonly BoardTask[],
  writeTasks: readonly BoardTask[],
  agentById: ReadonlyMap<string, AgentProfile>
): BoardTask | null {
  const writeAgentIds = new Set(
    writeTasks.map((t) => t.assigned_agent_id).filter((id): id is string => Boolean(id))
  );
  const latestWriteCompletedAt = writeTasks.reduce(
    (max, t) => Math.max(max, parseTime(t.updated_at)),
    0
  );

  for (const task of tasks) {
    if (writeTasks.includes(task)) continue;
    const agent = task.assigned_agent_id ? agentById.get(task.assigned_agent_id) : null;
    if (!isIndependentReviewTask(task, agent)) continue;
    if (task.assigned_agent_id && writeAgentIds.has(task.assigned_agent_id)) continue;
    if (parseTime(task.created_at) < latestWriteCompletedAt) continue;
    if (parseTime(task.updated_at) < latestWriteCompletedAt) continue;
    return task;
  }
  return null;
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
 * 모든 유효 태스크가 done일 때 게시글을 어떻게 정리할지 판정한다.
 * - 코드 변경(write 권한) 태스크가 없으면 기존처럼 done
 * - write 태스크가 있고 유효한 독립 리뷰 태스크가 done이면 done
 * - write 태스크가 있고 유효한 리뷰 태스크가 없으면(triaging/in_progress/review 모두 포함)
 *   사람(needs_human)에게 넘기지 않고 데몬이 내부 자동 독립 리뷰(review)를 실행하도록 판정한다
 */
export function decideAutoCompletion(input: AutoCompletionInput): AutoCompletionDecision {
  const { postStatus, tasks, agentById, lastClosingKind } = input;
  if (tasks.length === 0) return { action: 'wait', reason: '태스크 없음' };
  if (!areAllEffectiveTasksDone(tasks, agentById)) {
    return { action: 'wait', reason: '미완료 태스크 존재' };
  }
  if (lastClosingKind !== 'result') {
    return { action: 'wait', reason: '마지막 종결 댓글이 result가 아님' };
  }
  const writeTasks = tasks.filter((t) =>
    isWriteCapableTask(t, t.assigned_agent_id ? agentById.get(t.assigned_agent_id) : null)
  );
  if (writeTasks.length === 0) {
    return { action: 'done', reason: '코드 변경 태스크 없음' };
  }
  const validReviewTask = findValidReviewTask(tasks, writeTasks, agentById);
  if (validReviewTask) {
    return { action: 'done', reason: '독립 리뷰 태스크 완료' };
  }
  if (postStatus === 'triaging' || postStatus === 'in_progress' || postStatus === 'review') {
    return { action: 'review', reason: '코드 변경 태스크 완료 — 내부 자동 독립 리뷰 필요' };
  }
  return { action: 'wait', reason: `상태(${postStatus}) 전환 대상 아님` };
}
