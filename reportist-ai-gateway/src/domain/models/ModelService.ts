// ModelService.ts - OpenRouter 무료 모델 목록 및 메타데이터 서비스

import type { FreeModelMeta } from '../types.ts';
import { GEMINI_FREE_TEXT_MODELS } from './GeminiModels.ts';
import {
  type IntelligenceBenchmark,
  benchmarkFromPayload,
  buildIntelligenceIndex,
  lookupIntelligence,
  modelIdCore,
  modelNameCore,
} from './IntelligenceIndex.ts';

interface ModelPerfMetric {
  speedTokensPerSecond: number;
  latencyMs: number;
  dataPolicy?: FreeModelMeta['dataPolicy'];
}

interface OpenRouterLiveCatalog {
  perfByModel: Map<string, ModelPerfMetric>;
  extraFreeModels: FreeModelMeta[];
}

interface GetModelsOptions {
  forceRefresh?: boolean;
  includeAllOutputs?: boolean;
}

export type RoutingRole = 'fast-extract' | 'deep-judge';

/**
 * 모델 ID/제공자명에서 패밀리 태그를 추론한다 (ReValue 이종 3패밀리 / 교차 패밀리 감사 용).
 * 구체 키워드를 먼저 보고, 없으면 ID prefix(예: 'nvidia/...')를 쓴다.
 */
export function inferModelFamily(modelId: string, providerName?: string): string {
  const id = modelId.trim().toLowerCase();
  const haystack = `${id} ${(providerName ?? '').toLowerCase()}`;
  if (id.startsWith('gemini-') || haystack.includes('gemini') || id.startsWith('google/'))
    return 'gemini';
  if (haystack.includes('deepseek')) return 'deepseek';
  if (haystack.includes('qwen') || id.startsWith('alibaba/')) return 'qwen';
  if (haystack.includes('kimi') || haystack.includes('moonshot')) return 'kimi';
  if (haystack.includes('glm') || id.startsWith('z-ai/')) return 'glm';
  if (haystack.includes('nemotron') || id.startsWith('nvidia/')) return 'nvidia';
  if (haystack.includes('dots')) return 'dots';
  if (haystack.includes('llama') || haystack.includes('meta-llama')) return 'llama';
  const prefix = id.split('/')[0]?.replace(/:free$/, '');
  return prefix && prefix !== id ? prefix : 'unknown';
}

/**
 * 내부 제공사별 변형 ID를 외부에 노출할 공용 모델 별칭으로 묶는다.
 * 별칭은 카탈로그 표면만 숨기며, 실제 호출은 내부 후보 풀로 분산·페일오버한다.
 */
export function inferPublicModelAlias(modelId: string): string | null {
  const id = modelId.trim().toLowerCase();
  if (!id) return null;
  if (id === 'deepseek-4.1') return 'deepseek-4.1';
  // 제공사마다 버전 표기가 다른 DeepSeek V4.1 Flash 계열(예: deepseek-v4.1-flash,
  // deepseek/deepseek-v4.1-flash:free, opencode/deepseek-v4.1-flash-free)만
  // 하나의 공개 별칭으로 통합한다. V4 이하 변형(deepseek-v4-flash 등)은 별도 모델이다.
  if (
    id.includes('deepseek') &&
    /(?:^|[^a-z0-9])v?4[.-]1(?![0-9])/.test(id) &&
    id.includes('flash')
  ) {
    return 'deepseek-4.1';
  }
  return null;
}

export function isPublicModelAlias(modelId: string): boolean {
  return modelId.trim().toLowerCase() === 'deepseek-4.1';
}

function canonicalModelSlug(modelId: string): string | null {
  const lastSegment = modelId.trim().split('/').at(-1)?.split(':')[0] ?? '';
  const slug = lastSegment
    .replace(/-free$/i, '')
    .trim()
    .toLowerCase();
  return slug && /^[a-z0-9][a-z0-9._-]*$/.test(slug) ? slug : null;
}

function modelModalities(model: FreeModelMeta, kind: 'input' | 'output'): string[] {
  const declared = kind === 'input' ? model.inputModalities : model.outputModalities;
  const defaults = kind === 'input' ? ['text'] : ['text'];
  return [...new Set((declared?.length ? declared : defaults).map((value) => value.toLowerCase()))];
}

function buildPublicAliasGroups(models: FreeModelMeta[]): Map<string, FreeModelMeta[]> {
  const groups = new Map<string, FreeModelMeta[]>();
  const curatedModels = new Set<string>();

  for (const model of models) {
    const alias = inferPublicModelAlias(model.id);
    if (!alias) continue;
    const group = groups.get(alias) ?? [];
    group.push(model);
    groups.set(alias, group);
    curatedModels.add(model.id);
  }

  const byIdentity = new Map<string, FreeModelMeta[]>();
  for (const model of models) {
    if (curatedModels.has(model.id)) continue;
    const idCore = modelIdCore(model.id);
    const nameCore = modelNameCore(model.name);
    if (!idCore || !nameCore) continue;
    const outputs = modelModalities(model, 'output').sort().join(',');
    const key = `${idCore}|${nameCore}|${outputs}`;
    const group = byIdentity.get(key) ?? [];
    group.push(model);
    byIdentity.set(key, group);
  }

  const sourceIds = new Set(models.map((model) => model.id.toLowerCase()));
  const aliasesByIdentity = new Map<string, string>();
  for (const [identity, candidates] of byIdentity) {
    if (candidates.length < 2) continue;
    const alias = canonicalModelSlug(candidates[0]?.id ?? '');
    if (!alias || groups.has(alias)) continue;

    const first = candidates[0];
    if (!first) continue;
    const commonInputs = modelModalities(first, 'input').filter((modality) =>
      candidates.every((candidate) => modelModalities(candidate, 'input').includes(modality))
    );
    if (commonInputs.length === 0) continue;

    const conflictingAlias = aliasesByIdentity.get(alias);
    if (conflictingAlias && conflictingAlias !== identity) {
      groups.delete(alias);
      aliasesByIdentity.set(alias, 'ambiguous');
      continue;
    }
    if (aliasesByIdentity.get(alias) === 'ambiguous') continue;
    if (
      sourceIds.has(alias) &&
      !candidates.some((candidate) => candidate.id.toLowerCase() === alias)
    ) {
      continue;
    }

    groups.set(alias, candidates);
    aliasesByIdentity.set(alias, identity);
  }
  return groups;
}

function cleanPublicModelName(model: FreeModelMeta): string {
  let name = model.name.trim();
  if (model.providerName) {
    const escaped = model.providerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    name = name.replace(new RegExp(`^${escaped}\\s*:\\s*`, 'i'), '');
  }
  return name
    .replace(/\(\s*free\s*\)/gi, '')
    .replace(/\s+\bfree\b/gi, '')
    .trim();
}

function formatContextLength(contextLength: number): string {
  if (contextLength <= 0) return '';
  return contextLength >= 1_000_000
    ? `${Math.round(contextLength / 1_000_000)}M tokens`
    : `${Math.round(contextLength / 1000)}K tokens`;
}

function pickPublicAliasName(alias: string, candidates: FreeModelMeta[]): string {
  const names = [
    ...new Set(
      candidates.map(cleanPublicModelName).filter((name): name is string => Boolean(name))
    ),
  ];
  if (names.length === 0) return candidates[0]?.name ?? alias;
  const aliasTokens = alias
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const score = (name: string): number => {
    const lower = name.toLowerCase();
    let value = 0;
    // 원본 ID(슬러그)보다 사람이 읽기 좋은 표시명을 우선한다.
    if (/[A-Z]/.test(name) || /\s/.test(name)) value += 100;
    if (aliasTokens.length > 0 && aliasTokens.every((token) => lower.includes(token))) value += 50;
    if (!name.includes('/') && !name.includes(':') && /\s/.test(name)) value += 20;
    return value - name.length * 0.1;
  };
  return names.sort((a, b) => score(b) - score(a) || a.length - b.length)[0] ?? alias;
}

function mergedAliasFlag(
  candidates: FreeModelMeta[],
  key: 'supportsTools' | 'supportsReasoning' | 'supportsStructuredOutput'
): boolean | undefined {
  const values = candidates
    .map((candidate) => candidate[key])
    .filter((value): value is boolean => typeof value === 'boolean');
  if (values.length === 0) return undefined;
  return values.some(Boolean);
}

function maxAliasNumber(
  candidates: FreeModelMeta[],
  key: 'intelligenceIndex' | 'codingIndex' | 'agenticIndex'
): number | null {
  const values = candidates
    .map((candidate) => candidate[key])
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return values.length > 0 ? Math.max(...values) : null;
}

function mergeAliasDataPolicy(
  candidates: FreeModelMeta[]
): FreeModelMeta['dataPolicy'] | undefined {
  const policies = candidates
    .map((candidate) => candidate.dataPolicy)
    .filter((policy): policy is NonNullable<FreeModelMeta['dataPolicy']> => Boolean(policy));
  if (policies.length === 0) return undefined;
  const merged = { ...policies[0] };
  if (policies.some((policy) => policy.training === true)) merged.training = true;
  else if (policies.some((policy) => policy.training === false)) merged.training = false;
  if (policies.some((policy) => policy.trainingOpenRouter === true)) {
    merged.trainingOpenRouter = true;
  }
  if (policies.some((policy) => policy.retainsPrompts === true)) merged.retainsPrompts = true;
  if (policies.some((policy) => policy.safetyRetention === true)) merged.safetyRetention = true;
  const retentionDays = policies
    .map((policy) => policy.retentionDays)
    .filter((days): days is number => typeof days === 'number');
  if (retentionDays.length > 0) merged.retentionDays = Math.max(...retentionDays);
  return merged;
}

function toPublicAliasModel(alias: string, candidates: FreeModelMeta[]): FreeModelMeta {
  const candidate = candidates[0];
  if (!candidate) throw new Error(`공개 별칭 후보가 없습니다: ${alias}`);
  const newest = candidates.reduce(
    (best, item) => (item.created > best.created ? item : best),
    candidate
  );
  const contextLength = Math.max(
    0,
    ...candidates
      .map((item) => item.contextLength)
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  );
  const commonInputModalities = modelModalities(candidate, 'input').filter((modality) =>
    candidates.every((item) => modelModalities(item, 'input').includes(modality))
  );
  const inputModalities =
    commonInputModalities.length > 0 ? commonInputModalities : modelModalities(candidate, 'input');
  const outputModalities = Array.from(
    new Set(candidates.flatMap((item) => modelModalities(item, 'output')))
  );
  const supportedParameters = Array.from(
    new Set(candidates.flatMap((item) => item.supportedParameters ?? []))
  );
  const supportedEfforts = Array.from(
    new Set(candidates.flatMap((item) => item.supportedEfforts ?? []))
  );
  const dataPolicy = mergeAliasDataPolicy(candidates);

  return {
    ...candidate,
    id: alias,
    name: pickPublicAliasName(alias, candidates),
    providerName: 'Reportist Gateway',
    created: newest.created,
    createdDate: newest.createdDate,
    daysAgo: newest.daysAgo,
    contextLength,
    contextLengthFormatted:
      contextLength > 0 ? formatContextLength(contextLength) : candidate.contextLengthFormatted,
    description: '게이트웨이가 호환되는 제공사 모델 후보로 라우팅하는 공개 별칭',
    modelFamily: inferModelFamily(alias, candidate.name),
    inputModalities,
    outputModalities,
    modality: `${inputModalities.join('+')}->${outputModalities.join('+')}`,
    dataPolicy,
    intelligenceIndex: maxAliasNumber(candidates, 'intelligenceIndex'),
    codingIndex: maxAliasNumber(candidates, 'codingIndex'),
    agenticIndex: maxAliasNumber(candidates, 'agenticIndex'),
    supportedParameters,
    supportedEfforts: supportedEfforts.length > 0 ? supportedEfforts : candidate.supportedEfforts,
    supportsTools: mergedAliasFlag(candidates, 'supportsTools'),
    supportsReasoning: mergedAliasFlag(candidates, 'supportsReasoning'),
    supportsStructuredOutput: mergedAliasFlag(candidates, 'supportsStructuredOutput'),
  };
}

function familyOf(model: FreeModelMeta): string {
  return (model.modelFamily ?? inferModelFamily(model.id, model.providerName)).toLowerCase();
}

interface SelectModelOptions {
  outputModality: 'text' | 'image' | 'audio' | 'video' | 'speech' | 'transcription';
  requiredInputs?: Array<'text' | 'image' | 'audio' | 'video'>;
  excludeIds?: string[];
  excludeProviderPrefixes?: string[];
  /** 입력은 text/tools만, 출력은 text만 허용한다 (동물 대화 등 텍스트 전용 용도). */
  textOnly?: boolean;
  /** 추론을 끄고 빠르게 응답하는 텍스트 모델을 우선 선택한다 (큐레이션/브리핑/동물 대화). */
  preferFastNonReasoning?: boolean;
  /** 쿨다운·일일 소진 등 런타임 상태로 모든 키가 막힌 모델을 후보에서 제외한다. */
  isModelBlocked?: (modelId: string) => boolean;
  /** 도구 호출 요청: 도구를 지원하지 않는 모델을 뒤로 밀고 지원 모델을 우선한다. */
  requireTools?: boolean;
  /** 2티어 역할: fast-extract는 고속 비추론 풀, deep-judge는 고지능 풀을 우선한다. */
  routingRole?: RoutingRole;
  /** 지정 패밀리 모델만 후보로 삼는다 (이종 팬아웃 시 패밀리별 1개씩). */
  modelFamily?: string;
  /** 해당 패밀리를 후보에서 제외한다 (교차 패밀리 감사: 작성자 패밀리 제외). */
  excludeFamilies?: string[];
}

// OpenRouter API 일시 장애 시 사용하는 기본 폴백 모델 목록.
// 제공사가 내린 모델은 404로 발견 즉시 런타임에서 제외된다 (markModelUnavailable).
const FALLBACK_FREE_MODELS: FreeModelMeta[] = [
  {
    id: 'xingchen-agi/xing4.0-29b-a4b:free',
    name: 'XingChen: Xing4.0 29B A4B (free)',
    providerName: 'XingChen (TeleAI)',
    created: 1792195200,
    createdDate: '2026-10-16',
    daysAgo: 10,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description:
      'Xing4.0-29B-A4B is an open-weight mixture-of-experts language model from China Telecom AI team (TeleAI). It has 29B total parameters with 4B active per token.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: null,
    intelligenceTier: '다목적 고성능 MoE',
    parametersSummary: '29B (활성 4B)',
    supportedParameters: ['reasoning', 'temperature', 'tools', 'structured_outputs'],
  },
  {
    id: 'nvidia/nemotron-3.5-super-vl:free',
    name: 'NVIDIA: Nemotron 3.5 Super VL (free)',
    providerName: 'NVIDIA',
    created: 1792108800,
    createdDate: '2026-10-15',
    daysAgo: 11,
    contextLength: 1000000,
    contextLengthFormatted: '1M tokens (초대용량)',
    description:
      'NVIDIA Nemotron 3.5 Super VL is an open multimodal MoE model with 12B active parameters out of 120B total. Takes text, images, docs, GUI screenshots, and video.',
    modality: 'text+image+video->text',
    inputModalities: ['text', 'image', 'video'],
    intelligenceIndex: 13.6,
    intelligenceTier: '플래그십 멀티모달 & 1M 윈도우',
    parametersSummary: '120B (활성 12B)',
    supportedParameters: ['reasoning', 'temperature', 'tools', 'structured_outputs'],
  },
  {
    id: 'dots-studio/dots-3-note-preview:free',
    name: 'Dots Studio: Dots3-Note Preview (free)',
    providerName: 'Dots Studio',
    created: 1786752000,
    createdDate: '2026-08-14',
    daysAgo: 73,
    contextLength: 512000,
    contextLengthFormatted: '512K tokens',
    description:
      'Dots3-Note Preview is an open-weight MoE model with 16B active parameters out of 280B total. Suited for long-form reasoning and note summarization.',
    modality: 'text+image->text',
    inputModalities: ['text', 'image'],
    intelligenceIndex: null,
    intelligenceTier: '초대형 280B 추론 MoE',
    parametersSummary: '280B (활성 16B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'liquid/lfm-2.5-2.6b:free',
    name: 'LiquidAI: LFM2.5-2.6B (free)',
    providerName: 'Liquid AI',
    created: 1786492800,
    createdDate: '2026-08-11',
    daysAgo: 76,
    contextLength: 65536,
    contextLengthFormatted: '64K tokens',
    description:
      'LFM2.5-2.6B is a compact reasoning model from Liquid AI. Suited for agent workflows, data extraction, and fast RAG.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: null,
    codingIndex: 7.7,
    reasoningMandatory: true,
    intelligenceTier: '초경량 초고속 추론',
    parametersSummary: '2.6B',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3.5-lightning:free',
    name: 'NVIDIA: Nemotron 3.5 Lightning (free)',
    providerName: 'NVIDIA',
    created: 1786492800,
    createdDate: '2026-08-11',
    daysAgo: 76,
    contextLength: 1000000,
    contextLengthFormatted: '1M tokens (초대용량)',
    description:
      'NVIDIA Nemotron 3.5 Lightning is an open MoE model with 3B active parameters out of 30B total, designed for high-throughput agentic workloads.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: 5.5,
    codingIndex: 26.8,
    agenticIndex: 3.5,
    intelligenceTier: '초고속 에이전트 MoE',
    parametersSummary: '30B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'thinkingmachines/inkling-small:free',
    name: 'Thinking Machines: Inkling Small (free)',
    providerName: 'Thinking Machines Lab',
    created: 1785456000,
    createdDate: '2026-07-30',
    daysAgo: 88,
    contextLength: 1048576,
    contextLengthFormatted: '1M tokens',
    description:
      'Inkling Small is an open multimodal MoE model with 12B active parameters out of 276B total. High-efficiency reasoning and tool usage.',
    modality: 'text+image+audio->text',
    inputModalities: ['text', 'image', 'audio'],
    intelligenceIndex: 12.9,
    codingIndex: 52.9,
    agenticIndex: 23.5,
    supportedEfforts: ['max', 'high', 'medium', 'low', 'minimal', 'none'],
    defaultEffort: 'high',
    intelligenceTier: '멀티모달 276B MoE',
    parametersSummary: '276B (활성 12B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
  {
    id: 'poolside/laguna-s-2.1:free',
    name: 'Poolside: Laguna S 2.1 (free)',
    providerName: 'Poolside',
    created: 1784678400,
    createdDate: '2026-07-21',
    daysAgo: 97,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description:
      'Laguna S 2.1 is a top-tier coding agent model with 118B total parameters and 8B active parameters, scoring 70.2% on Terminal-Bench.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: null,
    intelligenceTier: '최상위 코딩 에이전트 118B',
    parametersSummary: '118B (활성 8B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'thinkingmachines/inkling:free',
    name: 'Thinking Machines: Inkling (free)',
    providerName: 'Thinking Machines Lab',
    created: 1784332800,
    createdDate: '2026-07-17',
    daysAgo: 101,
    contextLength: 1048576,
    contextLengthFormatted: '1M tokens',
    description:
      'Inkling is a mammoth 975B MoE model (41B active) designed for general-purpose frontier reasoning, coding, and tool-use.',
    modality: 'text+image+audio->text',
    inputModalities: ['text', 'image', 'audio'],
    intelligenceIndex: 12.5,
    codingIndex: 52.1,
    agenticIndex: 22.5,
    supportedEfforts: ['max', 'high', 'medium', 'low', 'minimal', 'none'],
    defaultEffort: 'high',
    intelligenceTier: '플래그십 거대 975B MoE',
    parametersSummary: '975B (활성 41B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
  {
    id: 'poolside/laguna-xs-2.1:free',
    name: 'Poolside: Laguna XS 2.1 (free)',
    providerName: 'Poolside',
    created: 1783036800,
    createdDate: '2026-07-02',
    daysAgo: 116,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description:
      'Laguna XS 2.1 is an efficient 33B-A3B coding model optimized for fast interactive software engineering.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: null,
    intelligenceTier: '경량 고속 코딩 MoE',
    parametersSummary: '33B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'cohere/north-mini-code:free',
    name: 'Cohere: North Mini Code (free)',
    providerName: 'Cohere',
    created: 1781740800,
    createdDate: '2026-06-17',
    daysAgo: 131,
    contextLength: 256000,
    contextLengthFormatted: '256K tokens',
    description:
      "North Mini Code is Cohere's first agentic coding model. Sparse MoE with 30B total and 3B active parameters.",
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: 9.9,
    codingIndex: 36.5,
    agenticIndex: 1.1,
    intelligenceTier: 'Cohere 코딩 에이전트',
    parametersSummary: '30B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3.5-content-safety:free',
    name: 'NVIDIA: Nemotron 3.5 Content Safety (free)',
    providerName: 'NVIDIA',
    created: 1780617600,
    createdDate: '2026-06-04',
    daysAgo: 144,
    contextLength: 128000,
    contextLengthFormatted: '128K tokens',
    description:
      'NVIDIA Nemotron 3.5 Content Safety is a compact 4B-parameter multimodal guardrail model fine-tuned from Gemma-3-4B.',
    modality: 'text+image->text',
    inputModalities: ['text', 'image'],
    intelligenceIndex: null,
    intelligenceTier: '안전성 검증 & 필터링',
    parametersSummary: '4B',
    supportedParameters: ['reasoning', 'temperature'],
  },
  {
    id: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'NVIDIA: Nemotron 3 Ultra (free)',
    providerName: 'NVIDIA',
    created: 1780588800,
    createdDate: '2026-06-04',
    daysAgo: 144,
    contextLength: 1000000,
    contextLengthFormatted: '1M tokens (초대용량)',
    description:
      'NVIDIA Nemotron 3 Ultra is an open frontier reasoning model with 55B active out of 550B total parameters (Transformer-Mamba MoE).',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: 22.9,
    codingIndex: 49.3,
    agenticIndex: 20.1,
    supportedEfforts: ['high', 'medium', 'none'],
    defaultEffort: 'high',
    intelligenceTier: '플래그십 550B 프론티어 추론',
    parametersSummary: '550B (활성 55B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    name: 'NVIDIA: Nemotron 3 Nano Omni (free)',
    providerName: 'NVIDIA',
    created: 1777420800,
    createdDate: '2026-04-28',
    daysAgo: 181,
    contextLength: 256000,
    contextLengthFormatted: '256K tokens',
    description:
      'Nemotron 3 Nano Omni is a 30B-A3B open multimodal perception and reasoning model for text, images, video, and audio.',
    modality: 'text+image+audio+video->text',
    inputModalities: ['text', 'image', 'audio', 'video'],
    intelligenceIndex: 10.3,
    codingIndex: 13.8,
    intelligenceTier: '옴니 멀티모달 추론',
    parametersSummary: '30B (활성 3B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'google/gemma-4-26b-a4b-it:free',
    name: 'Google: Gemma 4 26B A4B (free)',
    providerName: 'Google DeepMind',
    created: 1775260800,
    createdDate: '2026-04-03',
    daysAgo: 206,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description:
      'Gemma 4 26B A4B IT is Google DeepMind instruction-tuned MoE. 25.2B total, 3.8B active per token delivering near-31B dense quality.',
    modality: 'text+image+video->text',
    inputModalities: ['text', 'image', 'video'],
    intelligenceIndex: 16.7,
    codingIndex: 39.3,
    agenticIndex: 2.9,
    intelligenceTier: 'Google 경량 고성능 MoE',
    parametersSummary: '25.2B (활성 3.8B)',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'google/gemma-4-31b-it:free',
    name: 'Google: Gemma 4 31B (free)',
    providerName: 'Google DeepMind',
    created: 1775174400,
    createdDate: '2026-04-02',
    daysAgo: 207,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description:
      "Gemma 4 31B Instruct is Google DeepMind's dense multimodal model with 256K context, configurable thinking/reasoning mode.",
    modality: 'text+image+video->text',
    inputModalities: ['text', 'image', 'video'],
    intelligenceIndex: 14.7,
    codingIndex: 43.4,
    agenticIndex: 4.2,
    intelligenceTier: 'Google 31B Dense 종합 지능',
    parametersSummary: '30.7B Dense',
    supportedParameters: ['reasoning', 'temperature', 'tools'],
  },
  {
    id: 'nvidia/nemotron-3-super-120b-a12b:free',
    name: 'NVIDIA: Nemotron 3 Super (free)',
    providerName: 'NVIDIA',
    created: 1773273600,
    createdDate: '2026-03-11',
    daysAgo: 229,
    contextLength: 262144,
    contextLengthFormatted: '256K tokens',
    description:
      'NVIDIA Nemotron 3 Super is a 120B hybrid MoE model (12B active), built on hybrid Mamba-Transformer architecture.',
    modality: 'text->text',
    inputModalities: ['text'],
    intelligenceIndex: 12.8,
    codingIndex: 37.7,
    agenticIndex: 1.7,
    supportedEfforts: ['medium', 'low', 'none'],
    defaultEffort: 'medium',
    intelligenceTier: '하이브리드 Mamba-MoE 120B',
    parametersSummary: '120B (활성 12B)',
    supportedParameters: ['reasoning', 'reasoning_effort', 'temperature', 'tools'],
  },
];

// 이미지 생성 모델 시드는 두지 않는다. OpenRouter 무료 이미지 모델이 카탈로그에서 사라져
// 자동 선택할 기본 모델이 없고, /v1/images 껍데기는 model을 명시한 경우에만 업스트림으로 넘긴다.

// OpenCode Console 무료 채팅 모델. 키 유무와 무관하게 항상 노출한다 (Gemini 시드와 같은 정책) —
// DB에 opencode 키가 없거나 브릿지가 닿지 않으면 명시 요청이 소진 에러로 끝날 뿐, 목록은 클라이언트 발견을 위해 유지한다.
// 1순위 출처는 Zen 실시간 카탈로그(fetchOpenCodeLiveModels)이고, 아래 시드는 조회 실패 시 폴백이다.
// 시드는 Zen 스냅샷(2026-12 기준)이며 실시간 목록과 다르면 실시간이 이긴다.
// 예전에는 전부 text->text로 하드코딩해 하이브리드 모델이 "텍스트 전용"으로
// 표시되고 비전 모델 셀렉터에서 제외되는 문제가 있었다.
const OPENCODE_DOCS_URL = 'https://opencode.ai/docs/models/';
const ZEN_MODELS_URL = 'https://opencode.ai/zen/v1/models';
const ORCAROUTER_MODELS_URL = 'https://www.orcarouter.ai/api/v1/models';
const KILO_MODELS_URL = 'https://api.kilo.ai/api/gateway/models';
const VAAYA_MODELS_URL = 'https://vaaya.ai/api/llm/v1/models';
// SandBase 목록은 인증이 필요하고 type=llm 기본값이 언어 모델만 돌려준다 (문서 계약).
const SANDBASE_MODELS_URL = 'https://api.sandbase.ai/v1/models?type=llm';
const TOKENHARBOR_MODELS_URL = 'https://tokenharbor.ai/v1/models';
const MOONMATH_MODELS_URL = 'https://zro.moonmath.ai/v1/models';
const NAGA_MODELS_URL = 'https://api.naga.ac/v1/models';
const XKIRO_MODELS_URL = 'https://api.xkiro.com/v1/models';
const OPENCODE_FREE_MODEL_SEEDS: ReadonlyArray<{
  id: string;
  name: string;
  createdDate: string;
  contextLength: number;
  description: string;
  inputModalities: string[];
  supportsReasoning: boolean;
  supportsTools: boolean;
  supportsStructuredOutput?: boolean;
  supportedEfforts?: string[];
  reasoningToggle?: boolean;
}> = [
  {
    id: 'big-pickle',
    name: 'Big Pickle',
    createdDate: '2025-10-17',
    contextLength: 200000,
    description:
      'Reasoning model for deliberate analysis, multi-step problem solving, and tool use',
    inputModalities: ['text'],
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: true,
  },
  {
    id: 'mimo-v2.6-flash-free',
    name: 'MiMo-V2.6-Flash Free',
    createdDate: '2026-09-22',
    contextLength: 200000,
    description: 'MiMo Flash model for multimodal coding agents and long-context automation',
    inputModalities: ['text', 'image', 'audio', 'video'],
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'deepseek-v4.1-flash-free',
    name: 'DeepSeek V4.1 Flash 1214 Free',
    createdDate: '2026-10-17',
    contextLength: 200000,
    description:
      'October 17 update of DeepSeek V4.1 Flash with improved reasoning, coding, agentic tasks, and visual understanding',
    inputModalities: ['text', 'image'],
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: true,
    supportedEfforts: ['low', 'high', 'max'],
    reasoningToggle: true,
  },
  {
    id: 'iceman-free',
    name: 'Iceman Free',
    createdDate: '2026-11-06',
    contextLength: 262144,
    description: 'Stealth model, free for a limited time',
    inputModalities: ['text'],
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'muse-ember-1.1-free',
    name: 'Muse Ember 1.1 Free',
    createdDate: '2026-12-08',
    contextLength: 1048576,
    description:
      "Muse Ember 1.1 is Meta's efficient reasoning model for agent work, free for a limited time",
    inputModalities: ['text', 'image', 'video'],
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: true,
    supportedEfforts: ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
  },
  {
    id: 'subq-savant-1.4-free',
    name: 'SubQ Savant 1.4 Free',
    createdDate: '2026-12-04',
    contextLength: 4194304,
    description:
      "Subquadratic's long-context reasoning model that reads up to 4M tokens in one request, with tool calling, structured outputs, and image and PDF input",
    inputModalities: ['text', 'image'],
    supportsReasoning: true,
    supportsTools: true,
    supportsStructuredOutput: true,
    supportedEfforts: ['low', 'high', 'max'],
  },
  {
    id: 'flint-v1.1-free',
    name: 'Flint 1.1 Free',
    createdDate: '2026-12-02',
    contextLength: 262144,
    description:
      "Recursive's mixture-of-experts coding model, tuned for harness support and tool calling, free for a limited time",
    inputModalities: ['text'],
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'nemotron-3.5-super-vl-free',
    name: 'Nemotron 3.5 Super VL Free',
    createdDate: '2026-10-15',
    contextLength: 1048576,
    description:
      'NVIDIA vision-language reasoning model for text, image, and video understanding and agentic tool use',
    inputModalities: ['text', 'image'],
    supportsReasoning: true,
    supportsTools: true,
    supportedEfforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'],
  },
  {
    id: 'nemotron-3.5-lightning-free',
    name: 'Nemotron 3.5 Lightning Free',
    createdDate: '2026-08-11',
    contextLength: 262144,
    description: 'Fast NVIDIA Nemotron MoE for reliable agentic tasks across enterprise workloads',
    inputModalities: ['text'],
    supportsReasoning: true,
    supportsTools: true,
  },
  {
    id: 'hy4-flash-free',
    name: 'Hy4 flash Free',
    createdDate: '2026-11-16',
    contextLength: 1048576,
    description:
      "Tencent's lower-cost Hy4 tier for everyday agent and productivity tasks, with image understanding and a 1M-token context window.",
    inputModalities: ['text', 'image'],
    supportsReasoning: true,
    supportsTools: true,
    supportedEfforts: ['none', 'high'],
  },
];

function buildOpenCodeFreeModels(now: number): FreeModelMeta[] {
  return OPENCODE_FREE_MODEL_SEEDS.map((seed) => {
    const created = Math.floor(new Date(`${seed.createdDate}T00:00:00Z`).getTime() / 1000);
    return {
      id: `opencode/${seed.id}`,
      name: `OpenCode: ${seed.name}`,
      providerName: 'OpenCode',
      created,
      createdDate: seed.createdDate,
      daysAgo: Math.max(0, Math.floor((now - created * 1000) / (24 * 60 * 60 * 1000))),
      contextLength: seed.contextLength,
      contextLengthFormatted:
        seed.contextLength >= 1000000
          ? `${Math.round(seed.contextLength / 1000000)}M tokens`
          : `${Math.round(seed.contextLength / 1000)}K tokens`,
      description: seed.description,
      modality: `${seed.inputModalities.join('+')}->text`,
      inputModalities: seed.inputModalities,
      outputModalities: ['text'],
      dataPolicy: {
        // OpenCode는 공개 정책 메타가 일관되게 제공되지 않아 안전 우선으로 학습 사용 가능(true)로 간주한다.
        training: true,
      },
      supportsReasoning: seed.supportsReasoning,
      supportsTools: seed.supportsTools,
      supportsStructuredOutput: seed.supportsStructuredOutput,
      supportedEfforts: seed.supportedEfforts,
      reasoningToggle: seed.reasoningToggle,
      docsUrl: OPENCODE_DOCS_URL,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      intelligenceTier: 'OpenCode 무료',
      parametersSummary: seed.name,
      supportedParameters: [],
    };
  });
}

function zenRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function zenStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** 'image/png' 같은 MIME 표기를 UI 모달리티 카테고리로 정규화한다 (ProviderModelCatalog와 동일 규칙). */
function normalizeZenModality(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (value.startsWith('image')) return 'image';
  if (value.startsWith('audio')) return 'audio';
  if (value.startsWith('video')) return 'video';
  if (value.includes('file')) return 'file';
  return value;
}

/**
 * Zen 실시간 카탈로그(GET /zen/v1/models)를 공개 카탈로그용 메타로 변환한다.
 * 필터는 관리 UI 테스트 목록(ProviderModelCatalog.listZen)과 동일하다:
 * chat 타입 + 텍스트 출력 + 비용 0. 테스트 화면과 /v1/models가 같은 최신 목록을 보도록 맞춘다.
 */
function buildOpenCodeLiveModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    const zenId = typeof m.id === 'string' ? m.id : '';
    if (!zenId || m.type !== 'chat') continue;
    const modalities = zenRecord(m.modalities);
    const outputs = [...new Set(zenStringArray(modalities.output).map(normalizeZenModality))];
    if (!outputs.includes('text')) continue;
    const cost = zenRecord(zenRecord(m.cost).text);
    if (!(zenRecord(cost.input).price === 0 && zenRecord(cost.output).price === 0)) continue;

    const inputs = [...new Set(zenStringArray(modalities.input).map(normalizeZenModality))];
    const capabilities = zenRecord(m.capabilities);
    const reasoning = zenRecord(capabilities.reasoning);
    const efforts = zenStringArray(reasoning.effort);
    const contextLength =
      typeof zenRecord(m.limit).context === 'number' ? (zenRecord(m.limit).context as number) : 0;
    const releaseDate = typeof m.release_date === 'string' ? m.release_date : '';
    const createdDate = /^\d{4}-\d{2}-\d{2}$/.test(releaseDate)
      ? releaseDate
      : new Date(now).toISOString().split('T')[0];
    const created = Math.floor(new Date(`${createdDate}T00:00:00Z`).getTime() / 1000);
    const name = typeof m.name === 'string' && m.name ? m.name : zenId;

    models.push({
      id: `opencode/${zenId}`,
      name: `OpenCode: ${name}`,
      providerName: 'OpenCode',
      created,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - created * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : `${Math.round(contextLength / 1000)}K tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality: `${inputs.join('+')}->text`,
      inputModalities: inputs.length > 0 ? inputs : ['text'],
      outputModalities: ['text'],
      dataPolicy: { training: true },
      supportsReasoning: reasoning.supported === true || efforts.length > 0,
      supportsTools: zenRecord(capabilities.tools).supported === true,
      supportsStructuredOutput: capabilities.structured_output === true,
      supportedEfforts: efforts.length > 0 ? efforts : undefined,
      docsUrl: OPENCODE_DOCS_URL,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      intelligenceTier: 'OpenCode 무료',
      parametersSummary: name,
      supportedParameters: [],
    });
  }
  return models;
}

/**
 * OrcaRouter 무료 모델 판정. 관리 UI 테스트 목록(ProviderModelCatalog.listOrcaRouter)과
 * 공개 카탈로그(/v1/models)가 같은 기준을 써야 해서 여기서 공유한다.
 * 토큰 가격(prompt/completion)뿐 아니라 건당 요금(request)도 0이어야 무료다 —
 * Nano Banana 같은 이미지 모델은 토큰이 0이어도 건당 요금이 붙는다.
 * 라우팅형 모델은 pricing이 -1 센티널(요금이 라우팅 시점 결정)이라 전부 제외한다 —
 * fusion/pod 등 유료 라우팅 모델이 섞여 있고, 과거 예외로 뒀던 orcarouter/free도
 * 무료 allowance 소진 시 402로 실패해 무료 목록에서 제거했다.
 */
export function isFreeOrcaRouterModel(_id: string, pricing: Record<string, unknown>): boolean {
  return (
    Number(pricing.prompt ?? Number.NaN) === 0 &&
    Number(pricing.completion ?? Number.NaN) === 0 &&
    Number(pricing.request ?? 0) === 0
  );
}

/**
 * OrcaRouter 공개 카탈로그(GET /api/v1/models)를 공개 카탈로그용 메타로 변환한다.
 * id는 업스트림 그대로 둔다(OpenRouter 호환 id라 통합 슬롯 풀이 그대로 전달한다).
 * 출처 구분은 ModelService.orcarouterFreeIds에 따로 기록한다.
 */
function buildOrcaRouterFreeModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    if (!isFreeOrcaRouterModel(id, zenRecord(m.pricing))) continue;
    const arch = zenRecord(m.architecture);
    const inputs = [...new Set(zenStringArray(arch.input_modalities).map(normalizeZenModality))];
    const outputs = [...new Set(zenStringArray(arch.output_modalities).map(normalizeZenModality))];
    const supported = zenStringArray(m.supported_parameters);
    const topProvider = zenRecord(m.top_provider);
    const contextLength =
      typeof m.context_length === 'number'
        ? m.context_length
        : typeof topProvider.context_length === 'number'
          ? topProvider.context_length
          : 0;
    const createdSec =
      typeof m.created === 'number' && m.created > 0
        ? Math.floor(m.created)
        : Math.floor(now / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name = typeof m.name === 'string' && m.name ? m.name : id;

    models.push({
      id,
      name,
      providerName: 'OrcaRouter',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : `${Math.round(contextLength / 1000)}K tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality:
        typeof arch.modality === 'string' && arch.modality
          ? arch.modality
          : `${inputs.join('+') || 'text'}->${outputs.join('+') || 'text'}`,
      inputModalities: inputs.length > 0 ? inputs : ['text'],
      outputModalities: outputs.length > 0 ? outputs : ['text'],
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: supported.includes('reasoning') || supported.includes('reasoning_effort'),
      supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
      supportsStructuredOutput:
        supported.includes('structured_outputs') || supported.includes('response_format'),
      intelligenceTier: 'OrcaRouter 무료',
      parametersSummary: name,
      supportedParameters: supported,
    });
  }
  return models;
}

/**
 * Kilo 무료 모델 판정. 관리 UI 테스트 목록(ProviderModelCatalog.listKilo)과
 * 공개 카탈로그(/v1/models)가 같은 기준을 써야 해서 여기서 공유한다.
 * 카탈로그의 isFree 플래그가 권위 있는 기준이다 — pricing이 0으로 기재돼도
 * isFree=false인 변형은 호출 시 크레딧 잔액을 요구한다.
 */
export function isFreeKiloModel(row: Record<string, unknown>): boolean {
  const pricing = zenRecord(row.pricing);
  return (
    row.isFree === true &&
    String(pricing.prompt ?? '') === '0' &&
    String(pricing.completion ?? '') === '0'
  );
}

/**
 * Kilo 공개 카탈로그(GET /api/gateway/models)를 공개 카탈로그용 메타로 변환한다.
 * Kilo 전용 무료 모델(upstage/solar-mini-4-5-free 등 -free 접미사)은 OpenRouter
 * 카탈로그에 :free 변형이 없어 /v1/models에서 빠져 있었고, 여기서 합쳐 노출한다.
 * id는 업스트림 그대로 둔다. 출처 구분은 ModelService.kiloFreeIds에 따로 기록한다.
 */
function buildKiloFreeModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    if (!isFreeKiloModel(m)) continue;
    const arch = zenRecord(m.architecture);
    const inputs = [...new Set(zenStringArray(arch.input_modalities).map(normalizeZenModality))];
    const outputs = [...new Set(zenStringArray(arch.output_modalities).map(normalizeZenModality))];
    if (!outputs.includes('text')) continue;
    const supported = zenStringArray(m.supported_parameters);
    const topProvider = zenRecord(m.top_provider);
    const contextLength =
      typeof m.context_length === 'number'
        ? m.context_length
        : typeof topProvider.context_length === 'number'
          ? topProvider.context_length
          : 0;
    const createdSec =
      typeof m.created === 'number' && m.created > 0
        ? Math.floor(m.created)
        : Math.floor(now / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name = typeof m.name === 'string' && m.name ? m.name : id;
    const reasoning = zenRecord(m.reasoning);
    const efforts = zenStringArray(reasoning.supported_efforts);

    models.push({
      id,
      name,
      providerName: 'Kilo',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : `${Math.round(contextLength / 1000)}K tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality:
        typeof arch.modality === 'string' && arch.modality
          ? arch.modality
          : `${inputs.join('+') || 'text'}->${outputs.join('+') || 'text'}`,
      inputModalities: inputs.length > 0 ? inputs : ['text'],
      outputModalities: outputs.length > 0 ? outputs : ['text'],
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: efforts.length > 0 || supported.includes('reasoning'),
      supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
      supportsStructuredOutput:
        supported.includes('structured_outputs') || supported.includes('response_format'),
      supportedEfforts: efforts.length > 0 ? efforts : undefined,
      defaultEffort:
        typeof reasoning.default_effort === 'string' ? reasoning.default_effort : undefined,
      intelligenceTier: 'Kilo 무료',
      parametersSummary: name,
      supportedParameters: supported,
    });
  }
  return models;
}

/**
 * Vaaya 무료 모델 판정. 관리 UI 테스트 목록(ProviderModelCatalog.listVaaya)과
 * 공개 카탈로그(/v1/models)가 같은 기준을 써야 해서 여기서 공유한다.
 * Vaaya는 선불 지갑에서 토큰당 과금하는 제공사라 유료 모델(티어 별칭 포함)은
 * 카탈로그에 올리지 않는다 — 판정은 id 기준이다:
 * `vaaya/free`(일 200,000 토큰 무료 라우터)와 `:free` 접미사 모델만 무료다.
 * pricing이 함께 실려 오면 0이 아닌 요금이 있는 행은 무료로 보지 않는다.
 */
export function isFreeVaayaModel(id: string, pricing?: Record<string, unknown>): boolean {
  const trimmed = id.trim();
  if (!trimmed) return false;
  if (pricing) {
    const prompt = Number(pricing.prompt ?? Number.NaN);
    const completion = Number(pricing.completion ?? Number.NaN);
    if (
      (Number.isFinite(prompt) && prompt !== 0) ||
      (Number.isFinite(completion) && completion !== 0)
    ) {
      return false;
    }
  }
  return trimmed === 'vaaya/free' || trimmed.endsWith(':free');
}

/**
 * Vaaya 공개 목록에는 모달리티 메타가 없어 알려진 특수 모델만 출력 종류를 찍는다.
 * hexgrad/kokoro-82m:free는 음성 합성, openai/whisper-large-v3-turbo:free는 전사 전용이다.
 * 그 외 모델은 호출부가 텍스트 채팅으로 취급한다 (architecture가 실려 오면 그쪽이 우선).
 */
export function vaayaSpecialOutput(
  id: string
): { inputModalities: string[]; outputModalities: string[] } | null {
  if (id === 'hexgrad/kokoro-82m:free') {
    return { inputModalities: ['text'], outputModalities: ['speech'] };
  }
  if (id === 'openai/whisper-large-v3-turbo:free') {
    return { inputModalities: ['audio'], outputModalities: ['transcription'] };
  }
  return null;
}

/**
 * Vaaya 공개 카탈로그(GET /api/llm/v1/models)를 공개 카탈로그용 메타로 변환한다.
 * Vaaya 목록은 id/created/owned_by만 내려주므로 메타가 없으면 보수적으로
 * 텍스트 채팅(text->text)으로 취급하고, architecture가 있으면 그 값을 쓴다.
 * id는 업스트림 그대로 둔다. 출처 구분은 ModelService.vaayaFreeIds에 따로 기록한다.
 */
function buildVaayaFreeModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    const pricing = 'pricing' in m ? zenRecord(m.pricing) : undefined;
    if (!isFreeVaayaModel(id, pricing)) continue;
    const arch = zenRecord(m.architecture);
    const special = vaayaSpecialOutput(id);
    const inputs = [...new Set(zenStringArray(arch.input_modalities).map(normalizeZenModality))];
    const outputs = [...new Set(zenStringArray(arch.output_modalities).map(normalizeZenModality))];
    const inputModalities = inputs.length > 0 ? inputs : (special?.inputModalities ?? ['text']);
    const outputModalities = outputs.length > 0 ? outputs : (special?.outputModalities ?? ['text']);
    const supported = zenStringArray(m.supported_parameters);
    const topProvider = zenRecord(m.top_provider);
    const contextLength =
      typeof m.context_length === 'number'
        ? m.context_length
        : typeof topProvider.context_length === 'number'
          ? topProvider.context_length
          : 0;
    const createdSec =
      typeof m.created === 'number' && m.created > 0
        ? Math.floor(m.created)
        : Math.floor(now / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name =
      typeof m.name === 'string' && m.name ? m.name : id === 'vaaya/free' ? 'Vaaya Free' : id;
    const description =
      typeof m.description === 'string' && m.description
        ? m.description
        : id === 'vaaya/free'
          ? 'Vaaya free router over open-weight models (GPT-OSS, DeepSeek V4 Flash, Gemma 4). Free up to 200,000 tokens a day.'
          : '';

    models.push({
      id,
      name,
      providerName: 'Vaaya',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : `${Math.round(contextLength / 1000)}K tokens`,
      description,
      modality:
        typeof arch.modality === 'string' && arch.modality
          ? arch.modality
          : `${inputModalities.join('+')}->${outputModalities.join('+')}`,
      inputModalities,
      outputModalities,
      isSpeechGenerationModel: outputModalities.includes('speech') ? true : undefined,
      isTranscriptionModel: outputModalities.includes('transcription') ? true : undefined,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: supported.includes('reasoning') || supported.includes('reasoning_effort'),
      supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
      supportsStructuredOutput:
        supported.includes('structured_outputs') || supported.includes('response_format'),
      intelligenceTier: 'Vaaya 무료',
      parametersSummary: name,
      supportedParameters: supported,
    });
  }
  return models;
}

/**
 * SandBase 모델 id 정규화. 게이트웨이 카탈로그/직통 판정은 업스트림 원본 id
 * (예: `deepseek/deepseek-v4-flash`)를 쓰지만, 명시 요청에서 `sandbase/` 접두를
 * 붙인 경우도 같은 모델로 취급할 수 있게 접두를 벗긴다.
 */
export function toSandbaseUpstreamModelId(modelId: string): string {
  const trimmed = modelId.trim();
  return trimmed.startsWith('sandbase/') ? trimmed.slice('sandbase/'.length) : trimmed;
}

/**
 * SandBase 무료 모델 판정. 관리 UI 테스트 목록(ProviderModelCatalog.listSandbase)과
 * 공개 카탈로그(/v1/models)가 같은 기준을 써야 해서 여기서 공유한다.
 * 목록 응답은 id/created/owned_by만 내려주므로 무료 신호는 id의 `:free` 접미사뿐이다.
 * 유료 모델은 카탈로그에 올리지 않는다 — 테스트 클릭만으로 지갑 잔액/일 100콜 무료
 * 쿼터가 과금되는 것을 막기 위함이다(Vaaya와 동일 정책). 이름으로 직접 지정하거나
 * `sandbase/` 접두를 붙인 명시 요청은 카탈로그 밖이어도 ProxyService가 직통한다.
 * pricing이 함께 실려 오면 0이 아닌 요금이 있는 행은 무료로 보지 않는다.
 */
export function isFreeSandbaseModel(id: string, pricing?: Record<string, unknown>): boolean {
  const trimmed = id.trim();
  if (!trimmed) return false;
  if (pricing) {
    const prompt = Number(pricing.prompt ?? Number.NaN);
    const completion = Number(pricing.completion ?? Number.NaN);
    if (
      (Number.isFinite(prompt) && prompt !== 0) ||
      (Number.isFinite(completion) && completion !== 0)
    ) {
      return false;
    }
  }
  return trimmed.endsWith(':free');
}

/**
 * SandBase 무료 언어 모델 카탈로그(GET /v1/models?type=llm)를 공개 카탈로그용 메타로 변환한다.
 * 목록 응답은 id/object/created/owned_by만 내려주므로 메타가 없으면 보수적으로
 * 텍스트 채팅(text->text)으로 취급하고, architecture가 있으면 그 값을 쓴다.
 * 무료 여부는 isFreeSandbaseModel(`:free` 접미사) 기준이며 유료 모델은 합치지 않는다.
 * 자동 선택에서도 제외한다 (명시 선택 전용).
 * id는 업스트림 그대로 둔다. 출처 구분은 ModelService.sandbaseIds에 따로 기록한다.
 */
function buildSandbaseModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    // 유료 모델은 카탈로그에 올리지 않는다 (무료 판정은 isFreeSandbaseModel과 공유).
    const pricing = 'pricing' in m ? zenRecord(m.pricing) : undefined;
    if (!isFreeSandbaseModel(id, pricing)) continue;
    const arch = zenRecord(m.architecture);
    const inputs = [...new Set(zenStringArray(arch.input_modalities).map(normalizeZenModality))];
    const outputs = [...new Set(zenStringArray(arch.output_modalities).map(normalizeZenModality))];
    // architecture가 실려 왔는데 텍스트 출력이 아니면 채팅 모델이 아니다 (이미지/비디오 등).
    if (outputs.length > 0 && !outputs.includes('text')) continue;
    const supported = zenStringArray(m.supported_parameters);
    const hasSupported = 'supported_parameters' in m;
    const topProvider = zenRecord(m.top_provider);
    const contextLength =
      typeof m.context_length === 'number'
        ? m.context_length
        : typeof topProvider.context_length === 'number'
          ? topProvider.context_length
          : 0;
    const createdSec =
      typeof m.created === 'number' && m.created > 0
        ? Math.floor(m.created)
        : Math.floor(now / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name = typeof m.name === 'string' && m.name ? m.name : id;
    const inputModalities = inputs.length > 0 ? inputs : ['text'];
    const outputModalities = outputs.length > 0 ? outputs : ['text'];

    models.push({
      id,
      name,
      providerName: 'SandBase',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : contextLength >= 1000
            ? `${Math.round(contextLength / 1000)}K tokens`
            : `${contextLength} tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality:
        typeof arch.modality === 'string' && arch.modality
          ? arch.modality
          : `${inputModalities.join('+')}->${outputModalities.join('+')}`,
      inputModalities,
      outputModalities,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: hasSupported
        ? supported.includes('reasoning') || supported.includes('reasoning_effort')
        : undefined,
      supportsTools: hasSupported
        ? supported.includes('tools') || supported.includes('tool_choice')
        : undefined,
      supportsStructuredOutput: hasSupported
        ? supported.includes('structured_outputs') || supported.includes('response_format')
        : undefined,
      intelligenceTier: 'SandBase 무료 (명시 선택)',
      parametersSummary: name,
      supportedParameters: supported,
    });
  }
  return models;
}

/**
 * TokenHarbor 모델 id 정규화. 명시 요청에서 `tokenharbor/` 접두를 붙인 경우
 * 업스트림 원본 id로 벗겨 호출한다 (SandBase와 동일 규칙).
 */
export function toTokenharborUpstreamModelId(modelId: string): string {
  const trimmed = modelId.trim();
  return trimmed.startsWith('tokenharbor/') ? trimmed.slice('tokenharbor/'.length) : trimmed;
}

/**
 * TokenHarbor 무료 모델 판정. 관리 UI 테스트 목록(ProviderModelCatalog.listTokenharbor)과
 * 공개 카탈로그(/v1/models)가 같은 기준을 써야 해서 여기서 공유한다.
 * 웹 카탈로그 행에는 isFree 플래그와 priceIn/priceOut(1M 토큰당 USD)가 실려 있고,
 * API 행 형태에 따라 id만 올 수도 있어 신호를 단계적으로 본다:
 * 가격이 실려 있으면 0 초과 요금이 있는 행은 무료가 아니고, isFree=true이거나
 * 가격이 0이거나 id가 `:free` 접미사면 무료다. 유료 모델은 카탈로그에 올리지 않는다
 * (테스트 클릭 과금 방지). `tokenharbor/` 접두 명시 요청은 직통으로 호출된다.
 */
export function isFreeTokenharborModel(row: Record<string, unknown>): boolean {
  const id =
    typeof row.id === 'string' ? row.id : typeof row.surface === 'string' ? row.surface : '';
  if (!id.trim()) return false;
  const pricing = zenRecord(row.pricing);
  const priceIn = Number(row.priceIn ?? pricing.input ?? pricing.prompt ?? Number.NaN);
  const priceOut = Number(row.priceOut ?? pricing.output ?? pricing.completion ?? Number.NaN);
  if (
    (Number.isFinite(priceIn) && priceIn !== 0) ||
    (Number.isFinite(priceOut) && priceOut !== 0)
  ) {
    return false;
  }
  if (row.isFree === true) return true;
  if (Number.isFinite(priceIn) || Number.isFinite(priceOut)) return true;
  return id.trim().endsWith(':free');
}

/**
 * TokenHarbor 카탈로그(GET /v1/models, 인증 필요)를 공개 카탈로그용 메타로 변환한다.
 * 행 형태는 id/surface·label·priceIn/priceOut·isFree·contextWindow·inputModalities를
 * 받을 수 있게 방어적으로 읽는다. 무료 판정은 isFreeTokenharborModel과 공유한다.
 * id는 업스트림 그대로 둔다. 출처 구분은 ModelService.tokenharborIds에 따로 기록한다.
 */
function buildTokenharborFreeModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    if (!isFreeTokenharborModel(m)) continue;
    const id = typeof m.id === 'string' ? m.id : typeof m.surface === 'string' ? m.surface : '';
    if (!id) continue;
    const arch = zenRecord(m.architecture);
    const inputs = [
      ...new Set(
        (zenStringArray(arch.input_modalities).length
          ? zenStringArray(arch.input_modalities)
          : zenStringArray(m.inputModalities)
        ).map(normalizeZenModality)
      ),
    ];
    const outputs = [
      ...new Set(
        (zenStringArray(arch.output_modalities).length
          ? zenStringArray(arch.output_modalities)
          : zenStringArray(m.outputModalities)
        ).map(normalizeZenModality)
      ),
    ];
    if (outputs.length > 0 && !outputs.includes('text')) continue;
    const supported = zenStringArray(m.supported_parameters);
    const hasSupported = 'supported_parameters' in m;
    const topProvider = zenRecord(m.top_provider);
    const contextLength =
      typeof m.contextWindow === 'number'
        ? m.contextWindow
        : typeof m.context_length === 'number'
          ? m.context_length
          : typeof topProvider.context_length === 'number'
            ? topProvider.context_length
            : 0;
    const createdMs =
      typeof m.created === 'number' && m.created > 0
        ? m.created * 1000
        : typeof m.created === 'string' && Number.isFinite(Date.parse(m.created))
          ? Date.parse(m.created)
          : now;
    const createdSec = Math.floor(createdMs / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name =
      typeof m.label === 'string' && m.label
        ? m.label
        : typeof m.name === 'string' && m.name
          ? m.name
          : id;
    const inputModalities = inputs.length > 0 ? inputs : ['text'];
    const outputModalities = outputs.length > 0 ? outputs : ['text'];

    models.push({
      id,
      name,
      providerName: 'TokenHarbor',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : contextLength >= 1000
            ? `${Math.round(contextLength / 1000)}K tokens`
            : `${contextLength} tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality:
        typeof arch.modality === 'string' && arch.modality
          ? arch.modality
          : `${inputModalities.join('+')}->${outputModalities.join('+')}`,
      inputModalities,
      outputModalities,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: hasSupported
        ? supported.includes('reasoning') || supported.includes('reasoning_effort')
        : undefined,
      supportsTools: hasSupported
        ? supported.includes('tools') || supported.includes('tool_choice')
        : undefined,
      supportsStructuredOutput: hasSupported
        ? supported.includes('structured_outputs') || supported.includes('response_format')
        : undefined,
      intelligenceTier: 'TokenHarbor 무료 (명시 선택)',
      parametersSummary: name,
      supportedParameters: supported,
    });
  }
  return models;
}

/** MoonMath(Zro) 모델 id 정규화. `moonmath/` 접두 명시 요청을 업스트림 id로 벗긴다. */
export function toMoonmathUpstreamModelId(modelId: string): string {
  const trimmed = modelId.trim();
  return trimmed.startsWith('moonmath/') ? trimmed.slice('moonmath/'.length) : trimmed;
}

/**
 * MoonMath(Zro) 카탈로그(GET /v1/models, 인증 필요)를 공개 카탈로그용 메타로 변환한다.
 * Zro에는 무료 모델이 없어 전 모델을 노출한다(플랜 예산에서 토큰당 과금). 대신
 * 명시 선택 전용 + 자동 선택 제외로 미지정 요청이 예산을 소진하지 않게 한다.
 * `zro/` 접두 별칭은 같은 모델의 복제 표기라 원본 id가 함께 있을 때 제외한다.
 * 가상 모델 `auto`도 그대로 노출한다. id는 업스트림 그대로 둔다.
 * 출처 구분은 ModelService.moonmathIds에 따로 기록한다.
 */
function buildMoonmathModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const records = rows.map((raw) => zenRecord(raw));
  const allIds = new Set<string>();
  for (const m of records) {
    if (typeof m.id === 'string' && m.id) allIds.add(m.id);
  }
  const models: FreeModelMeta[] = [];
  for (const m of records) {
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    if (id.startsWith('zro/') && allIds.has(id.slice('zro/'.length))) continue;
    const arch = zenRecord(m.architecture);
    const inputs = [...new Set(zenStringArray(arch.input_modalities).map(normalizeZenModality))];
    const outputs = [...new Set(zenStringArray(arch.output_modalities).map(normalizeZenModality))];
    if (outputs.length > 0 && !outputs.includes('text')) continue;
    const supported = zenStringArray(m.supported_parameters);
    const hasSupported = 'supported_parameters' in m;
    const topProvider = zenRecord(m.top_provider);
    const limit = zenRecord(m.limit);
    const contextLength =
      typeof m.context_length === 'number'
        ? m.context_length
        : typeof limit.context === 'number'
          ? limit.context
          : typeof topProvider.context_length === 'number'
            ? topProvider.context_length
            : 0;
    const createdSec =
      typeof m.created === 'number' && m.created > 0
        ? Math.floor(m.created)
        : Math.floor(now / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name = typeof m.name === 'string' && m.name ? m.name : id;
    const inputModalities = inputs.length > 0 ? inputs : ['text'];
    const outputModalities = outputs.length > 0 ? outputs : ['text'];

    models.push({
      id,
      name,
      providerName: 'MoonMath',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : contextLength >= 1000
            ? `${Math.round(contextLength / 1000)}K tokens`
            : `${contextLength} tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality:
        typeof arch.modality === 'string' && arch.modality
          ? arch.modality
          : `${inputModalities.join('+')}->${outputModalities.join('+')}`,
      inputModalities,
      outputModalities,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: hasSupported
        ? supported.includes('reasoning') || supported.includes('reasoning_effort')
        : undefined,
      supportsTools: hasSupported
        ? supported.includes('tools') || supported.includes('tool_choice')
        : undefined,
      supportsStructuredOutput: hasSupported
        ? supported.includes('structured_outputs') || supported.includes('response_format')
        : undefined,
      intelligenceTier: 'MoonMath (명시 선택)',
      parametersSummary: name,
      supportedParameters: supported,
    });
  }
  return models;
}

/** Naga 모델 id 정규화. `naga/` 접두 명시 요청을 업스트림 id로 벗긴다. */
export function toNagaUpstreamModelId(modelId: string): string {
  const trimmed = modelId.trim();
  return trimmed.startsWith('naga/') ? trimmed.slice('naga/'.length) : trimmed;
}

/**
 * Naga 무료 채팅 모델 판정. 관리 UI 테스트 목록(ProviderModelCatalog.listNaga)과
 * 공개 카탈로그(/v1/models)가 같은 기준을 써야 해서 여기서 공유한다.
 * Naga 목록 행은 kinds(primary_operation)와 availability{status}, 미터별 pricing
 * 배열[{meter, price, max_price?}]을 내려준다. 채팅 모델이면서 현재 서빙 중(served)이고
 * 모든 가격 항목이 0인 행만 무료로 본다. 유료 모델은 카탈로그에 올리지 않는다.
 * price가 0이어도 max_price가 붙어 있으면 실제 호출 때 지갑에서 과금될 수 있는
 * 마켓플레이스 모델이라 무료로 보지 않는다 (gemini-2.5-pro 등이 실측 사례).
 */
export function isFreeNagaModel(row: Record<string, unknown>): boolean {
  const id = typeof row.id === 'string' ? row.id : '';
  if (!id.trim()) return false;
  const kinds = zenStringArray(row.kinds);
  const isChat = kinds.includes('chat') || row.primary_operation === 'chat';
  if (!isChat) return false;
  const availability = zenRecord(row.availability);
  if (availability.status !== 'served') return false;
  const pricing = Array.isArray(row.pricing) ? row.pricing : [];
  if (pricing.length === 0) return false;
  return pricing.every((entry) => {
    const record = zenRecord(entry);
    const price = Number(record.price ?? Number.NaN);
    if (!Number.isFinite(price) || price !== 0) return false;
    if (record.max_price === undefined) return true;
    const maxPrice = Number(record.max_price);
    return Number.isFinite(maxPrice) && maxPrice === 0;
  });
}

/**
 * Naga 공개 카탈로그(GET /v1/models)를 공개 카탈로그용 메타로 변환한다.
 * operations의 chat 항목에서 컨텍스트 한도와 파라미터 지원 여부를 읽고,
 * architecture가 있으면 모달리티를 쓴다. 출처 구분은 ModelService.nagaIds에 기록한다.
 */
function buildNagaFreeModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    if (!isFreeNagaModel(m)) continue;
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    const arch = zenRecord(m.architecture);
    const inputs = [...new Set(zenStringArray(arch.input_modalities).map(normalizeZenModality))];
    const outputs = [...new Set(zenStringArray(arch.output_modalities).map(normalizeZenModality))];
    if (outputs.length > 0 && !outputs.includes('text')) continue;
    const operations = Array.isArray(m.operations) ? m.operations : [];
    const chatOp = operations
      .map((op) => zenRecord(op))
      .find((op) => op.operation === 'chat' || op.kind === 'chat');
    const chatLimits = zenRecord(chatOp?.limits);
    const chatParams = zenRecord(chatOp?.parameters);
    const hasParams = chatOp !== undefined && 'parameters' in chatOp;
    const contextLength =
      typeof chatLimits.context_window === 'number'
        ? chatLimits.context_window
        : typeof m.context_length === 'number'
          ? m.context_length
          : 0;
    const createdSec =
      typeof m.created === 'number' && m.created > 0
        ? Math.floor(m.created)
        : Math.floor(now / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name =
      typeof m.display_name === 'string' && m.display_name
        ? m.display_name
        : typeof m.name === 'string' && m.name
          ? m.name
          : id;
    const inputModalities = inputs.length > 0 ? inputs : ['text'];
    const outputModalities = outputs.length > 0 ? outputs : ['text'];
    const paramKeys = Object.keys(chatParams);

    models.push({
      id,
      name,
      providerName: 'Naga',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : contextLength >= 1000
            ? `${Math.round(contextLength / 1000)}K tokens`
            : `${contextLength} tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality:
        typeof arch.modality === 'string' && arch.modality
          ? arch.modality
          : `${inputModalities.join('+')}->${outputModalities.join('+')}`,
      inputModalities,
      outputModalities,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: hasParams
        ? paramKeys.includes('reasoning') || paramKeys.includes('reasoning_effort')
        : undefined,
      supportsTools: hasParams
        ? paramKeys.includes('tools') || paramKeys.includes('tool_choice')
        : undefined,
      supportsStructuredOutput: hasParams
        ? paramKeys.includes('response_format') || paramKeys.includes('structured_outputs')
        : undefined,
      intelligenceTier: 'Naga 무료 (명시 선택)',
      parametersSummary: name,
      supportedParameters: paramKeys,
    });
  }
  return models;
}

/** xKiro 모델 id 정규화. `xkiro/` 접두 명시 요청을 업스트림 id로 벗긴다. */
export function toXkiroUpstreamModelId(modelId: string): string {
  const trimmed = modelId.trim();
  return trimmed.startsWith('xkiro/') ? trimmed.slice('xkiro/'.length) : trimmed;
}

/**
 * xKiro 무료 모델 판정. 관리 UI 테스트 목록(ProviderModelCatalog.listXkiro)과
 * 공개 카탈로그(/v1/models)가 같은 기준을 써야 해서 여기서 공유한다.
 * access_tier가 'free'인 채팅 모델만 무료다. tier가 'free'여도 pricing에
 * 0 초과 요금이 실려 있으면 무료로 보지 않는다.
 */
export function isFreeXkiroModel(row: Record<string, unknown>): boolean {
  const id = typeof row.id === 'string' ? row.id : '';
  if (!id.trim()) return false;
  if (row.modality !== undefined && row.modality !== 'chat') return false;
  if (row.access_tier !== 'free') return false;
  const pricing = zenRecord(row.pricing);
  const input = Number(pricing.input ?? Number.NaN);
  const output = Number(pricing.output ?? Number.NaN);
  if ((Number.isFinite(input) && input !== 0) || (Number.isFinite(output) && output !== 0)) {
    return false;
  }
  return true;
}

/**
 * xKiro 공개 카탈로그(GET /v1/models)를 공개 카탈로그용 메타로 변환한다.
 * capabilities/reasoning_efforts/context_length를 그대로 읽는다. created=1
 * 센티널 행은 현재 시각으로 취급한다. 출처 구분은 ModelService.xkiroIds에 기록한다.
 */
function buildXkiroFreeModels(now: number, rows: unknown[]): FreeModelMeta[] {
  const models: FreeModelMeta[] = [];
  for (const raw of rows) {
    const m = zenRecord(raw);
    if (!isFreeXkiroModel(m)) continue;
    const id = typeof m.id === 'string' ? m.id : '';
    if (!id) continue;
    const capabilities = zenRecord(m.capabilities);
    const hasCapabilities = 'capabilities' in m;
    const reasoningEfforts = zenRecord(m.reasoning_efforts);
    const efforts = zenStringArray(reasoningEfforts.levels);
    const contextLength = typeof m.context_length === 'number' ? m.context_length : 0;
    const createdSec =
      typeof m.created === 'number' && m.created >= 1_000_000_000
        ? Math.floor(m.created)
        : Math.floor(now / 1000);
    const createdDate = new Date(createdSec * 1000).toISOString().split('T')[0];
    const name =
      typeof m.display_name === 'string' && m.display_name
        ? m.display_name
        : typeof m.name === 'string' && m.name
          ? m.name
          : id;

    models.push({
      id,
      name,
      providerName: 'xKiro',
      created: createdSec,
      createdDate,
      daysAgo: Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000))),
      contextLength,
      contextLengthFormatted:
        contextLength >= 1000000
          ? `${Math.round(contextLength / 1000000)}M tokens`
          : contextLength >= 1000
            ? `${Math.round(contextLength / 1000)}K tokens`
            : `${contextLength} tokens`,
      description: typeof m.description === 'string' ? m.description : '',
      modality: 'text->text',
      inputModalities: capabilities.vision === true ? ['text', 'image'] : ['text'],
      outputModalities: ['text'],
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      supportsReasoning: hasCapabilities ? capabilities.reasoning === true : undefined,
      supportsTools: hasCapabilities ? capabilities.tools === true : undefined,
      supportsStructuredOutput: undefined,
      supportedEfforts: efforts.length > 0 ? efforts : undefined,
      defaultEffort:
        typeof reasoningEfforts.default === 'string' ? reasoningEfforts.default : undefined,
      intelligenceTier: 'xKiro 무료 (명시 선택)',
      parametersSummary: name,
      supportedParameters: [],
    });
  }
  return models;
}

// Gemini 직통 모델 시드(GeminiModels 허용 목록). 게이트웨이는 `gemini-` 접두 모델을
// GeminiAdapter로 직통 라우팅하므로 카탈로그에 올려야 OpenCode/VS Code 클라이언트가
// 모델을 발견하고 선택할 수 있다. 자동 모델 선택에서는 제외한다(selectBestModel) —
// 명시 선택 전용으로 두어 무료 티어 쿼터(RPD)를 모델 미지정 요청이 몰래 소진하지 않게 한다.
// 허용 목록은 무료 쿼터가 있는 텍스트 모델만 추린 것이며 ProviderModelCatalog와 공유한다.
const GEMINI_SEED_CREATED_DATE = '2026-06-01';

function buildGeminiFreeModels(now: number): FreeModelMeta[] {
  const created = Math.floor(new Date(`${GEMINI_SEED_CREATED_DATE}T00:00:00Z`).getTime() / 1000);
  return GEMINI_FREE_TEXT_MODELS.map((seed) => {
    const base = {
      id: seed.id,
      name: seed.name,
      providerName: 'Google (Gemini)',
      created,
      createdDate: GEMINI_SEED_CREATED_DATE,
      daysAgo: Math.max(0, Math.floor((now - created * 1000) / (24 * 60 * 60 * 1000))),
      contextLength: seed.contextLength,
      intelligenceIndex: null,
      codingIndex: null,
      agenticIndex: null,
      intelligenceTier: 'Gemini 무료 티어 (명시 선택)',
      parametersSummary: 'Gemini Flash family',
    };
    if (seed.kind === 'speech') {
      return {
        ...base,
        contextLengthFormatted: '텍스트 → 음성',
        description: `Gemini text-to-speech model. Free tier quota: ${seed.freeRpd} RPD.`,
        modality: 'text->speech',
        inputModalities: ['text'],
        outputModalities: ['speech'],
        isSpeechGenerationModel: true,
        supportsReasoning: false,
        supportsTools: false,
        supportedParameters: ['voice', 'response_format', 'instructions'],
      };
    }
    if (seed.kind === 'transcription') {
      return {
        ...base,
        contextLengthFormatted: '1M tokens',
        description: `Gemini speech-to-text model. Free tier quota: ${seed.freeRpd} RPD.`,
        modality: 'audio->transcription',
        inputModalities: ['audio'],
        outputModalities: ['transcription'],
        isTranscriptionModel: true,
        supportsReasoning: false,
        supportsTools: false,
        supportedParameters: ['response_format', 'temperature', 'language', 'prompt'],
      };
    }
    return {
      ...base,
      contextLengthFormatted: '1M tokens',
      description: `Gemini text model with tool calling and image understanding. Free tier quota: ${seed.freeRpd} RPD.`,
      modality: 'text+image->text',
      inputModalities: ['text', 'image', 'audio'],
      outputModalities: ['text'],
      supportsReasoning: true,
      supportsTools: true,
      supportedParameters: ['tools', 'temperature'],
    };
  });
}

/** Gemini 직통 TTS의 미리 만들어진 음성 이름들 (OpenRouter google/*-tts 카탈로그와 동일 목록). */
export const GEMINI_TTS_VOICES = [
  'Zephyr',
  'Puck',
  'Charon',
  'Kore',
  'Fenrir',
  'Leda',
  'Orus',
  'Aoede',
  'Callirrhoe',
  'Autonoe',
  'Enceladus',
  'Iapetus',
  'Umbriel',
  'Algieba',
  'Despina',
  'Erinome',
  'Algenib',
  'Rasalgethi',
  'Laomedeia',
  'Achernar',
  'Alnilam',
  'Schedar',
  'Gacrux',
  'Pulcherrima',
  'Achird',
  'Zubenelgenubi',
  'Vindemiatrix',
  'Sadachbia',
  'Sadaltager',
  'Sulafat',
] as const;

export interface SpeechLanguageOption {
  /** provider.options 아래의 제공사 슬러그 */
  provider: string;
  /** 언어를 받는 제공사 옵션 필드명 (예: heygen.language, elevenlabs.language_code) */
  field: string;
}

export interface SpeechVoiceCatalog {
  model: string;
  /** enum이면 voices 목록에서 고르고, string이면 모델이 자유 문자열 음성 ID를 받는다. */
  voiceType: 'enum' | 'string';
  voices: string[];
  responseFormats: string[];
  /** 모델이 지원하는 timestamp_granularities 값 (예: ['word', 'character']). 미지원이거나 디스커버리가 발행하지 않으면 빈 배열. */
  timestampGranularities: string[];
  /** 디스커버리가 발행한 언어(BCP 47) 목록. 아직 실리지 않는 모델이 많아 빈 배열일 수 있다. */
  languages: string[];
  /** 언어를 provider option으로 받는 모델이면 그 매핑, 아니면 null(텍스트/음성에서 자동 감지). */
  languageOption: SpeechLanguageOption | null;
}

/**
 * 언어를 provider.options로 받는 모델 저자 매핑 (OpenRouter TTS 문서 기준).
 * 요청 필드가 아니라 provider.options.<provider>.<field>로 전달해야 한다.
 */
const SPEECH_LANGUAGE_OPTIONS: Record<string, SpeechLanguageOption> = {
  heygen: { provider: 'heygen', field: 'language' },
  elevenlabs: { provider: 'elevenlabs', field: 'language_code' },
  'x-ai': { provider: 'xai', field: 'language' },
  speechify: { provider: 'speechify', field: 'language' },
  assemblyai: { provider: 'assemblyai', field: 'language' },
};

/** 모델 ID의 저자 접두사로 언어 provider option 매핑을 찾는다. 없으면 null. */
export function speechLanguageOptionForModel(modelId: string): SpeechLanguageOption | null {
  const author = modelId.trim().split('/')[0]?.toLowerCase() ?? '';
  return SPEECH_LANGUAGE_OPTIONS[author] ?? null;
}

export class ModelService {
  private cache: FreeModelMeta[] | null = null;
  private lastFetchTime = 0;
  private readonly CACHE_TTL_MS = 2 * 60 * 1000; // 2분 캐시
  private readonly speechVoiceCache = new Map<string, { at: number; value: SpeechVoiceCatalog }>();
  private readonly SPEECH_VOICE_CACHE_TTL_MS = 10 * 60 * 1000; // 10분 캐시
  /** OpenRouter가 내린 모델 — 404 확인 시 캐시/폴백 목록에서 즉시 제거한다. */
  private readonly unavailableModelIds = new Set<string>();
  /**
   * OpenRouter 카탈로그(전체 모델, 무료/유료·전용 출력 포함)에서 관측한 id 집합.
   * 통합 슬롯 풀에서 Kilo/OrcaRouter 전용 모델이 아닌 OpenRouter 모델인지 판정하는 데 쓴다.
   */
  private readonly openrouterModelIds = new Set<string>();
  /**
   * OrcaRouter 무료 카탈로그 전체 id 집합 (OpenRouter와 공유하는 id 포함).
   * OrcaRouter 슬롯으로 보내도 되는 모델인지 판정하는 데 쓴다.
   */
  private readonly orcarouterCatalogIds = new Set<string>();
  /**
   * Kilo 무료 카탈로그 전체 id 집합 (OpenRouter와 공유하는 id 포함).
   * Kilo 슬롯으로 보내도 되는 모델인지 판정하는 데 쓴다.
   */
  private readonly kiloCatalogIds = new Set<string>();
  /**
   * OrcaRouter 무료 카탈로그에서 온 모델 id 집합. id 표기가 OpenRouter와 겹쳐
   * 접두만으로 구분할 수 없어 출처를 따로 기록한다. 자동 선택 제외, 404 전역 제외
   * 가드, 키 매트릭스 열 구분에 쓴다.
   */
  private readonly orcarouterFreeIds = new Set<string>();
  /**
   * Kilo 무료 카탈로그에서 새로 합친 모델 id 집합 (OpenRouter에 같은 id가 이미 있는
   * 모델은 제외). Kilo 전용 무료 모델(upstage/solar-mini-4-5-free 등)이 OpenRouter
   * 슬롯에서 404를 내도 카탈로그에서 전역 제외하지 않고, 자동 선택에서도 명시 선택
   * 전용으로 두는 데 쓴다.
   */
  private readonly kiloFreeIds = new Set<string>();
  /**
   * Vaaya 무료 카탈로그에서 새로 합친 모델 id 집합 (OpenRouter에 같은 id가 이미 있는
   * 모델은 제외). Vaaya 전용 무료 모델(vaaya/free 등)이 타 제공사 슬롯에서 404를 내도
   * 카탈로그에서 전역 제외하지 않고, 자동 선택에서도 명시 선택 전용으로 두는 데 쓴다.
   * Vaaya는 선불 지갑 과금 제공사라 통합 슬롯 풀에 넣지 않고 이 집합의 모델은
   * ProxyService가 Vaaya 직통으로만 호출한다.
   */
  private readonly vaayaFreeIds = new Set<string>();
  /**
   * SandBase 카탈로그에서 새로 합친 모델 id 집합 (OpenRouter에 같은 id가 이미 있는
   * 모델은 제외). SandBase id는 벤더/모델 표기라 타 제공사와 겹칠 수 있어, 출처를
   * 따로 기록해 키 매트릭스 열 구분·404 전역 제외 가드·직통 라우팅 판정에 쓴다.
   * SandBase는 토큰당 과금 제공사라 통합 슬롯 풀에 넣지 않고 이 집합의 모델은
   * ProxyService가 SandBase 직통으로만 호출하며, 자동 선택에서도 명시 선택 전용으로 둔다.
   */
  private readonly sandbaseIds = new Set<string>();
  /**
   * SandBase 카탈로그 조회용 키 해석기. 목록 조회는 인증이 필수라 공개 조회가 불가능하다.
   * ProxyService가 자기 키 스토어에서 첫 번째 SandBase 키를 꺼내 등록한다.
   * 키가 없으면 fetchSandbaseModels가 네트워크를 타지 않고 빈 목록을 돌려준다.
   */
  private sandbaseKeyResolver: (() => string | null) | null = null;
  /**
   * TokenHarbor/MoonMath/Naga/xKiro 카탈로그에서 새로 합친 모델 id 집합.
   * SandBase와 같은 이유로 출처를 따로 기록한다 (직통 판정·키 매트릭스·404 가드).
   * 셋 다 토큰당/예산 과금 제공사라 통합 슬롯 풀이 아니라 명시 선택 전용 직통이며,
   * 자동 선택에서도 제외한다.
   */
  private readonly tokenharborIds = new Set<string>();
  private readonly moonmathIds = new Set<string>();
  private readonly nagaIds = new Set<string>();
  private readonly xkiroIds = new Set<string>();
  /**
   * TokenHarbor/MoonMath 목록 조회용 키 해석기 (SandBase와 동일 이유: 인증 필수 목록).
   * ProxyService가 자기 키 스토어에서 첫 번째 키를 꺼내 등록한다.
   */
  private tokenharborKeyResolver: (() => string | null) | null = null;
  private moonmathKeyResolver: (() => string | null) | null = null;
  /**
   * 마지막으로 조회한 OpenRouter 전체 카탈로그(유료 포함)에서 만든 AA 지표 인덱스.
   * 무료 행에 지표가 없을 때 유료 쌍둥이 행 등 같은 모델의 지표로 채우는 데 쓴다.
   */
  private intelligenceBenchmarks: Map<string, IntelligenceBenchmark> = new Map();

  /** OpenRouter 카탈로그에서 관측한 id를 기록한다 (통합 슬롯 라우팅 판정용). */
  noteOpenRouterModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.openrouterModelIds.add(trimmed);
    }
  }

  isOpenRouterModel(modelId: string): boolean {
    return this.openrouterModelIds.has(modelId.trim());
  }

  /** OrcaRouter 무료 카탈로그에서 관측한 id를 카탈로그 멤버십으로 기록한다. */
  noteOrcaRouterCatalogModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.orcarouterCatalogIds.add(trimmed);
    }
  }

  /** OrcaRouter 무료 카탈로그에서 관측한 id를 출처로 등록한다 (UI 카탈로그 조회 경로에서도 호출). */
  noteOrcaRouterFreeModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (!trimmed) continue;
      this.orcarouterCatalogIds.add(trimmed);
      this.orcarouterFreeIds.add(trimmed);
    }
  }

  isOrcaRouterFreeModel(modelId: string): boolean {
    return this.orcarouterFreeIds.has(modelId.trim());
  }

  isOrcaRouterCatalogModel(modelId: string): boolean {
    const id = modelId.trim();
    return this.orcarouterCatalogIds.has(id) || this.isOrcaRouterFreeModel(id);
  }

  /** Kilo 무료 카탈로그에서 관측한 id를 카탈로그 멤버십으로 기록한다. */
  noteKiloFreeModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.kiloCatalogIds.add(trimmed);
    }
  }

  isKiloFreeModel(modelId: string): boolean {
    return this.kiloFreeIds.has(modelId.trim());
  }

  isKiloCatalogModel(modelId: string): boolean {
    const id = modelId.trim();
    return this.kiloCatalogIds.has(id) || this.isKiloFreeModel(id);
  }

  /** Vaaya 무료 카탈로그에서 관측한 id를 출처로 등록한다 (UI 카탈로그 조회 경로에서도 호출). */
  noteVaayaFreeModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.vaayaFreeIds.add(trimmed);
    }
  }

  isVaayaFreeModel(modelId: string): boolean {
    return this.vaayaFreeIds.has(modelId.trim());
  }

  /** SandBase 카탈로그에서 관측한 id를 출처로 등록한다 (UI 카탈로그 조회 경로에서도 호출). */
  noteSandbaseModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.sandbaseIds.add(trimmed);
    }
  }

  isSandbaseModel(modelId: string): boolean {
    return this.sandbaseIds.has(modelId.trim());
  }

  /** SandBase 목록 조회에 쓸 키를 공급하는 해석기를 등록한다 (ProxyService가 설정). */
  setSandbaseKeyResolver(resolver: (() => string | null) | null): void {
    this.sandbaseKeyResolver = resolver;
  }

  /** TokenHarbor 카탈로그에서 관측한 id를 출처로 등록한다 (UI 카탈로그 조회 경로에서도 호출). */
  noteTokenharborModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.tokenharborIds.add(trimmed);
    }
  }

  isTokenharborModel(modelId: string): boolean {
    return this.tokenharborIds.has(modelId.trim());
  }

  /** TokenHarbor 목록 조회에 쓸 키를 공급하는 해석기를 등록한다 (ProxyService가 설정). */
  setTokenharborKeyResolver(resolver: (() => string | null) | null): void {
    this.tokenharborKeyResolver = resolver;
  }

  /** MoonMath 카탈로그에서 관측한 id를 출처로 등록한다 (UI 카탈로그 조회 경로에서도 호출). */
  noteMoonmathModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.moonmathIds.add(trimmed);
    }
  }

  isMoonmathModel(modelId: string): boolean {
    return this.moonmathIds.has(modelId.trim());
  }

  /** MoonMath 목록 조회에 쓸 키를 공급하는 해석기를 등록한다 (ProxyService가 설정). */
  setMoonmathKeyResolver(resolver: (() => string | null) | null): void {
    this.moonmathKeyResolver = resolver;
  }

  /** Naga 카탈로그에서 관측한 id를 출처로 등록한다 (UI 카탈로그 조회 경로에서도 호출). */
  noteNagaModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.nagaIds.add(trimmed);
    }
  }

  isNagaModel(modelId: string): boolean {
    return this.nagaIds.has(modelId.trim());
  }

  /** xKiro 카탈로그에서 관측한 id를 출처로 등록한다 (UI 카탈로그 조회 경로에서도 호출). */
  noteXkiroModels(ids: Iterable<string>): void {
    for (const id of ids) {
      const trimmed = id.trim();
      if (trimmed) this.xkiroIds.add(trimmed);
    }
  }

  isXkiroModel(modelId: string): boolean {
    return this.xkiroIds.has(modelId.trim());
  }

  /** AA 지표 인덱스가 이미 구축돼 있는지 (UI 테스트 목록의 성능 표시용). */
  hasIntelligenceBenchmarks(): boolean {
    return this.intelligenceBenchmarks.size > 0;
  }

  /**
   * id/표시명의 순수 모델명 코어로 AA 지표를 찾는다. 마지막 카탈로그 조회 때
   * 구축한 인덱스를 쓰며, 없으면 이미 캐시된 카탈로그 메타에서 찾는다.
   */
  getIntelligenceBenchmark(modelId: string, modelName: string): IntelligenceBenchmark | null {
    const hit = lookupIntelligence(this.intelligenceBenchmarks, modelId, modelName);
    if (hit) return hit;
    const cached = this.cache?.find((model) => model.id === modelId.trim());
    if (cached && typeof cached.intelligenceIndex === 'number') {
      return {
        intelligenceIndex: cached.intelligenceIndex,
        codingIndex: cached.codingIndex ?? null,
        agenticIndex: cached.agenticIndex ?? null,
      };
    }
    return null;
  }

  /** 404가 난 모델을 다시 선택하지 않도록 카탈로그에서 영구히(런타임 중) 제외한다. */
  markModelUnavailable(modelId: string): void {
    const id = modelId.trim();
    if (!id) return;
    // OrcaRouter/Kilo 전용 모델은 다른 제공사 슬롯에서 404가 나도 출처에는
    // 실재할 수 있어 카탈로그 전역 제외를 하지 않는다 (슬롯별 쿨다운만 적용).
    if (this.isOrcaRouterFreeModel(id)) return;
    if (this.isKiloFreeModel(id)) return;
    if (this.isVaayaFreeModel(id)) return;
    if (this.isSandbaseModel(id)) return;
    if (this.isTokenharborModel(id)) return;
    if (this.isMoonmathModel(id)) return;
    if (this.isNagaModel(id)) return;
    if (this.isXkiroModel(id)) return;
    this.unavailableModelIds.add(id);
    if (this.cache) this.cache = this.cache.filter((model) => model.id !== id);
    // 다음 요청에서 최신 목록을 받아 스테일 폴백이 되살아나지 않게 한다.
    this.lastFetchTime = 0;
  }

  isModelUnavailable(modelId: string): boolean {
    return this.unavailableModelIds.has(modelId.trim());
  }

  /**
   * TTS 모델이 쓸 수 있는 음성 목록. OpenRouter 디스커버리
   * (GET /api/v1/audio/speech/models/{model})를 조회해 voices/response_format을 돌려준다.
   * gemini-* 직통 모델은 Gemini 프리빌트 음성 목록을 그대로 쓴다.
   * 조회 실패나 잘못된 model이면 null.
   */
  async getSpeechVoices(modelId: string): Promise<SpeechVoiceCatalog | null> {
    const model = modelId.trim();
    if (!model || !/^[A-Za-z0-9._\-/:]+$/.test(model)) return null;

    if (model.startsWith('gemini')) {
      return {
        model,
        voiceType: 'enum',
        voices: [...GEMINI_TTS_VOICES],
        responseFormats: ['wav'],
        timestampGranularities: [],
        languages: [],
        languageOption: null,
      };
    }

    const cached = this.speechVoiceCache.get(model);
    if (cached && Date.now() - cached.at < this.SPEECH_VOICE_CACHE_TTL_MS) {
      return cached.value;
    }

    try {
      const res = await fetch(`https://openrouter.ai/api/v1/audio/speech/models/${model}`, {
        headers: {
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
        },
      });
      if (!res.ok) return null;
      const raw = (await res.json()) as {
        output_modalities?: Array<{
          type?: string;
          languages?: unknown;
          supported_parameters?: Record<string, { type?: string; values?: unknown } | undefined>;
        }>;
      };
      const speech = (raw.output_modalities ?? []).find((m) => m.type === 'speech');
      const params = speech?.supported_parameters ?? {};
      const enumValues = (name: string): string[] => {
        const values = params[name]?.values;
        return Array.isArray(values)
          ? values.filter((v): v is string => typeof v === 'string')
          : [];
      };
      const voices = enumValues('voice');
      const languages = Array.isArray(speech?.languages)
        ? speech.languages.filter((v): v is string => typeof v === 'string')
        : [];
      const value: SpeechVoiceCatalog = {
        model,
        voiceType: voices.length ? 'enum' : 'string',
        voices,
        responseFormats: enumValues('response_format'),
        timestampGranularities: enumValues('timestamp_granularities'),
        languages,
        languageOption: speechLanguageOptionForModel(model),
      };
      this.speechVoiceCache.set(model, { at: Date.now(), value });
      return value;
    } catch {
      return null;
    }
  }

  /** output_modalities 쿼리 카탈로그(speech/transcription/image)를 조회한다. 실패하면 빈 배열. */
  private async fetchOpenRouterCatalogData(url: string): Promise<Array<Record<string, unknown>>> {
    try {
      const res = await fetch(url, {
        headers: {
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
        },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      return Array.isArray(json?.data) ? (json.data as Array<Record<string, unknown>>) : [];
    } catch {
      return [];
    }
  }

  async getFreeModels(options?: GetModelsOptions): Promise<FreeModelMeta[]> {
    const now = Date.now();
    if (!options?.forceRefresh && this.cache && now - this.lastFetchTime < this.CACHE_TTL_MS) {
      return this.filterForConsumer(this.cache, options?.includeAllOutputs === true);
    }

    try {
      const [
        response,
        liveCatalog,
        speechRaw,
        transcriptionRaw,
        imageRaw,
        openCodeLiveModels,
        orcaLiveModels,
        kiloLiveModels,
        vaayaLiveModels,
        sandbaseLiveModels,
        tokenharborLiveModels,
        moonmathLiveModels,
        nagaLiveModels,
        xkiroLiveModels,
      ] = await Promise.all([
        fetch('https://openrouter.ai/api/v1/models', {
          headers: {
            'HTTP-Referer': 'https://reportist.kr',
            'X-Title': 'Reportist',
          },
        }),
        this.fetchOpenRouterLiveCatalog(),
        // 전용 출력 모델(TTS/STT/이미지)은 기본 카탈로그에 없으므로 output_modalities로 따로 조회한다.
        this.fetchOpenRouterCatalogData(
          'https://openrouter.ai/api/v1/models?output_modalities=speech'
        ),
        this.fetchOpenRouterCatalogData(
          'https://openrouter.ai/api/v1/models?output_modalities=transcription'
        ),
        this.fetchOpenRouterCatalogData(
          'https://openrouter.ai/api/v1/models?output_modalities=image'
        ),
        // OpenCode 무료 모델은 Zen 실시간 카탈로그가 기준 (실패 시 정적 시드 폴백).
        this.fetchOpenCodeLiveModels(),
        // OrcaRouter 무료 모델도 공개 카탈로그에 합친다 (실패 시 빈 목록으로 진행).
        this.fetchOrcaRouterFreeModels(),
        // Kilo 전용 무료 모델(solar 등)도 공개 카탈로그에 합친다 (실패 시 빈 목록으로 진행).
        this.fetchKiloFreeModels(),
        // Vaaya 무료 모델(vaaya/free 등)도 공개 카탈로그에 합친다 (실패 시 빈 목록으로 진행).
        this.fetchVaayaFreeModels(),
        // SandBase 언어 모델도 공개 카탈로그에 합친다 (등록 키가 없으면 빈 목록).
        this.fetchSandbaseModels(),
        // TokenHarbor/MoonMath 무료·전 모델도 공개 카탈로그에 합친다 (등록 키 필요).
        this.fetchTokenharborModels(),
        this.fetchMoonmathModels(),
        // Naga/xKiro 무료 모델도 공개 카탈로그에 합친다 (공개 목록).
        this.fetchNagaFreeModels(),
        this.fetchXkiroFreeModels(),
      ]);
      const livePerf = liveCatalog.perfByModel;

      if (!response.ok) {
        console.warn(`[ModelService] Failed to fetch OpenRouter models: HTTP ${response.status}`);
        this.noteOpenRouterFallbackCatalog(liveCatalog.extraFreeModels);
        const fallback = this.withIntelligenceBenchmarks(
          this.mergeAllProviderFreeModels(
            this.mergeOrcaRouterModels(
              this.withFrontendExtraModels(
                this.withImageModels(this.cache ?? FALLBACK_FREE_MODELS, openCodeLiveModels),
                liveCatalog.extraFreeModels
              ),
              orcaLiveModels
            ),
            kiloLiveModels,
            vaayaLiveModels,
            sandbaseLiveModels,
            tokenharborLiveModels,
            moonmathLiveModels,
            nagaLiveModels,
            xkiroLiveModels
          )
        );
        return this.filterForConsumer(fallback, options?.includeAllOutputs === true);
      }

      const json = (await response.json()) as { data?: unknown[] };
      if (!Array.isArray(json?.data)) {
        this.noteOpenRouterFallbackCatalog(liveCatalog.extraFreeModels);
        const fallback = this.withIntelligenceBenchmarks(
          this.mergeAllProviderFreeModels(
            this.mergeOrcaRouterModels(
              this.withFrontendExtraModels(
                this.withImageModels(this.cache ?? FALLBACK_FREE_MODELS, openCodeLiveModels),
                liveCatalog.extraFreeModels
              ),
              orcaLiveModels
            ),
            kiloLiveModels,
            vaayaLiveModels,
            sandbaseLiveModels,
            tokenharborLiveModels,
            moonmathLiveModels,
            nagaLiveModels,
            xkiroLiveModels
          )
        );
        return this.filterForConsumer(fallback, options?.includeAllOutputs === true);
      }

      const rawModels = [
        ...(json.data as Array<Record<string, unknown>>),
        ...speechRaw,
        ...transcriptionRaw,
        ...imageRaw,
      ];
      // AA 지표는 유료 행을 포함해 전체 카탈로그에서 인덱싱한다. :free 행에 지표가
      // 비어 있어도 유료 쌍둥이 행의 지표를 순수 모델명으로 찾아 채울 수 있게 한다.
      this.noteOpenRouterModels(
        rawModels.map((m) => (typeof m.id === 'string' ? m.id : '')).filter((id) => id.length > 0)
      );
      this.noteOpenRouterModels(liveCatalog.extraFreeModels.map((model) => model.id));
      this.intelligenceBenchmarks = buildIntelligenceIndex(
        rawModels.map((m) => {
          const benchmark = benchmarkFromPayload(m.benchmarks);
          return {
            id: typeof m.id === 'string' ? m.id : '',
            name: typeof m.name === 'string' ? m.name : '',
            intelligenceIndex: benchmark?.intelligenceIndex ?? null,
            codingIndex: benchmark?.codingIndex ?? null,
            agenticIndex: benchmark?.agenticIndex ?? null,
          };
        })
      );
      const freeModels: FreeModelMeta[] = [];

      for (const m of rawModels) {
        const id = typeof m.id === 'string' ? m.id : '';
        const isFree = id.endsWith(':free');
        const arch = (m.architecture as Record<string, unknown>) ?? {};
        const outputModalities = Array.isArray(arch.output_modalities)
          ? (arch.output_modalities as string[])
          : [];

        if (!isFree) continue;

        const createdSec = typeof m.created === 'number' ? m.created : Math.floor(now / 1000);
        const createdDateObj = new Date(createdSec * 1000);
        const createdDate = createdDateObj.toISOString().split('T')[0];
        const daysAgo = Math.max(0, Math.floor((now - createdSec * 1000) / (24 * 60 * 60 * 1000)));

        const contextLen = typeof m.context_length === 'number' ? m.context_length : 0;
        let contextLengthFormatted = `${contextLen} tokens`;
        if (contextLen >= 1_000_000) {
          contextLengthFormatted = `${Math.round(contextLen / 1_000_000)}M tokens`;
        } else if (contextLen >= 1_000) {
          contextLengthFormatted = `${Math.round(contextLen / 1_000)}K tokens`;
        }

        const name = typeof m.name === 'string' ? m.name : id;
        const description = typeof m.description === 'string' ? m.description : '';
        const modality = typeof arch.modality === 'string' ? arch.modality : 'text->text';
        const rawInputModalities = Array.isArray(arch.input_modalities)
          ? (arch.input_modalities as string[])
          : modality.includes('->')
            ? modality.split('->')[0].split('+')
            : ['text'];
        const inputModalities = [...new Set(rawInputModalities)];
        const supportedParameters = Array.isArray(m.supported_parameters)
          ? (m.supported_parameters as string[])
          : [];
        const supportsTools =
          supportedParameters.includes('tools') || supportedParameters.includes('tool_choice');
        const supportsStructuredOutput =
          supportedParameters.includes('structured_outputs') ||
          supportedParameters.includes('response_format');

        const benchmarks = (m.benchmarks as Record<string, unknown>) ?? {};
        const aa = (benchmarks.artificial_analysis as Record<string, unknown>) ?? {};
        const intelligenceIndex =
          typeof aa.intelligence_index === 'number' ? aa.intelligence_index : null;
        const codingIndex = typeof aa.coding_index === 'number' ? aa.coding_index : null;
        const agenticIndex = typeof aa.agentic_index === 'number' ? aa.agentic_index : null;

        const reasoningObj = (m.reasoning as Record<string, unknown>) ?? {};
        const supportedEfforts = Array.isArray(reasoningObj.supported_efforts)
          ? (reasoningObj.supported_efforts as string[])
          : undefined;
        const defaultEffort =
          typeof reasoningObj.default_effort === 'string' ? reasoningObj.default_effort : null;
        const reasoningMandatory = Boolean(reasoningObj.mandatory);
        const supportsReasoning = Boolean(
          reasoningMandatory ||
            (Array.isArray(supportedEfforts) && supportedEfforts.length > 0) ||
            supportedParameters.includes('reasoning')
        );

        // 지능 티어 및 파라미터 요약 추출
        const { intelligenceTier, parametersSummary, providerName } = this.deriveModelIntelligence(
          id,
          name,
          description,
          intelligenceIndex
        );

        const live = livePerf.get(id.replace(/:free$/i, '')) ?? livePerf.get(id);

        freeModels.push({
          id,
          name,
          providerName,
          created: createdSec,
          createdDate,
          daysAgo,
          contextLength: contextLen,
          contextLengthFormatted,
          description,
          modality,
          inputModalities,
          outputModalities: outputModalities.length > 0 ? outputModalities : ['text'],
          isImageGenerationModel:
            outputModalities.length === 1 && outputModalities[0] === 'image' ? true : undefined,
          isSpeechGenerationModel: outputModalities.includes('speech') ? true : undefined,
          isTranscriptionModel: outputModalities.includes('transcription') ? true : undefined,
          intelligenceIndex,
          codingIndex,
          agenticIndex,
          supportedEfforts,
          defaultEffort,
          reasoningMandatory,
          supportsReasoning,
          supportsTools,
          supportsStructuredOutput,
          dataPolicy: live?.dataPolicy,
          speedTokensPerSecond: live?.speedTokensPerSecond ?? null,
          latencyMs: live?.latencyMs ?? null,
          intelligenceTier,
          parametersSummary,
          supportedParameters,
        });
      }

      // 기본 카탈로그와 output_modalities 카탈로그에 겹치는 모델은 한 번만 남긴다.
      const seenModelIds = new Set<string>();
      const dedupedModels = freeModels.filter((model) => {
        if (seenModelIds.has(model.id)) return false;
        seenModelIds.add(model.id);
        return true;
      });
      freeModels.length = 0;
      freeModels.push(...dedupedModels);

      if (freeModels.length > 0) {
        // 최신 생성순 정렬
        freeModels.sort((a, b) => b.created - a.created);
        this.cache = this.withIntelligenceBenchmarks(
          this.mergeAllProviderFreeModels(
            this.mergeOrcaRouterModels(
              this.withFrontendExtraModels(
                this.withImageModels(freeModels, openCodeLiveModels),
                liveCatalog.extraFreeModels
              ),
              orcaLiveModels
            ),
            kiloLiveModels,
            vaayaLiveModels,
            sandbaseLiveModels,
            tokenharborLiveModels,
            moonmathLiveModels,
            nagaLiveModels,
            xkiroLiveModels
          )
        );
        this.lastFetchTime = now;
        return this.filterForConsumer(this.cache, options?.includeAllOutputs === true);
      }

      this.noteOpenRouterFallbackCatalog(liveCatalog.extraFreeModels);
      const fallback = this.withIntelligenceBenchmarks(
        this.mergeAllProviderFreeModels(
          this.mergeOrcaRouterModels(
            this.withFrontendExtraModels(
              this.withImageModels(this.cache ?? FALLBACK_FREE_MODELS, openCodeLiveModels),
              liveCatalog.extraFreeModels
            ),
            orcaLiveModels
          ),
          kiloLiveModels,
          vaayaLiveModels,
          sandbaseLiveModels,
          tokenharborLiveModels,
          moonmathLiveModels,
          nagaLiveModels,
          xkiroLiveModels
        )
      );
      return this.filterForConsumer(fallback, options?.includeAllOutputs === true);
    } catch (err) {
      console.error('[ModelService] Error fetching openrouter models:', err);
      this.noteOpenRouterFallbackCatalog();
      const fallback = this.withIntelligenceBenchmarks(
        this.withImageModels(this.cache ?? FALLBACK_FREE_MODELS)
      );
      return this.filterForConsumer(fallback, options?.includeAllOutputs === true);
    }
  }

  /**
   * 외부 공개용 카탈로그를 만든다. 내부 제공사별 DeepSeek 변형은 하나의
   * deepseek-4.1 별칭으로 합치고, 실제 후보는 별도 풀로 유지한다.
   */
  async getPublicFreeModels(options?: GetModelsOptions): Promise<FreeModelMeta[]> {
    const models = await this.getFreeModels({
      forceRefresh: options?.forceRefresh,
      includeAllOutputs: options?.includeAllOutputs === true,
    });
    const aliasGroups = buildPublicAliasGroups(models);
    const aliasesBySourceId = new Map<string, string>();
    for (const [alias, candidates] of aliasGroups) {
      for (const candidate of candidates) aliasesBySourceId.set(candidate.id, alias);
    }

    const publicModels: FreeModelMeta[] = [];
    const addedAliases = new Set<string>();
    for (const model of models) {
      const alias = aliasesBySourceId.get(model.id);
      if (!alias) {
        publicModels.push(model);
        continue;
      }
      if (addedAliases.has(alias)) continue;
      addedAliases.add(alias);
      publicModels.push(toPublicAliasModel(alias, aliasGroups.get(alias) ?? [model]));
    }
    return publicModels;
  }

  /** 공개 별칭을 현재 카탈로그에 존재하는 내부 후보 ID 목록으로 해석한다. */
  async resolvePublicModelAliasCandidates(alias: string): Promise<string[]> {
    const normalized = alias.trim().toLowerCase();
    if (!normalized || normalized.includes('/')) return [];
    const models = await this.getFreeModels({ includeAllOutputs: true });
    return (
      buildPublicAliasGroups(models)
        .get(normalized)
        ?.map((model) => model.id)
        .filter((id, index, ids) => ids.indexOf(id) === index) ?? []
    );
  }

  async resolvePublicModelAlias(modelId: string): Promise<string | null> {
    const normalized = modelId.trim().toLowerCase();
    if (!normalized || normalized.includes('/')) return null;
    const models = await this.getFreeModels({ includeAllOutputs: true });
    return buildPublicAliasGroups(models).has(normalized) ? normalized : null;
  }

  async getCatalogStatus(
    forceRefresh = false,
    includeAllOutputs = false
  ): Promise<{
    total: number;
    providers: Record<string, number>;
    outputModalities: Record<string, number>;
    trainingPolicy: { nonTraining: number; unknown: number; training: number };
    data: FreeModelMeta[];
  }> {
    const models = await this.getFreeModels({ forceRefresh, includeAllOutputs });
    return this.buildCatalogStatus(models);
  }

  async getPublicCatalogStatus(
    forceRefresh = false,
    includeAllOutputs = false
  ): Promise<{
    total: number;
    providers: Record<string, number>;
    outputModalities: Record<string, number>;
    trainingPolicy: { nonTraining: number; unknown: number; training: number };
    data: FreeModelMeta[];
  }> {
    const models = await this.getPublicFreeModels({ forceRefresh, includeAllOutputs });
    return this.buildCatalogStatus(models);
  }

  private buildCatalogStatus(models: FreeModelMeta[]): {
    total: number;
    providers: Record<string, number>;
    outputModalities: Record<string, number>;
    trainingPolicy: { nonTraining: number; unknown: number; training: number };
    data: FreeModelMeta[];
  } {
    const providers: Record<string, number> = {};
    const outputModalities: Record<string, number> = {};
    const trainingPolicy = { nonTraining: 0, unknown: 0, training: 0 };

    for (const model of models) {
      const provider = isPublicModelAlias(model.id) ? 'reportist' : this.getProviderTag(model.id);
      providers[provider] = (providers[provider] ?? 0) + 1;

      const outs = model.outputModalities?.length ? model.outputModalities : ['text'];
      for (const out of outs) {
        outputModalities[out] = (outputModalities[out] ?? 0) + 1;
      }

      const risk = this.trainingRiskRank(model);
      if (risk === 0) trainingPolicy.nonTraining++;
      else if (risk === 1) trainingPolicy.unknown++;
      else trainingPolicy.training++;
    }

    return {
      total: models.length,
      providers,
      outputModalities,
      trainingPolicy,
      data: models,
    };
  }

  private filterForConsumer(models: FreeModelMeta[], includeAllOutputs: boolean): FreeModelMeta[] {
    const available = models
      .filter((model) => !this.unavailableModelIds.has(model.id))
      .map((model) =>
        model.modelFamily
          ? model
          : { ...model, modelFamily: inferModelFamily(model.id, model.providerName) }
      );
    if (includeAllOutputs) return available;
    return available.filter((model) => {
      if (model.isImageGenerationModel) return true;
      const outputs = model.outputModalities?.length ? model.outputModalities : ['text'];
      return (
        outputs.includes('text') || outputs.includes('speech') || outputs.includes('transcription')
      );
    });
  }

  /** 캐시에 이미 있는 모델만 동기 조회한다 (네트워크 fetch 없음). 응답 메타 헤더용. */
  peekModelById(modelId: string): FreeModelMeta | null {
    const id = modelId.trim();
    if (!id || !this.cache) return null;
    return this.cache.find((model) => model.id === id) ?? null;
  }

  /** 모델 카탈로그에서 단일 모델 메타를 찾는다. 요청 파라미터 호환성 판단에 쓴다. */
  async findModelById(modelId: string): Promise<FreeModelMeta | null> {
    const id = modelId.trim();
    if (!id) return null;
    const all = await this.getFreeModels({ includeAllOutputs: true });
    const aliasGroup = id.includes('/')
      ? undefined
      : buildPublicAliasGroups(all).get(id.toLowerCase());
    if (aliasGroup) return toPublicAliasModel(id.toLowerCase(), aliasGroup);
    return all.find((model) => model.id === id) ?? null;
  }

  async selectBestModel(options: SelectModelOptions): Promise<FreeModelMeta | null> {
    const all = await this.getFreeModels({ includeAllOutputs: true });
    const filtered = all
      // Gemini 직통 모델은 명시 선택 전용 — 자동 후보에서 빼서 무료 쿼터를 소진하지 않게 한다.
      .filter((model) => !model.id.startsWith('gemini-'))
      // OrcaRouter/Kilo 전용 무료 모델도 명시 선택 전용 — 자동 후보에 넣으면 타 제공사 슬롯에서
      // 404를 내며 낭비하고, 카탈로그 전역 제외 가드와 충돌할 수 있다.
      .filter((model) => !this.orcarouterFreeIds.has(model.id))
      .filter((model) => !this.kiloFreeIds.has(model.id))
      // Vaaya 무료 전용 모델도 명시 선택 전용 — 선불 지갑 무료 한도(일 200K 토큰)를
      // 모델 미지정 요청이 몰래 소진하지 않게 자동 후보에서 제외한다.
      .filter((model) => !this.vaayaFreeIds.has(model.id))
      // SandBase 언어 모델도 명시 선택 전용 — 토큰당 과금 제공사라 모델 미지정 요청이
      // 일 100콜 무료 쿼터와 지갑 잔액을 몰래 소진하지 않게 자동 후보에서 제외한다.
      .filter((model) => !this.sandbaseIds.has(model.id))
      // TokenHarbor/MoonMath/Naga/xKiro 전용 모델도 명시 선택 전용 (자동 후보 제외).
      .filter((model) => !this.tokenharborIds.has(model.id))
      .filter((model) => !this.moonmathIds.has(model.id))
      .filter((model) => !this.nagaIds.has(model.id))
      .filter((model) => !this.xkiroIds.has(model.id))
      .filter((model) => !this.isGuardrailModel(model))
      .filter((model) => !options.isModelBlocked?.(model.id))
      .filter((model) => {
        const outputs = model.outputModalities?.length ? model.outputModalities : ['text'];
        return outputs.includes(options.outputModality);
      })
      .filter((model) => {
        if (!options.requiredInputs || options.requiredInputs.length === 0) return true;
        const inputs = model.inputModalities?.length ? model.inputModalities : ['text'];
        return options.requiredInputs.every((required) => inputs.includes(required));
      })
      .filter((model) => {
        if (!options.textOnly) return true;
        const inputs = (model.inputModalities?.length ? model.inputModalities : ['text']).map((m) =>
          m.trim().toLowerCase()
        );
        const outputs = (model.outputModalities?.length ? model.outputModalities : ['text']).map(
          (m) => m.trim().toLowerCase()
        );
        return (
          model.isImageGenerationModel !== true &&
          inputs.includes('text') &&
          inputs.every((m) => m === 'text' || m === 'tools') &&
          outputs.includes('text') &&
          outputs.every((m) => m === 'text')
        );
      })
      .filter((model) => {
        if (!options.excludeProviderPrefixes || options.excludeProviderPrefixes.length === 0) {
          return true;
        }
        return !options.excludeProviderPrefixes.some((prefix) => model.id.startsWith(prefix));
      })
      .filter((model) => !options.excludeIds?.includes(model.id))
      .filter((model) => !options.requireTools || model.supportsTools !== false)
      .filter((model) => {
        if (options.modelFamily && familyOf(model) !== options.modelFamily.toLowerCase())
          return false;
        if (
          options.excludeFamilies?.length &&
          options.excludeFamilies.map((f) => f.toLowerCase()).includes(familyOf(model))
        )
          return false;
        return true;
      })
      .sort((a, b) =>
        this.compareForAutoSelection(
          a,
          b,
          options.preferFastNonReasoning === true || options.routingRole === 'fast-extract',
          options.requireTools === true,
          options.routingRole === 'deep-judge'
        )
      );

    return filtered[0] ?? null;
  }

  /**
   * 기본 카탈로그 외 시드 모델(OpenCode/Gemini)을 합친다 (중복 제거 + 최신순 정렬).
   * OpenCode는 Zen 실시간 목록이 있으면 그것을, 없으면 정적 시드를 쓴다.
   */
  private withImageModels(
    models: FreeModelMeta[],
    openCodeLiveModels?: FreeModelMeta[]
  ): FreeModelMeta[] {
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    const openCodeModels =
      openCodeLiveModels && openCodeLiveModels.length > 0
        ? openCodeLiveModels
        : buildOpenCodeFreeModels(Date.now());
    for (const model of openCodeModels) {
      if (!byId.has(model.id)) byId.set(model.id, model);
    }
    // Gemini 시드는 키 유무와 무관하게 항상 노출한다(OpenRouter 무료 카탈로그와 같은 방식).
    // 키는 Supabase 게이트웨이 UI에서 provider=gemini로 등록하며,
    // 키가 없으면 명시 요청이 GATEWAY_ALL_EXHAUSTED로 끝날 뿐 자동 선택에는 들어가지 않는다.
    for (const model of buildGeminiFreeModels(Date.now())) {
      if (!byId.has(model.id)) byId.set(model.id, model);
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  private withFrontendExtraModels(
    models: FreeModelMeta[],
    frontendExtras: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (frontendExtras.length === 0) return models;
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of frontendExtras) {
      if (!byId.has(model.id)) byId.set(model.id, model);
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  private trainingRiskRank(model: FreeModelMeta): number {
    if (model.dataPolicy?.training === false) return 0;
    if (model.dataPolicy?.training === true) return 2;
    return 1;
  }

  private canDisableReasoning(model: FreeModelMeta): boolean {
    if (model.reasoningMandatory === true) return false;
    if (model.supportedEfforts?.length && !model.supportedEfforts.includes('none')) return false;
    return true;
  }

  private compareForAutoSelection(
    a: FreeModelMeta,
    b: FreeModelMeta,
    preferFastNonReasoning = false,
    requireTools = false,
    preferIntelligence = false
  ): number {
    if (requireTools) {
      const toolsA = a.supportsTools === true ? 0 : 1;
      const toolsB = b.supportsTools === true ? 0 : 1;
      if (toolsA !== toolsB) return toolsA - toolsB;
    }

    if (preferIntelligence) {
      // deep-judge: 지능지수 최우선 (속도/최신성보다 판독 품질을 본다).
      const intelA = a.intelligenceIndex ?? -1;
      const intelB = b.intelligenceIndex ?? -1;
      if (intelA !== intelB) return intelB - intelA;
      const codingA = a.codingIndex ?? -1;
      const codingB = b.codingIndex ?? -1;
      if (codingA !== codingB) return codingB - codingA;
      const agenticA = a.agenticIndex ?? -1;
      const agenticB = b.agenticIndex ?? -1;
      if (agenticA !== agenticB) return agenticB - agenticA;
    }

    if (preferFastNonReasoning) {
      const noReasonA = this.canDisableReasoning(a) ? 0 : 1;
      const noReasonB = this.canDisableReasoning(b) ? 0 : 1;
      if (noReasonA !== noReasonB) return noReasonA - noReasonB;

      const speedA = a.speedTokensPerSecond ?? 0;
      const speedB = b.speedTokensPerSecond ?? 0;
      if (speedA !== speedB) return speedB - speedA;

      const latA = a.latencyMs && a.latencyMs > 0 ? a.latencyMs : Number.MAX_SAFE_INTEGER;
      const latB = b.latencyMs && b.latencyMs > 0 ? b.latencyMs : Number.MAX_SAFE_INTEGER;
      if (latA !== latB) return latA - latB;
    }

    const riskA = this.trainingRiskRank(a);
    const riskB = this.trainingRiskRank(b);
    if (riskA !== riskB) return riskA - riskB;

    const daysA = a.daysAgo ?? 9999;
    const daysB = b.daysAgo ?? 9999;
    if (daysA !== daysB) return daysA - daysB;

    const intelA = a.intelligenceIndex ?? -1;
    const intelB = b.intelligenceIndex ?? -1;
    if (intelA !== intelB) return intelB - intelA;

    const codingA = a.codingIndex ?? -1;
    const codingB = b.codingIndex ?? -1;
    if (codingA !== codingB) return codingB - codingA;

    const agenticA = a.agenticIndex ?? -1;
    const agenticB = b.agenticIndex ?? -1;
    if (agenticA !== agenticB) return agenticB - agenticA;

    const contextA = a.contextLength ?? 0;
    const contextB = b.contextLength ?? 0;
    if (contextA !== contextB) return contextB - contextA;

    const speedA = a.speedTokensPerSecond ?? 0;
    const speedB = b.speedTokensPerSecond ?? 0;
    if (speedA !== speedB) return speedB - speedA;

    return (a.name ?? '').localeCompare(b.name ?? '');
  }

  private isGuardrailModel(model: FreeModelMeta): boolean {
    const haystack = `${model.id} ${model.name} ${model.intelligenceTier ?? ''}`.toLowerCase();
    return (
      haystack.includes('content-safety') ||
      haystack.includes('content safety') ||
      haystack.includes('guardrail') ||
      haystack.includes('안전성') ||
      // scaledown/toolcall:free처럼 도구 배열이 필수인 모델은 일반 채팅 자동
      // 후보에 넣으면 400만 내고 다음 스텝에서도 1순위로 다시 뽑힌다.
      haystack.includes('toolcall') ||
      haystack.includes('tool-call') ||
      haystack.includes('tool call')
    );
  }

  private getProviderTag(modelId: string): string {
    if (this.isOrcaRouterFreeModel(modelId)) return 'orcarouter';
    if (this.isKiloFreeModel(modelId)) return 'kilo';
    if (this.isVaayaFreeModel(modelId)) return 'vaaya';
    if (this.isSandbaseModel(modelId)) return 'sandbase';
    if (this.isTokenharborModel(modelId)) return 'tokenharbor';
    if (this.isMoonmathModel(modelId)) return 'moonmath';
    if (this.isNagaModel(modelId)) return 'naga';
    if (this.isXkiroModel(modelId)) return 'xkiro';
    if (modelId.startsWith('opencode/')) return 'opencode';
    if (modelId.startsWith('gemini-')) return 'gemini';
    const [provider] = modelId.split('/');
    return provider || 'unknown';
  }

  /**
   * Zen 실시간 카탈로그를 조회해 무료 채팅 모델 메타를 만든다.
   * 엔드포인트가 키 없이도 모델 목록을 내려주므로 인증 헤더 없이 조회한다.
   * 실패/빈 결과면 빈 배열을 돌려주고, 호출부는 정적 시드로 폴백한다.
   */
  async fetchOpenCodeLiveModels(): Promise<FreeModelMeta[]> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(ZEN_MODELS_URL, {
        headers: { 'User-Agent': 'ReportistGateway/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      return buildOpenCodeLiveModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * OrcaRouter 공개 카탈로그를 조회해 무료 모델 메타를 만든다.
   * 공개 목록이라 키 없이도 조회된다. 실패하면 빈 배열을 돌려줘 나머지 카탈로그를 막지 않는다.
   */
  async fetchOrcaRouterFreeModels(): Promise<FreeModelMeta[]> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(ORCAROUTER_MODELS_URL, {
        headers: { 'User-Agent': 'ReportistGateway/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      return buildOrcaRouterFreeModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * Kilo 공개 카탈로그를 조회해 무료 모델 메타를 만든다.
   * 공개 목록이라 키 없이도 조회된다. 실패하면 빈 배열을 돌려줘 나머지 카탈로그를 막지 않는다.
   */
  async fetchKiloFreeModels(): Promise<FreeModelMeta[]> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(KILO_MODELS_URL, {
        headers: { 'User-Agent': 'ReportistGateway/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      // 카탈로그 멤버십은 텍스트 출력 필터 이전의 무료 행 전체를 기준으로 기록한다
      // (ProviderModelCatalog.listKilo와 동일 기준).
      const freeIds: string[] = [];
      for (const raw of rows) {
        const record = zenRecord(raw);
        const id = typeof record.id === 'string' ? record.id.trim() : '';
        if (id && isFreeKiloModel(record)) freeIds.push(id);
      }
      if (freeIds.length > 0) this.noteKiloFreeModels(freeIds);
      return buildKiloFreeModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * Vaaya 공개 카탈로그를 조회해 무료 모델 메타를 만든다.
   * 공개 목록이라 키 없이도 조회된다. 실패하면 빈 배열을 돌려줘 나머지 카탈로그를 막지 않는다.
   */
  async fetchVaayaFreeModels(): Promise<FreeModelMeta[]> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(VAAYA_MODELS_URL, {
        headers: { 'User-Agent': 'ReportistGateway/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      return buildVaayaFreeModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * SandBase 언어 모델 카탈로그를 조회해 메타를 만든다.
   * 목록 조회는 인증이 필수라 등록된 SandBase 키가 없으면 네트워크를 타지 않고 빈 목록을
   * 돌려준다 (키 해석기는 ProxyService가 등록한다). 실패해도 나머지 카탈로그를 막지 않는다.
   */
  async fetchSandbaseModels(apiKeyOverride?: string): Promise<FreeModelMeta[]> {
    const apiKey = apiKeyOverride?.trim() || this.sandbaseKeyResolver?.()?.trim() || null;
    if (!apiKey) return [];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(SANDBASE_MODELS_URL, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': 'ReportistGateway/1.0',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] } | unknown[];
      const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      return buildSandbaseModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * TokenHarbor 카탈로그를 조회해 무료 모델 메타를 만든다.
   * 목록 조회는 인증이 필수라 등록된 TokenHarbor 키가 없으면 빈 목록을 돌려준다.
   * 실패해도 나머지 카탈로그를 막지 않는다.
   */
  async fetchTokenharborModels(apiKeyOverride?: string): Promise<FreeModelMeta[]> {
    const apiKey = apiKeyOverride?.trim() || this.tokenharborKeyResolver?.()?.trim() || null;
    if (!apiKey) return [];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(TOKENHARBOR_MODELS_URL, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': 'ReportistGateway/1.0',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] } | unknown[];
      const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      return buildTokenharborFreeModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * MoonMath(Zro) 카탈로그를 조회해 메타를 만든다.
   * 목록 조회는 인증이 필수라 등록된 MoonMath 키가 없으면 빈 목록을 돌려준다.
   */
  async fetchMoonmathModels(apiKeyOverride?: string): Promise<FreeModelMeta[]> {
    const apiKey = apiKeyOverride?.trim() || this.moonmathKeyResolver?.()?.trim() || null;
    if (!apiKey) return [];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(MOONMATH_MODELS_URL, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': 'ReportistGateway/1.0',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] } | unknown[];
      const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      return buildMoonmathModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * Naga 공개 카탈로그를 조회해 무료 모델 메타를 만든다.
   * 공개 목록이라 키 없이도 조회된다. 실패하면 빈 목록으로 진행한다.
   */
  async fetchNagaFreeModels(): Promise<FreeModelMeta[]> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(NAGA_MODELS_URL, {
        headers: { 'User-Agent': 'ReportistGateway/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      return buildNagaFreeModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /**
   * xKiro 공개 카탈로그를 조회해 무료 모델 메타를 만든다.
   * 공개 목록이라 키 없이도 조회된다. 실패하면 빈 목록으로 진행한다.
   */
  async fetchXkiroFreeModels(): Promise<FreeModelMeta[]> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(XKIRO_MODELS_URL, {
        headers: { 'User-Agent': 'ReportistGateway/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      return buildXkiroFreeModels(Date.now(), rows);
    } catch {
      return [];
    }
  }

  /** Vaaya 무료 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeVaayaFreeModels(
    models: FreeModelMeta[],
    vaayaModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (vaayaModels.length === 0) return models;
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of vaayaModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.vaayaFreeIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  /** SandBase 언어 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeSandbaseModels(
    models: FreeModelMeta[],
    sandbaseModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (sandbaseModels.length === 0) return models;
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of sandbaseModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.sandbaseIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  /** TokenHarbor 무료 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeTokenharborFreeModels(
    models: FreeModelMeta[],
    tokenharborModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (tokenharborModels.length === 0) return models;
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of tokenharborModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.tokenharborIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  /** MoonMath 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeMoonmathModels(
    models: FreeModelMeta[],
    moonmathModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (moonmathModels.length === 0) return models;
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of moonmathModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.moonmathIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  /** Naga 무료 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeNagaFreeModels(
    models: FreeModelMeta[],
    nagaModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (nagaModels.length === 0) return models;
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of nagaModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.nagaIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  /** xKiro 무료 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeXkiroFreeModels(
    models: FreeModelMeta[],
    xkiroModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (xkiroModels.length === 0) return models;
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of xkiroModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.xkiroIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  /** OrcaRouter까지 합쳐진 목록에 Kilo/Vaaya/SandBase/TokenHarbor/MoonMath/Naga/xKiro 전용 모델을 이어 합친다 (getFreeModels 병합 체인 공통화). */
  private mergeAllProviderFreeModels(
    modelsWithOrca: FreeModelMeta[],
    kiloModels: FreeModelMeta[],
    vaayaModels: FreeModelMeta[],
    sandbaseModels: FreeModelMeta[],
    tokenharborModels: FreeModelMeta[],
    moonmathModels: FreeModelMeta[],
    nagaModels: FreeModelMeta[],
    xkiroModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    const withKilo = this.mergeKiloFreeModels(modelsWithOrca, kiloModels);
    const withVaaya = this.mergeVaayaFreeModels(withKilo, vaayaModels);
    const withSandbase = this.mergeSandbaseModels(withVaaya, sandbaseModels);
    const withTokenharbor = this.mergeTokenharborFreeModels(withSandbase, tokenharborModels);
    const withMoonmath = this.mergeMoonmathModels(withTokenharbor, moonmathModels);
    const withNaga = this.mergeNagaFreeModels(withMoonmath, nagaModels);
    return this.mergeXkiroFreeModels(withNaga, xkiroModels);
  }

  /** OpenRouter 조회 실패/폴백 시 카탈로그 멤버십에 폴백 id를 보강한다. */
  private noteOpenRouterFallbackCatalog(extraModels: FreeModelMeta[] = []): void {
    this.noteOpenRouterModels(FALLBACK_FREE_MODELS.map((model) => model.id));
    this.noteOpenRouterModels(extraModels.map((model) => model.id));
  }

  /** Kilo 무료 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeKiloFreeModels(
    models: FreeModelMeta[],
    kiloModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (kiloModels.length === 0) return models;
    this.noteKiloFreeModels(kiloModels.map((model) => model.id));
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of kiloModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.kiloFreeIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  /**
   * AA 지표가 비어 있는 모델을 같은 모델의 지표로 채운다 (유료 쌍둥이 행,
   * OpenCode/Gemini 등 다른 표기의 같은 모델). 이미 지표가 있는 모델은 그대로 둔다.
   */
  private withIntelligenceBenchmarks(models: FreeModelMeta[]): FreeModelMeta[] {
    if (this.intelligenceBenchmarks.size === 0) return models;
    return models.map((model) => {
      if (typeof model.intelligenceIndex === 'number') return model;
      const hit = lookupIntelligence(this.intelligenceBenchmarks, model.id, model.name);
      if (!hit) return model;
      return {
        ...model,
        intelligenceIndex: hit.intelligenceIndex,
        codingIndex: model.codingIndex ?? hit.codingIndex,
        agenticIndex: model.agenticIndex ?? hit.agenticIndex,
      };
    });
  }

  /** OrcaRouter 무료 모델을 카탈로그에 합친다 (중복 제거 + 최신순 정렬 + 출처 기록). */
  private mergeOrcaRouterModels(
    models: FreeModelMeta[],
    orcaModels: FreeModelMeta[]
  ): FreeModelMeta[] {
    if (orcaModels.length === 0) return models;
    this.noteOrcaRouterCatalogModels(orcaModels.map((model) => model.id));
    const byId = new Map<string, FreeModelMeta>();
    for (const model of models) byId.set(model.id, model);
    for (const model of orcaModels) {
      if (!byId.has(model.id)) {
        byId.set(model.id, model);
        this.orcarouterFreeIds.add(model.id);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.created - a.created);
  }

  private async fetchOpenRouterLiveCatalog(): Promise<OpenRouterLiveCatalog> {
    const perfByModel = new Map<string, ModelPerfMetric>();
    const extraFreeModels: FreeModelMeta[] = [];
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const res = await fetch('https://openrouter.ai/api/frontend/v1/models/find?max_price=0', {
        headers: {
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) return { perfByModel, extraFreeModels };

      const json = (await res.json()) as {
        data?: {
          endpoint_perf?: Record<string, { p50_throughput?: number; p50_latency?: number }>;
          models?: Array<{
            slug?: string;
            name?: string;
            description?: string;
            created_at?: string;
            updated_at?: string;
            input_modalities?: string[];
            output_modalities?: string[];
            context_length?: number;
            endpoint?: {
              id?: string;
              model_variant_slug?: string;
              provider_display_name?: string;
              provider_info?: { dataPolicy?: Record<string, unknown> };
              data_policy?: Record<string, unknown>;
              supported_parameters?: string[];
            };
            data_policy?: Record<string, unknown>;
            supports_reasoning?: boolean;
          }>;
        };
      };
      const perfMap = json.data?.endpoint_perf ?? {};
      const models = Array.isArray(json.data?.models) ? json.data.models : [];

      for (const model of models) {
        const endpointId = model.endpoint?.id as string | undefined;
        const perf = endpointId ? perfMap[endpointId] : undefined;
        const rawDataPolicy =
          model.endpoint?.provider_info?.dataPolicy ??
          model.endpoint?.data_policy ??
          model.data_policy;

        const dataPolicy = rawDataPolicy
          ? {
              training:
                typeof rawDataPolicy.training === 'boolean' ? rawDataPolicy.training : undefined,
              trainingOpenRouter:
                typeof rawDataPolicy.trainingOpenRouter === 'boolean'
                  ? rawDataPolicy.trainingOpenRouter
                  : undefined,
              retainsPrompts:
                typeof rawDataPolicy.retainsPrompts === 'boolean'
                  ? rawDataPolicy.retainsPrompts
                  : undefined,
              retentionDays:
                typeof rawDataPolicy.retentionDays === 'number'
                  ? rawDataPolicy.retentionDays
                  : ((rawDataPolicy.prompt_retention_days as number | null | undefined) ?? null),
              safetyRetention:
                typeof rawDataPolicy.safetyRetention === 'boolean'
                  ? rawDataPolicy.safetyRetention
                  : undefined,
            }
          : undefined;

        const speed =
          perf?.p50_throughput != null && Number.isFinite(perf.p50_throughput)
            ? Math.round(perf.p50_throughput)
            : 0;
        const latency =
          perf?.p50_latency != null && Number.isFinite(perf.p50_latency)
            ? Math.round(perf.p50_latency)
            : 0;

        if (model.slug && (speed || latency || dataPolicy)) {
          const entry: ModelPerfMetric = {
            speedTokensPerSecond: speed,
            latencyMs: latency,
            dataPolicy,
          };
          perfByModel.set(model.slug, entry);
          perfByModel.set(`${model.slug}:free`, entry);
          perfByModel.set(model.slug.replace(/:free$/i, ''), entry);
        }

        const outputModalities =
          Array.isArray(model.output_modalities) && model.output_modalities.length > 0
            ? model.output_modalities
            : ['text'];
        const outputsText = outputModalities.includes('text');
        if (outputsText) continue;

        const modelId = model.endpoint?.model_variant_slug || model.slug;
        if (!modelId || !modelId.endsWith(':free')) continue;

        const inputModalities =
          Array.isArray(model.input_modalities) && model.input_modalities.length > 0
            ? model.input_modalities
            : ['text'];
        const modality = `${inputModalities.join('+')}->${outputModalities.join('+')}`;
        const createdAt = model.created_at || model.updated_at;
        const createdDateObj = createdAt ? new Date(createdAt) : new Date();
        const createdMs = Number.isFinite(createdDateObj.getTime())
          ? createdDateObj.getTime()
          : Date.now();
        const createdSec = Math.floor(createdMs / 1000);
        const daysAgo = Math.max(0, Math.floor((Date.now() - createdMs) / (24 * 60 * 60 * 1000)));
        const createdDate = new Date(createdMs).toISOString().split('T')[0];
        const contextLength = typeof model.context_length === 'number' ? model.context_length : 0;
        const contextLengthFormatted = contextLength > 0 ? `${contextLength} tokens` : '-';
        const supportedParameters = model.endpoint?.supported_parameters ?? [];
        const providerName = model.endpoint?.provider_display_name ?? 'OpenRouter';
        const name = model.name || modelId;
        const description = model.description || '';
        const { intelligenceTier, parametersSummary } = this.deriveModelIntelligence(
          modelId,
          name,
          description,
          null
        );

        extraFreeModels.push({
          id: modelId,
          name,
          providerName,
          created: createdSec,
          createdDate,
          daysAgo,
          contextLength,
          contextLengthFormatted,
          description,
          modality,
          inputModalities,
          outputModalities,
          supportsReasoning: Boolean(model.supports_reasoning),
          supportsTools: supportedParameters.includes('tools'),
          supportsStructuredOutput:
            supportedParameters.includes('structured_outputs') ||
            supportedParameters.includes('response_format'),
          dataPolicy,
          speedTokensPerSecond: speed || null,
          latencyMs: latency || null,
          intelligenceIndex: null,
          codingIndex: null,
          agenticIndex: null,
          intelligenceTier,
          parametersSummary,
          supportedParameters,
        });
      }
    } catch {
      // 실시간 메트릭 실패 시 기본 데이터만 사용
    }
    return { perfByModel, extraFreeModels };
  }

  private deriveModelIntelligence(
    id: string,
    _name: string,
    desc: string,
    _intelIndex?: number | null
  ): { intelligenceTier: string; parametersSummary: string; providerName: string } {
    const lowerDesc = desc.toLowerCase();
    const [providerPrefix] = id.split('/');

    let providerName = providerPrefix;
    if (providerPrefix === 'nvidia') providerName = 'NVIDIA';
    else if (providerPrefix === 'google') providerName = 'Google DeepMind';
    else if (providerPrefix === 'cohere') providerName = 'Cohere';
    else if (providerPrefix === 'liquid') providerName = 'Liquid AI';
    else if (providerPrefix === 'poolside') providerName = 'Poolside';
    else if (providerPrefix === 'thinkingmachines') providerName = 'Thinking Machines Lab';
    else if (providerPrefix === 'xingchen-agi') providerName = 'XingChen (TeleAI)';
    else if (providerPrefix === 'recursive') providerName = 'Recursive';
    else if (providerPrefix === 'dots-studio') providerName = 'Dots Studio';

    let parametersSummary = 'N/A';
    // 파라미터 감지 (예: 120B, 550B, 40B out of 2.5B, etc.)
    const paramMatch = desc.match(/(\d+(?:\.\d+)?B)(?:-A(\d+(?:\.\d+)?B))?/i);
    const activeMatch = desc.match(
      /(\d+(?:\.\d+)?B)\s+active(?:\s+parameters)?\s+out\s+of\s+(\d+(?:\.\d+)?B)/i
    );

    if (activeMatch) {
      parametersSummary = `${activeMatch[2]} (활성 ${activeMatch[1]})`;
    } else if (paramMatch) {
      if (paramMatch[2]) {
        parametersSummary = `${paramMatch[1]} (활성 ${paramMatch[2]})`;
      } else {
        parametersSummary = paramMatch[1];
      }
    }

    let intelligenceTier = '범용 언어 모델';
    if (lowerDesc.includes('coding agent') || lowerDesc.includes('coding')) {
      intelligenceTier = '코딩 에이전트 특화';
    } else if (
      lowerDesc.includes('multimodal') ||
      lowerDesc.includes('image') ||
      lowerDesc.includes('video')
    ) {
      intelligenceTier = '멀티모달 시각 추론';
    } else if (lowerDesc.includes('reasoning') || lowerDesc.includes('thinking')) {
      intelligenceTier = '심층 논리 추론';
    } else if (lowerDesc.includes('compact') || lowerDesc.includes('lightweight')) {
      intelligenceTier = '초경량 고속';
    }

    // 유명 모델 특별 레이블링
    if (id.includes('nemotron-3-ultra')) {
      intelligenceTier = '초대형 550B 프론티어 추론';
    } else if (id.includes('nemotron-3.5-super-vl')) {
      intelligenceTier = '플래그십 120B 멀티모달 & 1M 윈도우';
    } else if (id.includes('inkling') && !id.includes('small')) {
      intelligenceTier = '거대 975B MoE 플래그십';
    } else if (id.includes('laguna-s')) {
      intelligenceTier = '최상위 코딩 에이전트 118B';
    } else if (id.includes('flint')) {
      intelligenceTier = '에이전트 특화 MoE (40B/2.5B)';
    }

    return { intelligenceTier, parametersSummary, providerName };
  }
}

export const modelService = new ModelService();
