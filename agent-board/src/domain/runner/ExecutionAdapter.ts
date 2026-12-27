// ExecutionAdapter.ts - Claude Code 직접 실행 & T3 Code 연동 공통 어댑터 계약

import type { AgentWithCapabilities, ConcreteExecutionMode, RunEventType } from '../types.ts';

export interface RunExecutionRequest {
  runId: string;
  bundle: AgentWithCapabilities;
  prompt: string;
  workingDir: string;
  postId?: string | null;
  taskId?: string | null;
  resumeSessionId?: string | null;
  worktreeName?: string | null;
  /** 전체 실행 최대 상한(ms) */
  timeoutMs: number;
  /** 스트림 출력이 전혀 없을 때 무응답으로 중단하는 기준(ms, 0 또는 미지정 시 비활성) */
  idleTimeoutMs?: number;
  signal?: AbortSignal;
  onEvent: (event: {
    eventType: RunEventType;
    message: string;
    payload?: Record<string, unknown>;
  }) => Promise<void> | void;
}

export interface RunExecutionResult {
  success: boolean;
  executionMode: ConcreteExecutionMode;
  sessionId?: string | null;
  t3ThreadId?: string | null;
  modelUsed?: string | null;
  finalText: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  errorMessage?: string | null;
}

export interface ExecutionAdapter {
  readonly mode: ConcreteExecutionMode;
  isAvailable(): Promise<boolean>;
  execute(request: RunExecutionRequest): Promise<RunExecutionResult>;
}
