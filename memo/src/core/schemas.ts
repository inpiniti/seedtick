// Zod 스키마 — Event / Node / Patch / Vault / Clarify / Graph / RenderCache
// 설계 근거: docs/data-model.md. AI 출력은 느슨하게 받고 서비스 계층에서 엄격히 검증한다.

import { z } from 'zod';

export const isoDateTime = z
  .string()
  .refine(
    (value) =>
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) &&
      !Number.isNaN(Date.parse(value)),
    { message: 'ISO 8601 날짜시간(+09:00 등)이어야 합니다' }
  );

export const nodeKindSchema = z.enum(['task', 'note', 'credential']);
export const nodeStatusSchema = z.enum(['open', 'done', 'archived']);
export const relationTypeSchema = z.enum(['references', 'follows_up', 'duplicates']);
export const patchSourceSchema = z.enum(['ai', 'manual', 'undo']);

export type NodeKind = z.infer<typeof nodeKindSchema>;
export type NodeStatus = z.infer<typeof nodeStatusSchema>;
export type RelationType = z.infer<typeof relationTypeSchema>;
export type PatchSource = z.infer<typeof patchSourceSchema>;

export const relationSchema = z.object({
  target: z.string().min(1),
  type: relationTypeSchema,
});

export const nodeSchema = z.object({
  id: z.string().min(1),
  kind: nodeKindSchema,
  status: nodeStatusSchema,
  title: z.string().default(''),
  summary: z.string().default(''),
  content: z.string(),
  deadline: isoDateTime.nullable(),
  tags: z.array(z.string()),
  categoryIds: z.array(z.string()).default([]),
  sensitive: z.boolean(),
  relations: z.array(relationSchema),
  sourceEventIds: z.array(z.string()),
  revision: z.number().int().nonnegative(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export type MemoNode = z.infer<typeof nodeSchema>;

/** AI가 제안하는 노드 입력. 누락 필드는 서비스가 기본값을 채운다(기본은 지식 note). */
export const nodeInputSchema = z.object({
  kind: nodeKindSchema.optional().default('note'),
  status: nodeStatusSchema.optional().default('open'),
  title: z.string().optional(),
  summary: z.string().optional(),
  content: z.string().min(1),
  deadline: isoDateTime.nullable().optional().default(null),
  tags: z.array(z.string()).optional().default([]),
  /** 카테고리 이름 또는 기존 카테고리 id. 서비스가 실제 id로 해석한다. */
  categories: z.array(z.string()).optional(),
  sensitive: z.boolean().optional().default(false),
});

/** 입력 타입 — 기본값은 서비스가 채우므로 호출부는 생략할 수 있다. */
export type NodeInput = z.input<typeof nodeInputSchema>;
/** 기본값이 채워진 확정 노드 입력(패치 이력에 기록되는 형태). */
export type ResolvedNodeInput = z.infer<typeof nodeInputSchema>;

export const tagDefSchema = z.object({
  aliases: z.array(z.string()).default([]),
  description: z.string().default(''),
});

export type TagDef = z.infer<typeof tagDefSchema>;

/** 내용에서 자유롭게 자라는 지식 카테고리 트리의 한 노드. */
export const categorySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  parentId: z.string().nullable().default(null),
  aliases: z.array(z.string()).default([]),
  description: z.string().default(''),
  source: z.enum(['auto', 'manual']).default('auto'),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export type Category = z.infer<typeof categorySchema>;

export const graphSchema = z.object({
  schemaVersion: z.number().int().positive(),
  graphRevision: z.number().int().nonnegative(),
  nextNodeSeq: z.number().int().positive(),
  nextCategorySeq: z.number().int().positive().default(1),
  tags: z.record(z.string(), tagDefSchema),
  categories: z.record(z.string(), categorySchema).default({}),
  nodes: z.record(z.string(), nodeSchema),
});

export type MemoGraph = z.infer<typeof graphSchema>;

export const clarifyAnswerSchema = z.object({
  id: z.string(),
  topic: z.string(),
  question: z.string(),
  answer: z.string(),
});

export type ClarifyAnswer = z.infer<typeof clarifyAnswerSchema>;

export const rawEventSchema = z.object({
  eventId: z.string().min(1),
  type: z.enum(['raw_input', 'status_change']),
  maskedText: z.string(),
  secretRefs: z.array(z.string()),
  clarifySkipped: z.boolean(),
  clarifyQA: z.array(clarifyAnswerSchema),
  status: z.enum(['applied', 'patch_pending', 'cancelled']),
  idempotencyKey: z.string().min(1),
  createdAt: isoDateTime,
});

export type RawEvent = z.infer<typeof rawEventSchema>;

// --- (A) 질문 JSON -------------------------------------------------------

export const clarifyQuestionSchema = z.object({
  id: z.string().min(1),
  topic: z.string(),
  question: z.string().min(1),
  options: z.array(z.string()).min(2).max(6),
  allowFreeText: z.boolean().default(true),
});

export const clarifyResponseSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('clear') }),
  z.object({
    status: z.literal('need_clarification'),
    questions: z.array(clarifyQuestionSchema).min(1).max(2),
  }),
]);

export type ClarifyQuestion = z.infer<typeof clarifyQuestionSchema>;
export type ClarifyResponse = z.infer<typeof clarifyResponseSchema>;

// --- (B) 패치 JSON (AI 출력) ---------------------------------------------

export const tempIdSchema = z
  .string()
  .regex(/^\$new_\d+$/, { message: '$new_N 형식이어야 합니다' });

export const addOpInputSchema = z.object({
  op: z.literal('add'),
  tempId: tempIdSchema,
  node: nodeInputSchema,
});

export const updateSetSchema = z
  .object({
    content: z.string().min(1).optional(),
    title: z.string().optional(),
    summary: z.string().optional(),
    deadline: isoDateTime.nullable().optional(),
    status: nodeStatusSchema.optional(),
    kind: nodeKindSchema.optional(),
    categoryIds: z.array(z.string()).optional(),
    sensitive: z.boolean().optional(),
  })
  .strict();

export type UpdateSet = z.infer<typeof updateSetSchema>;

export const updateOpSchema = z.object({
  op: z.literal('update'),
  id: z.string().min(1),
  set: updateSetSchema,
  expectRevision: z.number().int().nonnegative(),
});

export const tagOpSchema = z.object({
  op: z.literal('tag'),
  id: z.string().min(1),
  add: z.array(z.string()).default([]),
  remove: z.array(z.string()).default([]),
  expectRevision: z.number().int().nonnegative(),
});

export const linkOpSchema = z.object({
  op: z.literal('link'),
  from: z.string().min(1),
  to: z.string().min(1),
  type: relationTypeSchema,
});

export const patchOpInputSchema = z.discriminatedUnion('op', [
  addOpInputSchema,
  updateOpSchema,
  tagOpSchema,
  linkOpSchema,
]);

export type PatchOpInput = z.infer<typeof patchOpInputSchema>;

export const patchResponseSchema = z.object({
  status: z.enum(['ok', 'need_clarification']),
  patches: z.array(patchOpInputSchema).default([]),
  newTagSuggestions: z.array(z.string()).default([]),
  categorySuggestions: z.array(z.string()).default([]),
  reason: z.string().optional(),
});

export type PatchResponse = z.infer<typeof patchResponseSchema>;

// --- 확정 패치 (patches.jsonl) --------------------------------------------

export const addOpResolvedSchema = z.object({
  op: z.literal('add'),
  id: z.string().min(1),
  node: nodeInputSchema,
});

export const removeOpSchema = z.object({
  op: z.literal('remove'),
  id: z.string().min(1),
});

export const unlinkOpSchema = z.object({
  op: z.literal('unlink'),
  from: z.string().min(1),
  to: z.string().min(1),
  type: relationTypeSchema.optional(),
});

// 태그 사전 변경도 동일 이력에 남긴다 (AI는 절대 생성하지 않는 내부 op).
export const setTagDefOpSchema = z.object({
  op: z.literal('setTagDef'),
  name: z.string().min(1),
  def: tagDefSchema.nullable(),
});

// 카테고리 트리 변경도 패치 이력에 남긴다.
export const setCategoryOpSchema = z.object({
  op: z.literal('setCategory'),
  id: z.string().min(1),
  category: categorySchema.nullable(),
});

export const patchOpResolvedSchema = z.discriminatedUnion('op', [
  addOpResolvedSchema,
  updateOpSchema,
  tagOpSchema,
  linkOpSchema,
  removeOpSchema,
  unlinkOpSchema,
  setTagDefOpSchema,
  setCategoryOpSchema,
]);

export type PatchOpResolved = z.infer<typeof patchOpResolvedSchema>;

export const confirmedPatchSchema = z.object({
  patchId: z.string().min(1),
  eventId: z.string().min(1),
  source: patchSourceSchema,
  idempotencyKey: z.string().min(1),
  baseGraphRevision: z.number().int().nonnegative(),
  resultingGraphRevision: z.number().int().nonnegative(),
  approvedNewTags: z.array(z.string()),
  ops: z.array(patchOpResolvedSchema),
  revertedPatchId: z.string().nullable(),
  appliedAt: isoDateTime,
});

export type ConfirmedPatch = z.infer<typeof confirmedPatchSchema>;

// --- 볼트 ---------------------------------------------------------------

export const vaultEntrySchema = z.object({
  ref: z.string().regex(/^@secret_\d+$/),
  label: z.string(),
  value: z.string(),
  createdAt: isoDateTime,
});

export const vaultSchema = z.object({
  schemaVersion: z.number().int().positive(),
  nextSecretSeq: z.number().int().positive(),
  secrets: z.record(z.string(), vaultEntrySchema),
});

export type SecretVault = z.infer<typeof vaultSchema>;

// --- AI 브리핑 캐시 ------------------------------------------------------

export const renderCacheEntrySchema = z.object({
  markdown: z.string(),
  createdAt: isoDateTime,
  promptVersion: z.string(),
});

export const renderCacheSchema = z.record(z.string(), renderCacheEntrySchema);

export type RenderCacheEntry = z.infer<typeof renderCacheEntrySchema>;
export type RenderCache = z.infer<typeof renderCacheSchema>;
