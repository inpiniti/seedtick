// 쓰기 파이프라인 오케스트레이션 — CLI와 BFF가 그대로 공유한다
// 마스킹 → (선택 질문) → 로컬 리트리버 → (B) 패치 → diff → 승인 커밋.

import { randomUUID } from 'node:crypto';
import { suggestMergeTargets } from './categories.ts';
import { type ClarifyResult, clarify, formatQALines } from './clarify.ts';
import type { GatewayClient } from './gateway.ts';
import { maskSecrets } from './masker.ts';
import {
  buildMergePatch,
  commitPatch,
  previewDiff,
  tagDictionaryLines,
  validatePatch,
} from './patcher.ts';
import { patchPrompts } from './prompts.ts';
import { recentSummaries, retrieve, serializeSummaries } from './retriever.ts';
import {
  type ClarifyAnswer,
  type ClarifyQuestion,
  type ConfirmedPatch,
  type RawEvent,
  patchResponseSchema,
} from './schemas.ts';
import {
  appendRawEvents,
  ensureMigrated,
  ensureStore,
  readGraph,
  readRawEvents,
  readVault,
  withLock,
  writeVault,
} from './store.ts';

export interface WorkflowDeps {
  dataDir: string;
  gateway: GatewayClient;
  now?: string;
}

export interface Draft {
  draftId: string;
  event: RawEvent;
  maskedText: string;
  secretRefs: string[];
  questions: ClarifyQuestion[];
  answers: ClarifyAnswer[];
  patch: ConfirmedPatch | null;
  warnings: string[];
  diff: string[];
  /** LLM을 부르지 않고 기존 지식에 병합할 대상 */
  mergeInto?: string;
  similar: Array<{ id: string; title: string; score: number; content: string }>;
  status: 'awaiting_answers' | 'ready' | 'need_clarification';
  reason?: string;
}

const drafts = new Map<string, Draft>();

export function getDraft(draftId: string): Draft | undefined {
  return drafts.get(draftId);
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
}

async function buildPatch(
  draft: Draft,
  deps: WorkflowDeps,
  nowIso: string
): Promise<{ patch: ConfirmedPatch | null; warnings: string[]; reason?: string }> {
  const graph = await readGraph(deps.dataDir);
  if (draft.mergeInto) {
    const merged = buildMergePatch(graph, draft.mergeInto, draft.maskedText, {
      eventId: draft.event.eventId,
      source: 'ai',
      idempotencyKey: draft.event.idempotencyKey,
      now: nowIso,
    });
    return { patch: merged, warnings: [], reason: undefined };
  }
  const retrieved = retrieve(
    graph,
    `${draft.maskedText} ${formatQALines(draft.answers).join(' ')}`
  );
  const prompts = patchPrompts(
    { nowIso },
    {
      maskedText: draft.maskedText,
      qaLines: formatQALines(draft.answers),
      retrievedSummaries: serializeSummaries(retrieved),
      tagDictionaryLines: tagDictionaryLines(graph),
    }
  );
  const response = await deps.gateway.chatJson(
    {
      system: prompts.system,
      user: prompts.user,
      maxTokens: 768,
      temperature: 0,
      outputLanguage: 'any',
      label: 'patch',
    },
    patchResponseSchema
  );
  const vault = await readVault(deps.dataDir);
  const result = validatePatch({
    request: response,
    graph,
    eventId: draft.event.eventId,
    secretRefs: draft.secretRefs,
    secretValues: Object.values(vault.secrets).map((entry) => entry.value),
    idempotencyKey: draft.event.idempotencyKey,
    now: nowIso,
  });
  return { patch: result.patch, warnings: result.warnings, reason: result.reason };
}

async function refreshPatch(draft: Draft, deps: WorkflowDeps): Promise<Draft> {
  const nowIso = deps.now ?? new Date().toISOString();
  const result = await buildPatch(draft, deps, nowIso);
  const graph = await readGraph(deps.dataDir);
  draft.patch = result.patch;
  draft.warnings = result.warnings;
  draft.diff = result.patch ? previewDiff(result.patch, graph) : [];
  draft.status = result.patch ? 'ready' : 'need_clarification';
  draft.reason = result.reason;
  return draft;
}

/** 새 원문을 마스킹·보존하고 질문/패치 준비까지 수행한다. */
export async function startDraft(
  text: string,
  deps: WorkflowDeps,
  options: { quick?: boolean; mergeInto?: string } = {}
): Promise<Draft> {
  await ensureStore(deps.dataDir);
  await ensureMigrated(deps.dataDir);
  const nowIso = deps.now ?? new Date().toISOString();
  const eventId = newId('evt');
  const idempotencyKey = `idem_${nowIso.slice(0, 10)}_${randomUUID().slice(0, 8)}`;

  const masked = await withLock(deps.dataDir, async () => {
    const vault = await readVault(deps.dataDir);
    const result = maskSecrets(text, vault, nowIso);
    if (result.detected > 0) await writeVault(result.vault, deps.dataDir);
    const event: RawEvent = {
      eventId,
      type: 'raw_input',
      maskedText: result.maskedText,
      secretRefs: result.secretRefs,
      clarifySkipped: Boolean(options.quick),
      clarifyQA: [],
      status: 'patch_pending',
      idempotencyKey,
      createdAt: nowIso,
    };
    await appendRawEvents([event], deps.dataDir);
    return result;
  });

  const event: RawEvent = {
    eventId,
    type: 'raw_input',
    maskedText: masked.maskedText,
    secretRefs: masked.secretRefs,
    clarifySkipped: Boolean(options.quick),
    clarifyQA: [],
    status: 'patch_pending',
    idempotencyKey,
    createdAt: nowIso,
  };
  const draft: Draft = {
    draftId: newId('draft'),
    event,
    maskedText: masked.maskedText,
    secretRefs: masked.secretRefs,
    questions: [],
    answers: [],
    patch: null,
    warnings: [],
    diff: [],
    mergeInto: options.mergeInto,
    similar: [],
    status: 'awaiting_answers',
  };
  drafts.set(draft.draftId, draft);

  const graph = await readGraph(deps.dataDir);
  draft.similar = suggestMergeTargets(graph, masked.maskedText, 3);
  if (options.mergeInto) return refreshPatch(draft, deps);

  const clarified: ClarifyResult = await clarify({
    maskedText: masked.maskedText,
    quick: Boolean(options.quick),
    nowIso,
    tagNames: Object.keys(graph.tags),
    recentSummaries: recentSummaries(graph, 3),
    gateway: deps.gateway,
  });
  if (clarified.status === 'need_clarification') {
    draft.status = 'awaiting_answers';
    draft.questions = clarified.questions;
    return draft;
  }
  return refreshPatch(draft, deps);
}

/** 미리보기 화면에서 "기존 지식에 병합"을 선택한 경우(추가 LLM 호출 없음). */
export async function mergeDraft(
  draftId: string,
  targetId: string,
  deps: WorkflowDeps
): Promise<Draft> {
  const draft = drafts.get(draftId);
  if (!draft) throw new Error('진행 중인 메모를 찾을 수 없어요. 다시 입력해 주세요.');
  draft.mergeInto = targetId;
  return refreshPatch(draft, deps);
}

/** 사용자가 질문에 답한 뒤 패치를 생성한다(추가 LLM 질문 호출 없음). */
export async function answerDraft(
  draftId: string,
  answers: Array<{ id: string; answer: string }>,
  deps: WorkflowDeps
): Promise<Draft> {
  const draft = drafts.get(draftId);
  if (!draft) throw new Error('진행 중인 메모를 찾을 수 없어요. 다시 입력해 주세요.');
  draft.answers = draft.questions.map((question) => {
    const answer = answers.find((item) => item.id === question.id)?.answer ?? '';
    return { id: question.id, topic: question.topic, question: question.question, answer };
  });
  draft.event.clarifyQA = draft.answers;
  return refreshPatch(draft, deps);
}

export async function commitDraft(draftId: string, deps: WorkflowDeps): Promise<ConfirmedPatch> {
  const draft = drafts.get(draftId);
  if (!draft) throw new Error('승인할 메모를 찾을 수 없어요.');
  if (!draft.patch) throw new Error('아직 승인할 패치가 없어요.');
  const appliedEvent: RawEvent = {
    ...draft.event,
    eventId: newId('evt'),
    type: 'status_change',
    status: 'applied',
    createdAt: deps.now ?? new Date().toISOString(),
  };
  const patch = await commitPatch(draft.patch, deps.dataDir, appliedEvent);
  drafts.delete(draftId);
  return patch;
}

/** patch_pending 상태인 원문 목록(동일 idempotencyKey의 마지막 이벤트 기준). */
export async function pendingEvents(dataDir: string): Promise<RawEvent[]> {
  const events = await readRawEvents(dataDir);
  const last = new Map<string, RawEvent>();
  for (const event of events) last.set(event.idempotencyKey, event);
  return [...last.values()].filter((event) => event.status === 'patch_pending');
}

/** 보류 건을 같은 idempotencyKey로 다시 패치 생성. */
export async function retryPending(eventId: string, deps: WorkflowDeps): Promise<Draft> {
  const event = (await readRawEvents(deps.dataDir)).find((item) => item.eventId === eventId);
  if (!event) throw new Error(`보류 메모를 찾을 수 없어요: ${eventId}`);
  const draft: Draft = {
    draftId: newId('draft'),
    event: { ...event },
    maskedText: event.maskedText,
    secretRefs: event.secretRefs,
    questions: [],
    answers: event.clarifyQA,
    patch: null,
    warnings: [],
    diff: [],
    similar: [],
    status: 'awaiting_answers',
  };
  drafts.set(draft.draftId, draft);
  return refreshPatch(draft, deps);
}
