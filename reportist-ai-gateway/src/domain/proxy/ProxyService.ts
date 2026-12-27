// ProxyService.ts - LLM 요청 프록시 핵심 엔진

import { env } from '../../config/env.ts';
import { type ErrorLogService, errorLogService } from '../error-log/ErrorLogService.ts';
import { CooldownManager } from '../key-rotator/CooldownManager.ts';
import { ErrorClassifier } from '../key-rotator/ErrorClassifier.ts';
import { KeyRotator } from '../key-rotator/KeyRotator.ts';
import { QuotaManager } from '../key-rotator/QuotaManager.ts';
import { type StoredKeyEntry, SupabaseKeyStore } from '../key-rotator/SupabaseKeyStore.ts';
import {
  isPublicModelAlias,
  modelService,
  speechLanguageOptionForModel,
  toMoonmathUpstreamModelId,
  toNagaUpstreamModelId,
  toSandbaseUpstreamModelId,
  toTokenharborUpstreamModelId,
  toXkiroUpstreamModelId,
} from '../models/ModelService.ts';
import {
  HUGGINGFACE_MUSIC_MODEL_ID,
  callHuggingFaceMusic,
  normalizeHuggingFaceMusicModel,
  validateMusicInput,
} from '../music/HuggingFaceMusic.ts';
import {
  HuggingFaceQuotaCache,
  type HuggingFaceQuotaResult,
  type HuggingFaceZeroGpuQuota,
  computeZeroGpuUsageDelta,
  formatMusicLogDetail,
  formatVideoLogDetail,
  huggingFaceQuotaCache,
  isFreeTierZeroGpuExhausted,
} from '../music/HuggingFaceQuota.ts';
import { requestLogService } from '../request-log/RequestLogService.ts';
import type {
  ChatMessage,
  ChatRequest,
  ChatResponse,
  ErrorCategory,
  GatewayAttempt,
  GatewayError,
  GeneratedImageData,
  ImageGenerationRequest,
  ImageGenerationResponse,
  KeySlot,
  LLMProvider,
  MessageContentPart,
  ModelConfig,
  MusicGenerationRequest,
  MusicGenerationResult,
  MusicGpuUsage,
  SpeechGenerationRequest,
  SpeechGenerationResult,
  TranscriptionRequest,
  TranscriptionResponse,
  UserPassThroughConfig,
  VideoGenerationRequest,
  VideoGenerationResult,
  ZeroGpuUsage,
} from '../types.ts';
import { FALLBACK_CHAIN } from '../types.ts';
import {
  HUGGINGFACE_VIDEO_MODEL_ID,
  HUGGINGFACE_VIDEO_RESERVED_GPU_SECONDS,
  callHuggingFaceVideo,
  normalizeHuggingFaceVideoModel,
  validateVideoInput,
} from '../video/HuggingFaceVideo.ts';
import {
  type OutputLanguage,
  extractMessageText,
  isExpectedLanguageOutput,
} from './OutputLanguageGuard.ts';
import { deriveSessionKeyFromChatRequest } from './SessionKey.ts';
import { AnthropicAdapter } from './adapters/AnthropicAdapter.ts';
import { GeminiAdapter } from './adapters/GeminiAdapter.ts';
import type { ILLMAdapter } from './adapters/ILLMAdapter.ts';
import { OpenAICompatAdapter } from './adapters/OpenAICompatAdapter.ts';

const OPENCODE_PUBLIC_KEY = 'public';
// 공개 별칭 스티키 라우팅 상태 상한과 유휴 만료(프롬프트 캐시 재사용 창).
const STICKY_ROUTE_MAX_ENTRIES = 5000;
const STICKY_ROUTE_TTL_MS = 60 * 60_000;

interface StickyRoute {
  targetModel: string;
  provider: LLMProvider;
  key: string;
  lastUsedAt: number;
}

interface StickyRoutingInfo {
  stickyKey: string;
  /** 공개 별칭 후보 원본 ID (업스트림 변환 전 모델 ID). */
  stickyTargetModel: string;
  preferredProvider?: LLMProvider;
  preferredKey?: string;
}

function isReasoningDisabledEffort(effort: string | undefined): boolean {
  if (!effort) return false;
  const lower = effort.trim().toLowerCase();
  return lower === 'none' || lower === 'off' || lower === '기본' || lower === '끄기';
}

// Claude Code 등 Anthropic 호환 클라이언트가 기본 모델명을 지정하지 않을 때 보내는
// Claude 모델 계열 접두. 게이트웨이 무료 풀에는 Claude 모델이 없으므로 기본 공개 별칭으로 호환 라우팅한다.
const DEFAULT_COMPAT_PUBLIC_ALIAS = 'deepseek-4.1';
function isClaudeModelName(modelId: string): boolean {
  return /^claude[-/]/i.test(modelId.trim());
}

// Vaaya 업스트림 요청 본문 상한 (413 "Request body exceeds 512KB").
const VAAYA_MAX_REQUEST_BYTES = 512 * 1024;

// 서로 다른 키가 연달아 가드레일에 거부되면 모델 자체가 이 키 풀에서 막힌 것이므로
// 모델 단위로 짧게 차단하고 다음 후보로 넘어간다. (단일 키 거부는 키만 건너뛴다.)
const GUARDRAIL_ESCALATION_KEY_COUNT = 2;
const GUARDRAIL_MODEL_BLOCK_MS = 60 * 60_000;
// 같은 키가 짧은 시간에 여러 번 거부되면 정책이 바뀌지 않는 한 계속 거부되므로 하루로 늘린다.
const GUARDRAIL_KEY_REJECTION_LIMIT = 3;
const GUARDRAIL_KEY_LONG_BLOCK_MS = 24 * 60 * 60_000;

// 공유 운명(shared-fate) 회로 차단기.
// 인증 실패/일일 소진/RPM은 키별로도 발생할 수 있지만, 서로 다른 키가 짧은 시간 안에
// 같은 사유로 연달아 실패하면 키 문제가 아니라 제공사·브리지·워크스페이스·IP 등
// 전 키가 공유하는 한도에 걸린 것일 확률이 높다. 이때 남은 키 전부를 순회하면
// 요청 한 번으로 전 키가 쿨다운/일일 소진으로 찍혀 여유 용량이 통째로 사라진다.
// 그래서 서로 다른 키 2개가 실패하면 모델 회로를 열어 잠시 멈추고, 남은 키는
// 건드리지 않은 채 다음 요청에서 다시 검증(half-open)한다.
const SHARED_FATE_ESCALATION_KEY_COUNT = 2;
const SHARED_FAILURE_WINDOW_MS = 10 * 60_000;
// 인증 실패 키 1개당 차단 시간. 이전처럼 6시간으로 찍으면 브리지 일시 장애 한 번에
// 전 키가 반나절씩 죽는다. 2번째 키 실패 시 회로가 열리고, 성공하면 즉시 복구된다.
const AUTH_KEY_COOLDOWN_MS = 30 * 60_000;
const AUTH_CIRCUIT_MS = 30 * 60_000;
const DAILY_CIRCUIT_MS = 30 * 60_000;
const RPM_CIRCUIT_MS = 5 * 60_000;
// opencode 직접 경로의 요청당 최대 키 시도 수. 회로 차단과 함께 이중으로 막는다.
const OPENCODE_MAX_KEYS_PER_REQUEST = 6;

interface FailureOutcome {
  distinctKeys: number;
  keyFailures: number;
  circuitOpened: boolean;
}

const DEFAULT_FAILURE_OUTCOME: FailureOutcome = {
  distinctKeys: 1,
  keyFailures: 1,
  circuitOpened: false,
};

export interface HuggingFaceKeyQuotaItem {
  id?: string;
  alias: string | null;
  masked: string;
  hash: string;
  enabled: boolean;
  ok: boolean;
  baseSeconds: number | null;
  remainingSeconds: number | null;
  usedSeconds: number | null;
  overquotaUsedSeconds: number | null;
  resetsAt: string | null;
  fetchedAt: string | null;
  error: string | null;
  locallyBlocked: boolean;
  activeRequests: number;
  selectedNext: boolean;
}

export interface HuggingFaceQuotaSummary {
  totalBaseSeconds: number;
  totalRemainingSeconds: number;
  totalUsedSeconds: number;
  totalOverquotaUsedSeconds: number;
  keyCount: number;
  queriedOkCount: number;
  availableKeyCount: number;
  exhaustedKeyCount: number;
  bestKeyHash: string | null;
  fetchedAt: string;
  keys: HuggingFaceKeyQuotaItem[];
}

export class ProxyService {
  private readonly rotator: KeyRotator;
  private readonly cooldown: CooldownManager;
  private readonly classifier: ErrorClassifier;
  private readonly quota: QuotaManager;
  private readonly hfQuota: HuggingFaceQuotaCache;
  private readonly errorLogger: ErrorLogService;
  private readonly adapters: Map<LLMProvider, ILLMAdapter>;
  // Supabase 키 스토어 (키의 유일한 출처는 DB). 런타임에 키 목록이 바뀌면 refreshKeyPools가 큐/슬롯을 교체한다.
  private readonly keyStore: SupabaseKeyStore;
  // 교차(Interleaving) 통합 슬롯 풀
  private slots: KeySlot[];
  private slotIndex = 0;
  private opencodeIndex = 0;
  private geminiIndex = 0;
  // 명시 선택 전용 직통 제공사들의 키 라운드로빈 커서 (제공자별).
  private readonly directCursors = new Map<LLMProvider, number>();
  // 공개 별칭 후보 풀의 로드밸런싱/페일오버 순서용 커서 (별칭별).
  private readonly aliasCursors = new Map<string, number>();
  // 세션/대화별로 최근 성공한 공개 별칭 라우트(모델·제공사·키)를 기억해 프롬프트 캐시를 재사용한다.
  private readonly stickyRoutes = new Map<string, StickyRoute>();
  private autoModelCursor = 0;
  // 콜드 스타트 재시도 추적 (provider:modelId)
  private readonly coldStartTried = new Set<string>();
  // 정상 보정 동작이므로 모델별로 한 번만 로그한다.
  private readonly reasoningStrippedModels = new Set<string>();

  constructor(
    errorLogger?: ErrorLogService,
    customProviders?: Array<{ provider: LLMProvider; keys: string[] }>
  ) {
    this.errorLogger = errorLogger ?? errorLogService;
    // 키는 DB에서만 가져온다. 시드 제공사(테스트)가 주어진 경우에만 DB 갱신을 끄고 그 풀을 그대로 쓴다.
    this.keyStore = new SupabaseKeyStore({
      enabled: customProviders ? false : undefined,
      initialKeys: customProviders,
    });
    this.rotator = new KeyRotator([
      { provider: 'openrouter', keys: this.keyStore.getKeys('openrouter') },
      { provider: 'kilo', keys: this.keyStore.getKeys('kilo') },
      { provider: 'cline', keys: this.keyStore.getKeys('cline') },
      { provider: 'gemini', keys: this.keyStore.getKeys('gemini') },
      { provider: 'opencode', keys: this.getOpenCodeKeys() },
      { provider: 'orcarouter', keys: this.keyStore.getKeys('orcarouter') },
      { provider: 'vaaya', keys: this.keyStore.getKeys('vaaya') },
      { provider: 'sandbase', keys: this.keyStore.getKeys('sandbase') },
      { provider: 'tokenharbor', keys: this.keyStore.getKeys('tokenharbor') },
      { provider: 'moonmath', keys: this.keyStore.getKeys('moonmath') },
      { provider: 'naga', keys: this.keyStore.getKeys('naga') },
      { provider: 'xkiro', keys: this.keyStore.getKeys('xkiro') },
      { provider: 'huggingface', keys: this.keyStore.getKeys('huggingface') },
    ]);
    // SandBase 목록 조회는 인증이 필요해 ModelService가 단독으로는 카탈로그를 만들 수 없다.
    // 이 스토어의 첫 SandBase 키를 해석기로 등록해 getFreeModels가 /v1/models에 합치게 한다.
    modelService.setSandbaseKeyResolver(() => this.keyStore.getKeys('sandbase')[0] ?? null);
    // TokenHarbor/MoonMath 목록 조회도 인증이 필수라 같은 방식으로 키를 공급한다.
    modelService.setTokenharborKeyResolver(() => this.keyStore.getKeys('tokenharbor')[0] ?? null);
    modelService.setMoonmathKeyResolver(() => this.keyStore.getKeys('moonmath')[0] ?? null);

    this.cooldown = new CooldownManager();
    this.classifier = new ErrorClassifier();
    this.quota = new QuotaManager();
    this.hfQuota = customProviders ? new HuggingFaceQuotaCache() : huggingFaceQuotaCache;

    this.adapters = new Map();
    this.initializeAdapters();

    // 3개 제공사(OpenRouter, Kilo, OrcaRouter)의 키들을 교차 배치한 통합 슬롯 풀 구성 (Cline은 스트리밍 불안정으로 제외)
    // Vaaya/SandBase/TokenHarbor/MoonMath/Naga/xKiro는 선불 지갑·예산 과금 제공사라 통합 풀에 넣지 않는다: 임의의 OpenRouter 슬러그를 유료로
    // 라우팅할 수 있어 자동 선택/일반 요청이 지갑 잔액을 몰래 소진할 수 있다. 명시 선택만 직통한다.
    this.slots = this.buildInterleavedSlots(customProviders);
  }

  private buildInterleavedSlots(
    customProviders?: Array<{ provider: LLMProvider; keys: string[] }>
  ): KeySlot[] {
    // 통합 슬롯 풀은 OpenRouter/Kilo/OrcaRouter만 포함한다 (시드에 다른 제공사가 있어도 슬롯에는 넣지 않는다).
    const providers: Array<{ provider: LLMProvider; keys: string[] }> = (
      customProviders ?? [
        { provider: 'openrouter', keys: this.keyStore.getKeys('openrouter') },
        { provider: 'kilo', keys: this.keyStore.getKeys('kilo') },
        { provider: 'orcarouter', keys: this.keyStore.getKeys('orcarouter') },
      ]
    ).filter(
      (p) => p.provider === 'openrouter' || p.provider === 'kilo' || p.provider === 'orcarouter'
    );
    const filtered = providers.filter((p) => p.keys.length > 0);

    if (filtered.length === 0) return [];
    if (filtered.length === 1) {
      return filtered[0].keys.map((k) => ({ provider: filtered[0].provider, key: k }));
    }

    // 각 제공사 중 가장 많은 키 수를 기준으로 교차(Interleaving) 슬롯 풀 구성
    // 키 수가 적은 제공사는 순환(modulo)하여 모든 슬롯에 고르게 교차되도록 배치
    const maxLen = Math.max(...providers.map((p) => p.keys.length));
    const slots: KeySlot[] = [];
    for (let i = 0; i < maxLen; i++) {
      for (const p of providers) {
        slots.push({
          provider: p.provider,
          key: p.keys[i % p.keys.length],
        });
      }
    }
    return slots;
  }

  /**
   * 해당 제공사 슬롯이 이 모델을 실제로 제공하는지 판단한다.
   * - Kilo/OrcaRouter: 각 카탈로그에 실제로 있는 모델만 보낸다 (타 제공사 전용 모델 404 방지).
   * - OpenRouter: 카탈로그에 있거나 Kilo/Orca 카탈로그에도 없는 모델(임의 지정 모델 포함)이면 허용하되,
   *   Kilo/Orca 전용으로 확인된 모델은 보내지 않는다.
   */
  private isSlotProviderSupported(provider: LLMProvider, modelId: string): boolean {
    const id = modelId.trim();
    if (!id) return true;
    if (provider === 'kilo') return modelService.isKiloCatalogModel(id);
    if (provider === 'orcarouter') return modelService.isOrcaRouterCatalogModel(id);
    if (provider === 'openrouter') {
      return (
        modelService.isOpenRouterModel(id) ||
        (!modelService.isKiloCatalogModel(id) && !modelService.isOrcaRouterCatalogModel(id))
      );
    }
    return true;
  }

  /**
   * 다음에 사용할 슬롯을 고른다.
   * - 해당 제공사가 모델을 제공하지 않으면 후보에서 제외한다.
   * - 일일 소진/쿨다운 키는 후보에서 아예 제외한다.
   * - 처리 중(active > 0) 키는 유휴 키가 남아 있는 한 다시 고르지 않는다.
   * - 전부 사용 중이면 active가 가장 적은 키로 폴백해 요청을 끊지 않는다.
   * - 동률에는 현재 커서에서 가까운 순서를 유지해 라운드로빈을 보장한다.
   */
  private getNextSlot(
    modelId?: string,
    preferred?: { provider: LLMProvider; key: string },
    excluded?: Set<string>
  ): KeySlot | null {
    if (this.slots.length === 0) return null;

    const isUsable = (slot: KeySlot): boolean => {
      if (excluded?.has(`${slot.provider}:${slot.key}`)) return false;
      if (modelId && !this.isSlotProviderSupported(slot.provider, modelId)) return false;
      if (modelId && this.quota.isExhaustedLocal(slot.provider, modelId, slot.key)) return false;
      if (modelId && this.cooldown.isCoolingDown(slot.provider, modelId, slot.key)) return false;
      if (modelId && this.cooldown.isModelBlocked(slot.provider, modelId)) return false;
      return true;
    };

    if (preferred) {
      const preferredSlot = this.slots.find(
        (slot) => slot.provider === preferred.provider && slot.key === preferred.key
      );
      // 선호 슬롯은 첫 시도에서만 쓰고 커서를 전진시키지 않아 새 세션 로드밸런싱을 보존한다.
      if (preferredSlot && isUsable(preferredSlot)) return preferredSlot;
    }

    const candidates: Array<{ slot: KeySlot; index: number; offset: number; active: number }> = [];
    for (let offset = 0; offset < this.slots.length; offset++) {
      const index = (this.slotIndex + offset) % this.slots.length;
      const slot = this.slots[index];
      if (!isUsable(slot)) continue;
      candidates.push({
        slot,
        index,
        offset,
        active: this.rotator.getActiveCount(slot.provider, slot.key),
      });
    }
    if (candidates.length === 0) return null;

    const selected = candidates.reduce((best, candidate) =>
      candidate.active < best.active ||
      (candidate.active === best.active && candidate.offset < best.offset)
        ? candidate
        : best
    );
    this.slotIndex = (selected.index + 1) % this.slots.length;
    return selected.slot;
  }

  /**
   * 모델 ID가 실제로 어느 제공사/통합 슬롯 풀에서 실행되는지 판별한다.
   * chat()/chatStream() 루프의 라우팅 분기 순서와 동일하게 유지해야 한다.
   */
  private resolveModelRoute(modelId: string): {
    provider: LLMProvider;
    keys: string[];
    usesSlots: boolean;
  } {
    if (modelId.startsWith('opencode/')) {
      return { provider: 'opencode', keys: this.getOpenCodeKeys(), usesSlots: false };
    }
    const directProvider: LLMProvider | null = this.isVaayaDirectModel(modelId)
      ? 'vaaya'
      : this.isSandbaseDirectModel(modelId)
        ? 'sandbase'
        : this.isTokenharborDirectModel(modelId)
          ? 'tokenharbor'
          : this.isMoonmathDirectModel(modelId)
            ? 'moonmath'
            : this.isNagaDirectModel(modelId)
              ? 'naga'
              : this.isXkiroDirectModel(modelId)
                ? 'xkiro'
                : modelId.startsWith('gemini')
                  ? 'gemini'
                  : null;
    if (directProvider) {
      return {
        provider: directProvider,
        keys: this.keyStore.getKeys(directProvider),
        usesSlots: false,
      };
    }
    return { provider: 'openrouter', keys: [], usesSlots: this.slots.length > 0 };
  }

  /**
   * 후보 모델의 가용성과 현재 활성 요청 수를 계산한다.
   * 사용 가능한 키가 없거나 모델이 차단/소진 상태면 available=false로 뒤로 밀린다.
   */
  private describeAliasCandidate(modelId: string): { available: boolean; active: number } {
    if (modelService.isModelUnavailable(modelId)) {
      return { available: false, active: Number.MAX_SAFE_INTEGER };
    }
    const route = this.resolveModelRoute(modelId);
    if (!route) return { available: false, active: Number.MAX_SAFE_INTEGER };

    if (route.usesSlots) {
      const usable = this.slots.filter(
        (slot) =>
          this.isSlotProviderSupported(slot.provider, modelId) &&
          !this.quota.isExhaustedLocal(slot.provider, modelId, slot.key) &&
          !this.cooldown.isCoolingDown(slot.provider, modelId, slot.key) &&
          !this.cooldown.isModelBlocked(slot.provider, modelId)
      );
      if (usable.length === 0) return { available: false, active: Number.MAX_SAFE_INTEGER };
      return {
        available: true,
        active: Math.min(
          ...usable.map((slot) => this.rotator.getActiveCount(slot.provider, slot.key))
        ),
      };
    }

    const circuitOpen = this.cooldown.isModelBlocked(route.provider, modelId);
    if (circuitOpen && route.provider !== 'opencode') {
      return { available: false, active: Number.MAX_SAFE_INTEGER };
    }
    const usable = route.keys.filter(
      (key) =>
        !this.quota.isExhaustedLocal(route.provider, modelId, key) &&
        !this.cooldown.isCoolingDown(route.provider, modelId, key) &&
        // OpenCode 회로가 열려도 무키(public)는 운명이 달라 마지막 검증 대상으로 남긴다.
        !(circuitOpen && key !== OPENCODE_PUBLIC_KEY)
    );
    if (usable.length === 0) return { available: false, active: Number.MAX_SAFE_INTEGER };
    return {
      available: true,
      active: Math.min(...usable.map((key) => this.rotator.getActiveCount(route.provider, key))),
    };
  }

  /**
   * 공개 별칭 후보를 (1) 가용한 후보 우선, (2) 활성 요청이 적은 후보 우선,
   * (3) 별칭 커서 기준 라운드로빈 순서로 정렬한다. 첫 후보를 소비한 뒤 커서를 전진시켜
   * 다음 요청은 다른 가용 후보부터 시도하게 한다(로드밸런싱 + 자연스러운 페일오버).
   * 스티키 라우트가 가용하면 그 후보를 맨 앞에 두되(프롬프트 캐시 재사용) 커서는 유지한다.
   */
  private orderAliasCandidates(
    alias: string,
    candidates: string[],
    sticky?: { stickyKey: string; route: StickyRoute }
  ): string[] {
    if (candidates.length <= 1) {
      if (sticky && !candidates.includes(sticky.route.targetModel)) {
        this.forgetStickyRoute(sticky.stickyKey);
      }
      return candidates;
    }
    const key = alias.trim().toLowerCase();
    const cursor = (this.aliasCursors.get(key) ?? 0) % candidates.length;
    const ranked = candidates
      .map((id, index) => ({
        id,
        index,
        offset: (index - cursor + candidates.length) % candidates.length,
        ...this.describeAliasCandidate(id),
      }))
      .sort((a, b) => {
        if (a.available !== b.available) return a.available ? -1 : 1;
        if (a.active !== b.active) return a.active - b.active;
        return a.offset - b.offset;
      });
    if (sticky) {
      const stickyTarget = sticky.route.targetModel;
      const stickyEntry = ranked.find((item) => item.id === stickyTarget);
      if (stickyEntry?.available) {
        return [
          stickyTarget,
          ...ranked.filter((item) => item.id !== stickyTarget).map((item) => item.id),
        ];
      }
      this.forgetStickyRoute(sticky.stickyKey);
    }
    const selected = ranked[0];
    if (selected) {
      this.aliasCursors.set(key, (selected.index + 1) % candidates.length);
    }
    return ranked.map((item) => item.id);
  }

  private resolveStickyAliasName(model: string | undefined): string | undefined {
    const direct = model?.trim();
    if (!direct) return undefined;
    if (isPublicModelAlias(direct)) return direct.toLowerCase();
    // Claude Code 기본 모델명은 기본 공개 별칭으로 호환 라우팅되므로 같은 스티키 스코프를 공유한다.
    if (isClaudeModelName(direct)) return DEFAULT_COMPAT_PUBLIC_ALIAS;
    return undefined;
  }

  private buildStickyRouteKey(alias: string, sessionKey: string, requireTools = false): string {
    const normalized = alias.trim().toLowerCase();
    return requireTools ? `${normalized}:tools:${sessionKey}` : `${normalized}:${sessionKey}`;
  }

  private getStickyRoute(stickyKey: string): StickyRoute | undefined {
    const route = this.stickyRoutes.get(stickyKey);
    if (!route) return undefined;
    if (Date.now() - route.lastUsedAt > STICKY_ROUTE_TTL_MS) {
      this.stickyRoutes.delete(stickyKey);
      return undefined;
    }
    // LRU 순서 갱신.
    this.stickyRoutes.delete(stickyKey);
    this.stickyRoutes.set(stickyKey, route);
    return route;
  }

  private rememberStickyRoute(
    stickyKey: string | undefined,
    targetModel: string,
    provider: LLMProvider,
    key: string
  ): void {
    if (!stickyKey) return;
    this.stickyRoutes.delete(stickyKey);
    this.stickyRoutes.set(stickyKey, {
      targetModel,
      provider,
      key,
      lastUsedAt: Date.now(),
    });
    while (this.stickyRoutes.size > STICKY_ROUTE_MAX_ENTRIES) {
      const oldestKey = this.stickyRoutes.keys().next().value;
      if (oldestKey === undefined) break;
      this.stickyRoutes.delete(oldestKey);
    }
  }

  private forgetStickyRoute(stickyKey: string | undefined): void {
    if (stickyKey) this.stickyRoutes.delete(stickyKey);
  }

  private stickyRoutingFor(
    stickyKey: string | undefined,
    targetModel: string
  ): StickyRoutingInfo | undefined {
    if (!stickyKey) return undefined;
    const route = this.getStickyRoute(stickyKey);
    if (route && route.targetModel === targetModel) {
      return {
        stickyKey,
        stickyTargetModel: targetModel,
        preferredProvider: route.provider,
        preferredKey: route.key,
      };
    }
    return { stickyKey, stickyTargetModel: targetModel };
  }

  /** 커서 위치를 기준으로 유휴 키를 먼저, 동률이면 가까운 키를 먼저 반환한다. */
  private orderKeysForUse(
    provider: LLMProvider,
    keys: string[],
    cursor: number,
    preferredKey?: string
  ): Array<{ key: string; index: number }> {
    const ordered = keys
      .map((key, index) => ({
        key,
        index,
        offset: (index - cursor + keys.length) % keys.length,
        active: this.rotator.getActiveCount(provider, key),
      }))
      .sort((a, b) => a.active - b.active || a.offset - b.offset);
    if (preferredKey) {
      const preferredIndex = ordered.findIndex((item) => item.key === preferredKey);
      if (preferredIndex > 0) {
        const [preferred] = ordered.splice(preferredIndex, 1);
        ordered.unshift(preferred);
      }
    }
    return ordered.map(({ key, index }) => ({ key, index }));
  }

  /**
   * 모든 키가 쿨다운/일일 소진으로 막힌 모델은 자동 후보에서 제외한다.
   * OpenCode는 키를 바꿔도 브리지 전체가 막혀 있으면 호출할 수 있는 키가 없고,
   * 통합 슬롯 풀도 전 슬롯이 막히면 getNextSlot()이 null을 반환해 빈 라운드만 돈다.
   * 미리 걸러내면 의미 없는 critical 로그와 재시도 비용을 줄일 수 있다.
   */
  private isModelFullyBlocked(modelId: string): boolean {
    if (modelService.isModelUnavailable(modelId)) return true;

    if (modelId.startsWith('opencode/')) {
      const keys = this.getOpenCodeKeys();
      if (keys.length === 0) return false;
      // 회로가 열려 있어도 무키(public)는 운명이 다르므로 마지막 검증 대상으로 남긴다.
      // public까지 막혀 있을 때만 모델이 완전히 차단된 것으로 본다.
      const circuitOpen = this.cooldown.isModelBlocked('opencode', modelId);
      return keys.every(
        (key) =>
          this.quota.isExhaustedLocal('opencode', modelId, key) ||
          this.cooldown.isCoolingDown('opencode', modelId, key) ||
          (circuitOpen && key !== OPENCODE_PUBLIC_KEY)
      );
    }

    if (this.slots.length === 0) return false;
    const supportedSlots = this.slots.filter((slot) =>
      this.isSlotProviderSupported(slot.provider, modelId)
    );
    if (supportedSlots.length === 0) return true;
    return supportedSlots.every(
      (slot) =>
        this.quota.isExhaustedLocal(slot.provider, modelId, slot.key) ||
        this.cooldown.isCoolingDown(slot.provider, modelId, slot.key) ||
        this.cooldown.isModelBlocked(slot.provider, modelId)
    );
  }

  private initializeAdapters(): void {
    // 어댑터는 호출 시점에 키를 받으므로(Supabase 갱신 포함) 전부 미리 만들어 둔다.
    // 키가 없는 제공사는 호출 루프가 빈 풀을 보고 자연히 건너뜐다.
    this.adapters.set(
      'openrouter',
      new OpenAICompatAdapter({
        baseUrl: 'https://openrouter.ai/api/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('openrouter'),
        defaultHeaders: {
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
          'User-Agent': 'OpenCode/1.0.0',
        },
      })
    );

    this.adapters.set(
      'cline',
      new OpenAICompatAdapter({
        baseUrl: 'https://api.cline.bot/api/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('cline'),
      })
    );

    this.adapters.set(
      'kilo',
      new OpenAICompatAdapter({
        baseUrl: 'https://api.kilo.ai/api/gateway/chat/completions',
        apiKeys: this.keyStore.getKeys('kilo'),
      })
    );

    // OrcaRouter(OpenRouter 호환): https://www.orcarouter.ai/api/v1/chat/completions
    this.adapters.set(
      'orcarouter',
      new OpenAICompatAdapter({
        baseUrl: 'https://www.orcarouter.ai/api/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('orcarouter'),
      })
    );

    // Vaaya(선불 지갑 라우터, OpenAI 호환): https://vaaya.ai/api/llm/v1/chat/completions
    // 통합 슬롯 풀이 아니라 명시 선택 전용 직통(chatVaayaDirect)으로만 호출한다.
    this.adapters.set(
      'vaaya',
      new OpenAICompatAdapter({
        baseUrl: 'https://vaaya.ai/api/llm/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('vaaya'),
      })
    );

    // SandBase(토큰당 과금 라우터, OpenAI 호환): https://api.sandbase.ai/v1/chat/completions
    // 통합 슬롯 풀이 아니라 명시 선택 전용 직통(chatSandbaseDirect)으로만 호출한다.
    this.adapters.set(
      'sandbase',
      new OpenAICompatAdapter({
        baseUrl: 'https://api.sandbase.ai/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('sandbase'),
      })
    );

    // TokenHarbor(선불 지갑 라우터, OpenAI 호환): https://tokenharbor.ai/v1/chat/completions
    // 통합 슬롯 풀이 아니라 명시 선택 전용 직통(chatTokenharborDirect)으로만 호출한다.
    this.adapters.set(
      'tokenharbor',
      new OpenAICompatAdapter({
        baseUrl: 'https://tokenharbor.ai/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('tokenharbor'),
      })
    );

    // MoonMath(Zro, 플랜 예산 과금, OpenAI 호환): https://zro.moonmath.ai/v1/chat/completions
    this.adapters.set(
      'moonmath',
      new OpenAICompatAdapter({
        baseUrl: 'https://zro.moonmath.ai/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('moonmath'),
      })
    );

    // Naga(선불 잔액 라우터, OpenAI 호환): https://api.naga.ac/v1/chat/completions
    this.adapters.set(
      'naga',
      new OpenAICompatAdapter({
        baseUrl: 'https://api.naga.ac/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('naga'),
      })
    );

    // xKiro(플랜/지갑 과금, OpenAI 호환): https://api.xkiro.com/v1/chat/completions
    this.adapters.set(
      'xkiro',
      new OpenAICompatAdapter({
        baseUrl: 'https://api.xkiro.com/v1/chat/completions',
        apiKeys: this.keyStore.getKeys('xkiro'),
      })
    );

    // OpenCode 무료 모델 브릿지 (Vercel → Analyzer → Bun 사이드카)
    // 어댑터는 항상 만들어 둔다: DB 키는 initialize() 이후에야 로드되므로 생성 시점 조건으로 막으면 안 된다.
    // 실제 호출 여부는 호출 시점의 getOpenCodeKeys()(DB 키 + public 정책)로 판정한다.
    this.adapters.set(
      'opencode',
      new OpenAICompatAdapter({
        baseUrl: env.opencodeBaseUrl,
        apiKeys: this.getOpenCodeKeys(),
        keyHeaderName: 'X-OpenCode-Api-Key',
        defaultHeaders: env.gatewaySecret
          ? { Authorization: `Bearer ${env.gatewaySecret}` }
          : undefined,
      })
    );

    this.adapters.set(
      'gemini',
      new GeminiAdapter({
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/',
        apiKeys: this.keyStore.getKeys('gemini'),
        queryAuth: true,
      })
    );
  }

  async initialize(): Promise<void> {
    await this.quota.initialize();
    // DB 전용 모드에서는 첫 요청 전에 DB 키를 먼저 올려야 빈 풀 상태가 되지 않는다.
    const changed = await this.keyStore.refresh();
    if (changed) this.applyKeyPools();
  }

  private getTargetChain(requestedModel?: string): ModelConfig[] {
    const chain: ModelConfig[] = [];
    if (requestedModel) {
      chain.push({
        provider: 'openrouter',
        modelId: requestedModel,
        displayName: `OpenRouter/${requestedModel}`,
      });
    }
    for (const item of FALLBACK_CHAIN) {
      if (!chain.some((t) => t.provider === item.provider && t.modelId === item.modelId)) {
        chain.push(item);
      }
    }
    return chain;
  }

  /** OpenCode 브릿지 호출 가능 여부: DB에 opencode 키가 있거나, 브릿지+public 정책이 켜져 있다. */
  private hasOpenCodeRoute(): boolean {
    return (
      this.keyStore.getKeys('opencode').length > 0 ||
      (env.opencodeBridgeConfigured && env.opencodeAllowPublic)
    );
  }

  private getOpenCodeKeys(keyOverride?: string): string[] {
    if (keyOverride?.trim()) return [keyOverride.trim()];
    if (!this.hasOpenCodeRoute()) return [];
    const keys = [...this.keyStore.getKeys('opencode')];
    if (env.opencodeAllowPublic && !keys.includes(OPENCODE_PUBLIC_KEY)) {
      keys.push(OPENCODE_PUBLIC_KEY);
    }
    return [...new Set(keys)];
  }

  /** Supabase 키 캐시를 갱신하고 바뀐 제공사의 큐/슬롯 풀을 교체한다. */
  private applyKeyPools(): void {
    for (const provider of this.keyStore.getProviders()) {
      this.rotator.setKeys(
        provider,
        provider === 'opencode' ? this.getOpenCodeKeys() : this.keyStore.getKeys(provider)
      );
    }
    this.slots = this.buildInterleavedSlots();
    this.slotIndex = 0;
  }

  /** 요청 진입 시 백그라운드로 키 캐시를 점검한다 (TTL이 지나면 Supabase 재조회). */
  private refreshKeyPoolsInBackground(): void {
    void this.keyStore
      .refreshIfStale()
      .then((changed) => {
        if (changed) this.applyKeyPools();
      })
      .catch(() => undefined);
  }

  /** UI가 키를 등록/삭제한 직후 즉시 반영하기 위한 강제 갱신. */
  async refreshKeysNow(): Promise<void> {
    const changed = await this.keyStore.refresh();
    if (changed) this.applyKeyPools();
  }

  /** UI/디버그용 키 메타데이터 (마스킹은 호출 측에서 한다). */
  getKeyEntries(provider: LLMProvider): StoredKeyEntry[] {
    return this.keyStore.getEntries(provider);
  }

  /** 등록된 sk- 키를 먼저 라운드로빈하고, 무키('public') 폴백은 항상 마지막 슬롯으로 둔다. */
  private orderOpenCodeKeys(
    keys: string[],
    preferredKey?: string
  ): Array<{ key: string; index: number }> {
    const hasPublic = keys.includes(OPENCODE_PUBLIC_KEY);
    const configured = keys.filter((k) => k !== OPENCODE_PUBLIC_KEY);
    const ordered = this.orderKeysForUse('opencode', configured, this.opencodeIndex, preferredKey);
    if (hasPublic) {
      if (preferredKey === OPENCODE_PUBLIC_KEY) {
        ordered.unshift({ key: OPENCODE_PUBLIC_KEY, index: -1 });
      } else {
        ordered.push({ key: OPENCODE_PUBLIC_KEY, index: -1 });
      }
    }
    return ordered;
  }

  private inferRequiredInputs(request: ChatRequest): Array<'text' | 'image' | 'audio' | 'video'> {
    const required = new Set<'text' | 'image' | 'audio' | 'video'>(['text']);
    for (const message of request.messages) {
      if (!Array.isArray(message.content)) continue;
      for (const part of message.content) {
        if (!part || typeof part !== 'object') continue;
        const typed = part as { type?: string };
        if (typed.type === 'image_url') required.add('image');
        if (typed.type === 'input_audio') required.add('audio');
        if (typed.type === 'video_url') required.add('video');
      }
    }
    return Array.from(required);
  }

  /**
   * opencode-shim 브릿지는 요청의 tools 배열을 전달하지 못하고
   * 원격 샌드박스(/tmp/oc-shim-*)의 DENY_TOOLS 환경에서만 텍스트 생성을 수행한다.
   * 따라서 클라이언트 도구 호출(tools)이 필요한 요청은 opencode/* 경로로 보내면 안 된다.
   */
  private supportsClientToolCalling(modelId: string): boolean {
    return !modelId.trim().toLowerCase().startsWith('opencode/');
  }

  /**
   * 현재 요청이 클라이언트 도구 호출(tools 정의, tool_choice, 또는 tool 왕복 히스토리)을
   * 필요로 하는지 판별한다.
   */
  private requestNeedsToolCalling(request: ChatRequest): boolean {
    if (Array.isArray(request.tools) && request.tools.length > 0) return true;
    if (request.tool_choice !== undefined && request.tool_choice !== 'none') return true;
    return request.messages.some(
      (msg) => msg.role === 'tool' || (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0)
    );
  }

  private async resolveTargetModels(
    requestedModel: string | undefined,
    requiredInputs: Array<'text' | 'image' | 'audio' | 'video'>,
    outputModality: 'text' | 'image' | 'audio' | 'video',
    textOnlyModels = false,
    preferFastNonReasoning = false,
    requireTools = false,
    routing?: {
      routingRole?: 'fast-extract' | 'deep-judge';
      modelFamily?: string;
      excludeFamilies?: string[];
      sticky?: { stickyKey: string; route: StickyRoute };
    }
  ): Promise<string[]> {
    const direct = requestedModel?.trim();
    if (direct) {
      // 공개 별칭은 내부 제공사 변형 후보 풀로 확장해 페일오버한다.
      // 각 후보는 기존 키 쿨다운·일일 소진·회로 차단 규칙을 그대로 따른다.
      const rawAliasCandidates =
        !direct.includes('/') || isPublicModelAlias(direct)
          ? await modelService.resolvePublicModelAliasCandidates(direct)
          : [];
      const aliasCandidates = requireTools
        ? rawAliasCandidates.filter((id) => this.supportsClientToolCalling(id))
        : rawAliasCandidates;
      if (aliasCandidates.length > 0) {
        return this.orderAliasCandidates(direct, aliasCandidates, routing?.sticky);
      }
      if (routing?.sticky) {
        this.forgetStickyRoute(routing.sticky.stickyKey);
      }
      if (isPublicModelAlias(direct)) {
        console.warn(
          `[Gateway] 공개 모델 별칭 ${direct}에 사용할 수 있는 내부 후보가 없어 대체 없이 종료합니다.`
        );
        return [];
      }

      // 이미지 생성 모델을 채팅 엔드포인트에 보내면 텍스트 content가 비어 422로 오고,
      // ErrorClassifier가 이를 reasoning_exhausted로 오분류해 모든 키를 쿨다운시킨다.
      // 카탈로그에서 출력 모달리티를 확인해 여기서 걸러낸다.
      const directMeta = await modelService.findModelById(direct);
      const directOutputs = directMeta?.outputModalities?.length
        ? directMeta.outputModalities
        : directMeta
          ? ['text']
          : null;
      // Claude Code 등 Anthropic 호환 클라이언트는 ANTHROPIC_MODEL/ANTHROPIC_SMALL_FAST_MODEL을
      // 지정하지 않으면 기본 Claude 모델명(claude-haiku-5-5 등)을 그대로 보낸다.
      // 게이트웨이 무료 풀에는 Claude 모델이 없어 모든 슬롯에서 400/404가 나므로,
      // 카탈로그에 없으면 기본 공개 별칭(deepseek-4.1) 후보 풀로 호환 라우팅한다.
      if (!directMeta && isClaudeModelName(direct)) {
        const rawCompatCandidates = await modelService.resolvePublicModelAliasCandidates(
          DEFAULT_COMPAT_PUBLIC_ALIAS
        );
        const compatCandidates = requireTools
          ? rawCompatCandidates.filter((id) => this.supportsClientToolCalling(id))
          : rawCompatCandidates;
        if (compatCandidates.length > 0) {
          return this.orderAliasCandidates(
            DEFAULT_COMPAT_PUBLIC_ALIAS,
            compatCandidates,
            routing?.sticky
          );
        }
      }
      const modalityMismatch =
        Boolean(directMeta?.isImageGenerationModel) ||
        Boolean(directOutputs && !directOutputs.includes(outputModality));
      // 입력 모달리티 사전 검증: 텍스트 전용 모델(예: tokenharbor deepseek-v4-flash:free)에
      // 이미지 입력을 보내면 업스트림이 400 "does not accept image input"을 돌려주고,
      // 키를 바꿔도 같은 결과라 슬롯을 낭비한다. 카탈로그가 명시한 입력 모달리티로 먼저 거른다.
      const directInputs = directMeta?.inputModalities?.length
        ? directMeta.inputModalities.map((value) => value.toLowerCase())
        : null;
      const inputMismatch = Boolean(
        directInputs && requiredInputs.some((required) => !directInputs.includes(required))
      );

      // 명시 모델 엄격 모드: 지원하지 않거나 제공사에서 내려진(404 확인) 모델은
      // 다른 모델로 대체하지 않고 빈 대상을 반환한다. 호출부가 소진 에러로 변환하므로
      // 요청 모델이 아닌 응답은 절대 만들지 않는다.
      if (modalityMismatch) {
        console.warn(
          `[Gateway] 요청 모델 ${direct}은(는) ${outputModality} 출력을 지원하지 않아 대체 없이 종료합니다.`
        );
        return [];
      }
      if (inputMismatch) {
        console.warn(
          `[Gateway] 요청 모델 ${direct}은(는) ${requiredInputs.join('+')} 입력을 지원하지 않아 대체 없이 종료합니다.`
        );
        return [];
      }
      if (modelService.isModelUnavailable(direct)) {
        console.warn(`[Gateway] 요청 모델 ${direct}은(는) 제공사에서 내려져 대체 없이 종료합니다.`);
        return [];
      }
      // 명시 모델이 있으면 자동 후보를 붙이지 않고 그 모델만 시도한다.
      return [direct];
    }

    // 모델 미지정 요청만 자동 후보를 고른다.
    const AUTO_CANDIDATE_LIMIT = 6;
    const excludeIds: string[] = [];
    const candidates: string[] = [];
    // deep-judge 팬아웃은 패밀리 다양성을 강제한다: 이미 뽑힌 패밀리는 다음 픽에서 제외해
    // 후보 목록이 이종 패밀리에 걸쳐 있게 한다 (ReValue 이종 3패밀리).
    const pickedFamilies: string[] = [...(routing?.excludeFamilies ?? [])];

    for (let i = 0; i < AUTO_CANDIDATE_LIMIT; i++) {
      const selected = await modelService.selectBestModel({
        outputModality,
        requiredInputs,
        excludeIds,
        textOnly: textOnlyModels,
        preferFastNonReasoning,
        requireTools,
        routingRole: routing?.routingRole,
        modelFamily: routing?.modelFamily,
        excludeFamilies: pickedFamilies.length ? pickedFamilies : undefined,
        isModelBlocked: (id) =>
          this.isModelFullyBlocked(id) || (requireTools && !this.supportsClientToolCalling(id)),
      });
      if (!selected?.id) break;
      candidates.push(selected.id);
      excludeIds.push(selected.id);
      if (routing?.routingRole === 'deep-judge' && !routing.modelFamily && selected.modelFamily) {
        pickedFamilies.push(selected.modelFamily);
      }
    }

    if (candidates.length === 0) {
      // 텍스트 전용 요청은 멀티모달 폴백 모델을 절대 사용하지 않는다.
      const fallback = textOnlyModels
        ? 'nvidia/nemotron-3.5-lightning:free'
        : 'nvidia/nemotron-3.5-super-vl:free';
      return [fallback];
    }

    if (preferFastNonReasoning) {
      // 빠른 비추론 우선 모드에서는 커서 회전으로 느린 2~3순위 모델이 맨 앞으로 오지 않게 고정한다.
      return [...candidates];
    }

    const start = this.autoModelCursor % candidates.length;
    this.autoModelCursor = (this.autoModelCursor + 1) % Number.MAX_SAFE_INTEGER;
    return [...candidates.slice(start), ...candidates.slice(0, start)];
  }

  /**
   * 모델 스펙에 맞게 요청을 보정한다. 추론 종료를 요청했지만 모델이 추론을 강제하면
   * reasoning 파라미터를 아예 보내지 않아 400을 예방한다 (키를 바꿔도 소용없는 오류).
   */
  private async adaptRequestForModel(request: ChatRequest, modelId: string): Promise<ChatRequest> {
    if (!isReasoningDisabledEffort(request.reasoning_effort)) return request;

    const meta = await modelService.findModelById(modelId);
    if (!meta) return request;

    const cannotDisable =
      meta.reasoningMandatory === true ||
      meta.supportsReasoning === false ||
      Boolean(meta.supportedEfforts?.length && !meta.supportedEfforts.includes('none'));
    if (!cannotDisable) return request;

    const adapted: ChatRequest = { ...request };
    adapted.reasoning_effort = undefined;
    // 추론 강제 모델은 reasoning이 출력 예산을 먼저 소진해 빈 content를 반환할 수 있다.
    // 짧은 대화 요청도 최소 출력 예산은 확보해 본문이 잘리지 않게 한다.
    if (typeof adapted.max_tokens === 'number' && adapted.max_tokens < 1024) {
      adapted.max_tokens = 1024;
    }
    if (!this.reasoningStrippedModels.has(modelId)) {
      this.reasoningStrippedModels.add(modelId);
      console.debug(`[Gateway] ${modelId}는 추론 비활성화 불가 → reasoning_effort 제거 후 호출`);
    }
    return adapted;
  }

  private async openCodeExhausted(
    attempts: GatewayAttempt[],
    model: string
  ): Promise<GatewayError> {
    // 타임아웃(408), 한도(429), 브릿지 연결 실패를 모두 같은 문구로 뭉개지 말고
    // 마지막 실제 실패 사유를 함께 노출해 원인을 바로 알 수 있게 한다.
    const last = attempts.at(-1);
    const reason = last
      ? `마지막 실패 HTTP ${last.httpStatus} / ${last.errorCategory} / ${last.errorSnippet.slice(0, 120)}`
      : '사용 가능한 키가 없거나 모두 쿨다운 상태';
    await this.errorLogger.critical(
      'OPENCODE_KEYS_EXHAUSTED',
      `OpenCode 무료 키가 모두 소진되었거나 응답하지 않습니다 (${reason})`,
      { attemptsCount: attempts.length, modelRequested: model, lastAttempts: attempts.slice(-5) }
    );
    return {
      error: {
        code: 'GATEWAY_OPENCODE_EXHAUSTED',
        message: `OpenCode 무료 키가 모두 소진되었거나 응답하지 않습니다 (${reason}; 다른 제공사로 폴백하지 않습니다)`,
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  /** 성공한 키/모델의 쿨다운과 회로 차단을 즉시 해제해 다음 요청이 바로 정상 키를 쓰게 한다. */
  private rehabilitate(provider: LLMProvider, modelId: string, apiKey: string): void {
    this.cooldown.clearKeyCooldown(provider, modelId, apiKey);
    this.cooldown.clearModelBlock(provider, modelId);
  }

  /** 실패한 attempt를 요청 로그에 기록한다 (UI 로그 탭 + Supabase 적재). */
  private logAttempt(
    source: string,
    provider: LLMProvider,
    modelId: string,
    apiKey: string,
    httpStatus: number,
    category: ErrorCategory | string,
    latencyMs: number | null,
    detail?: string
  ): void {
    const hash = apiKey ? apiKey.slice(-8) : null;
    requestLogService.record({
      ts: new Date().toISOString(),
      provider,
      modelId,
      keyHash: hash,
      keyAlias: hash ? this.keyStore.getAlias(provider, hash) : null,
      status: 'failure',
      httpStatus,
      category,
      latencyMs,
      source,
      detail: detail ? detail.replace(/\s+/g, ' ').slice(0, 300) : null,
    });
  }

  /** 성공한 attempt를 요청 로그에 기록한다. */
  private logSuccess(
    source: string,
    provider: LLMProvider,
    modelId: string,
    apiKey: string,
    latencyMs: number | null,
    detail?: string | null
  ): void {
    const hash = apiKey ? apiKey.slice(-8) : null;
    requestLogService.record({
      ts: new Date().toISOString(),
      provider,
      modelId,
      keyHash: hash,
      keyAlias: hash ? this.keyStore.getAlias(provider, hash) : null,
      status: 'success',
      httpStatus: 200,
      category: null,
      latencyMs,
      source,
      detail: detail ? detail.replace(/\s+/g, ' ').slice(0, 300) : null,
    });
  }

  /**
   * opencode 실패를 다른 제공사 경로와 동일하게 카테고리별로 처리한다.
   * - 'next-key': 다음 sk- 키를 마저 시도한다 (실패 키만 짧게 차단된 상태).
   * - 'skip-to-public': 남은 sk- 키는 건드리지 않고 무키(public)만 마지막으로 시도한다.
   *   서로 다른 키 2개가 같은 사유로 실패하면 브리지/워크스페이스 공유 운명일 확률이
   *   높으므로, 나머지 키 전부를 순회하며 차단하는 대신 여기서 끊는다. Analyzer의
   *   AiClient._chat_opencode가 이미 쓰는 방식과 동일하다.
   * - 'stop': public까지 실패했거나 모델 자체의 문제이므로 순회를 중단한다.
   */
  private async handleOpenCodeFailure(
    category: ErrorCategory,
    targetModel: string,
    key: string,
    keys: string[],
    errorBody: string
  ): Promise<'next-key' | 'skip-to-public' | 'stop'> {
    const outcome = await this.handleError(category, 'opencode', targetModel, key, keys, {
      errorBody,
    });

    if (key === OPENCODE_PUBLIC_KEY) {
      return 'stop';
    }
    if (outcome.circuitOpened) {
      return 'skip-to-public';
    }
    if ((category === 'forbidden' || category === 'unauthorized') && !outcome.circuitOpened) {
      // 첫 번째 키의 인증 실패만으로는 공유 운명인지 알 수 없으므로 한 키 더 검증한다.
      return 'next-key';
    }
    return this.shouldBreakModelLoop(category, 'opencode', targetModel) ? 'stop' : 'next-key';
  }

  /** opencode/* 전용 경로: 키 소진 시 다른 제공사로 폴백하지 않고 명시적 에러를 반환한다. */
  private async chatOpenCode(
    request: ChatRequest,
    targetModel: string,
    keyOverride?: string,
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | GatewayError> {
    const attempts: GatewayAttempt[] = [];
    const adapter = this.adapters.get('opencode');
    const keys = this.getOpenCodeKeys(keyOverride);
    const configuredCount = keys.filter((k) => k !== OPENCODE_PUBLIC_KEY).length;
    const preferredKey = sticky?.preferredProvider === 'opencode' ? sticky.preferredKey : undefined;
    const startedAt = Date.now();
    if (adapter && keys.length > 0) {
      let skipRemainingSkKeys = false;
      let attemptedKeys = 0;
      for (const { key, index } of this.orderOpenCodeKeys(keys, preferredKey)) {
        if (attemptedKeys >= OPENCODE_MAX_KEYS_PER_REQUEST) break;
        if (signal?.aborted) break;
        const isPublic = key === OPENCODE_PUBLIC_KEY;
        if (skipRemainingSkKeys && !isPublic) continue;
        // 이전 요청에서 열린 회로는 sk- 키를 전부 멈추고 public만 검증 대상으로 남긴다.
        if (!isPublic && this.cooldown.isModelBlocked('opencode', targetModel)) {
          skipRemainingSkKeys = true;
          continue;
        }
        if (this.quota.isExhaustedLocal('opencode', targetModel, key)) continue;
        if (this.cooldown.isCoolingDown('opencode', targetModel, key)) continue;
        // 남은 시간 예산 안에서만 호출한다. 키마다 전체 예산을 다시 쓰면
        // 요청 하나가 예산의 수십 배로 늘어진다.
        const remainingMs =
          deadlineMs !== undefined ? deadlineMs - (Date.now() - startedAt) : undefined;
        if (remainingMs !== undefined && remainingMs <= 0) break;
        attemptedKeys += 1;
        this.rotator.acquireKey('opencode', key);
        try {
          const attemptStartedAt = Date.now();
          const result = await this.callWithColdStartRetry(
            adapter,
            request,
            targetModel,
            key,
            'opencode',
            attempts,
            signal,
            remainingMs ?? 120_000,
            // 시간 예산이 있는 릴레이 호출은 콜드 스타트 재시도로 예산을 두 배 쓰지 않는다.
            deadlineMs === undefined
          );
          if (result.ok && result.response) {
            this.logSuccess('chat', 'opencode', targetModel, key, Date.now() - attemptStartedAt);
            this.rehabilitate('opencode', targetModel, key);
            if (key !== OPENCODE_PUBLIC_KEY && configuredCount > 0) {
              this.opencodeIndex = (index + 1) % configuredCount;
            }
            this.rememberStickyRoute(
              sticky?.stickyKey,
              sticky?.stickyTargetModel ?? targetModel,
              'opencode',
              key
            );
            return result.response;
          }
          const category = this.classifier.classify(result.status, result.errorBody);
          this.logAttempt(
            'chat',
            'opencode',
            targetModel,
            key,
            result.status,
            category,
            Date.now() - attemptStartedAt,
            result.errorBody
          );
          attempts.push({
            provider: 'opencode',
            modelId: targetModel,
            apiKeyHash: key.slice(-8),
            httpStatus: result.status,
            errorCategory: category,
            errorSnippet: result.errorBody.slice(0, 200),
            attemptedAt: new Date().toISOString(),
          });
          const action = await this.handleOpenCodeFailure(
            category,
            targetModel,
            key,
            keys,
            result.errorBody
          );
          if (action === 'stop') break;
          if (action === 'skip-to-public') skipRemainingSkKeys = true;
        } finally {
          this.rotator.releaseKey('opencode', key);
        }
      }
    }
    return this.openCodeExhausted(attempts, targetModel);
  }

  private async chatStreamOpenCode(
    request: ChatRequest,
    targetModel: string,
    keyOverride?: string,
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | GatewayError> {
    const attempts: GatewayAttempt[] = [];
    const adapter = this.adapters.get('opencode');
    const keys = this.getOpenCodeKeys(keyOverride);
    const configuredCount = keys.filter((k) => k !== OPENCODE_PUBLIC_KEY).length;
    const preferredKey = sticky?.preferredProvider === 'opencode' ? sticky.preferredKey : undefined;
    if (adapter?.callStream && keys.length > 0) {
      let skipRemainingSkKeys = false;
      let attemptedKeys = 0;
      for (const { key, index } of this.orderOpenCodeKeys(keys, preferredKey)) {
        if (attemptedKeys >= OPENCODE_MAX_KEYS_PER_REQUEST) break;
        const isPublic = key === OPENCODE_PUBLIC_KEY;
        if (skipRemainingSkKeys && !isPublic) continue;
        if (!isPublic && this.cooldown.isModelBlocked('opencode', targetModel)) {
          skipRemainingSkKeys = true;
          continue;
        }
        if (this.quota.isExhaustedLocal('opencode', targetModel, key)) continue;
        if (this.cooldown.isCoolingDown('opencode', targetModel, key)) continue;
        attemptedKeys += 1;
        this.rotator.acquireKey('opencode', key);
        try {
          const attemptStartedAt = Date.now();
          const result = await adapter.callStream(request, targetModel, key, 180_000);
          if (result.ok && result.stream) {
            this.logSuccess(
              'chat-stream',
              'opencode',
              targetModel,
              key,
              Date.now() - attemptStartedAt
            );
            this.rehabilitate('opencode', targetModel, key);
            if (key !== OPENCODE_PUBLIC_KEY && configuredCount > 0) {
              this.opencodeIndex = (index + 1) % configuredCount;
            }
            this.rememberStickyRoute(
              sticky?.stickyKey,
              sticky?.stickyTargetModel ?? targetModel,
              'opencode',
              key
            );
            return { ok: true, stream: result.stream };
          }
          const category = this.classifier.classify(result.status, result.errorBody);
          this.logAttempt(
            'chat-stream',
            'opencode',
            targetModel,
            key,
            result.status,
            category,
            Date.now() - attemptStartedAt,
            result.errorBody
          );
          attempts.push({
            provider: 'opencode',
            modelId: targetModel,
            apiKeyHash: key.slice(-8),
            httpStatus: result.status,
            errorCategory: category,
            errorSnippet: result.errorBody.slice(0, 200),
            attemptedAt: new Date().toISOString(),
          });
          const action = await this.handleOpenCodeFailure(
            category,
            targetModel,
            key,
            keys,
            result.errorBody
          );
          if (action === 'stop') break;
          if (action === 'skip-to-public') skipRemainingSkKeys = true;
        } finally {
          this.rotator.releaseKey('opencode', key);
        }
      }
    }
    return this.openCodeExhausted(attempts, targetModel);
  }

  /**
   * Vaaya 직통 대상 여부. Vaaya는 임의의 OpenRouter 슬러그를 지갑 잔액으로 유료
   * 라우팅하므로, 통합 슬롯 풀을 태우지 않고 명시 선택일 때만 직통한다:
   * - `vaaya/*` 티어 별칭(free/cheap/mid/best)은 Vaaya에서만 존재한다.
   * - Vaaya 무료 카탈로그에서 새로 합친 전용 모델(vaayaFreeIds)도 Vaaya에서만 있다.
   */
  private isVaayaDirectModel(modelId: string): boolean {
    return modelId.startsWith('vaaya/') || modelService.isVaayaFreeModel(modelId);
  }

  /**
   * Vaaya 업스트림은 요청 본문이 512KB를 넘으면 413 "Request body exceeds 512KB"를
   * 돌려준다. 키를 바꿔도 결과가 같으므로 별칭 후보 순회에서 Vaaya 후보를 건너뛴다.
   * 다른 후보가 없으면 그대로 시도해 업스트림 오류를 기록한다.
   */
  private exceedsVaayaBodyLimit(request: ChatRequest): boolean {
    try {
      return Buffer.byteLength(JSON.stringify(request), 'utf8') > VAAYA_MAX_REQUEST_BYTES;
    } catch {
      return false;
    }
  }

  /**
   * 명시 선택 전용 직통 공용 경로(Vaaya/SandBase/TokenHarbor/MoonMath/Naga/xKiro).
   * 등록된 해당 제공사 키로만 호출하고 실패하면 대체 모델 없이 시도 기록만 남긴다.
   * 통합 슬롯 풀에는 넣지 않는다: 임의의 모델 슬러그를 유료로 라우팅할 수 있어
   * 자동 선택/일반 요청이 잔액·예산을 몰래 소진할 수 있기 때문이다.
   */
  private async chatDirect(
    provider: LLMProvider,
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | null> {
    const adapter = this.adapters.get(provider);
    const keys = this.keyStore.getKeys(provider);
    if (!adapter || keys.length === 0) return null;
    const preferredKey = sticky?.preferredProvider === provider ? sticky.preferredKey : undefined;
    const startedAt = Date.now();
    const cursor = this.directCursors.get(provider) ?? 0;
    for (const { key, index } of this.orderKeysForUse(provider, keys, cursor, preferredKey)) {
      if (signal?.aborted) break;
      if (deadlineMs !== undefined && Date.now() - startedAt >= deadlineMs) break;
      if (this.cooldown.isModelBlocked(provider, targetModel)) break;
      if (this.quota.isExhaustedLocal(provider, targetModel, key)) continue;
      if (this.cooldown.isCoolingDown(provider, targetModel, key)) continue;
      this.rotator.acquireKey(provider, key);
      try {
        const attemptStartedAt = Date.now();
        const remainingMs =
          deadlineMs !== undefined ? Math.max(1, deadlineMs - (Date.now() - startedAt)) : 120_000;
        const result = await this.callWithColdStartRetry(
          adapter,
          request,
          targetModel,
          key,
          provider,
          attempts,
          signal,
          remainingMs
        );
        if (result.ok && result.response) {
          this.logSuccess('chat', provider, targetModel, key, Date.now() - attemptStartedAt);
          this.rehabilitate(provider, targetModel, key);
          this.directCursors.set(provider, (index + 1) % keys.length);
          this.rememberStickyRoute(
            sticky?.stickyKey,
            sticky?.stickyTargetModel ?? targetModel,
            provider,
            key
          );
          console.info(
            `[Gateway] ${provider} direct success: ${targetModel} (키: ${key.slice(-8)})`
          );
          return result.response;
        }
        const category = this.classifier.classify(result.status, result.errorBody);
        this.logAttempt(
          'chat',
          provider,
          targetModel,
          key,
          result.status,
          category,
          Date.now() - attemptStartedAt,
          result.errorBody
        );
        attempts.push({
          provider,
          modelId: targetModel,
          apiKeyHash: key.slice(-8),
          httpStatus: result.status,
          errorCategory: category,
          errorSnippet: result.errorBody.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
        await this.handleError(category, provider, targetModel, key, keys, {
          header: result.resetAt,
          errorBody: result.errorBody,
        });
        if (this.shouldBreakModelLoop(category, provider, targetModel)) break;
      } finally {
        this.rotator.releaseKey(provider, key);
      }
    }
    return null;
  }

  /** 명시 선택 전용 직통 공용 스트리밍 경로. 실패 시 상위 루프가 소진 에러로 변환한다. */
  private async chatStreamDirect(
    provider: LLMProvider,
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | null> {
    const adapter = this.adapters.get(provider);
    const keys = this.keyStore.getKeys(provider);
    if (!adapter?.callStream || keys.length === 0) return null;
    const preferredKey = sticky?.preferredProvider === provider ? sticky.preferredKey : undefined;
    const cursor = this.directCursors.get(provider) ?? 0;
    for (const { key, index } of this.orderKeysForUse(provider, keys, cursor, preferredKey)) {
      if (this.cooldown.isModelBlocked(provider, targetModel)) break;
      if (this.quota.isExhaustedLocal(provider, targetModel, key)) continue;
      if (this.cooldown.isCoolingDown(provider, targetModel, key)) continue;
      this.rotator.acquireKey(provider, key);
      try {
        const attemptStartedAt = Date.now();
        const result = await adapter.callStream(request, targetModel, key, 120_000);
        if (result.ok && result.stream) {
          this.logSuccess('chat-stream', provider, targetModel, key, Date.now() - attemptStartedAt);
          this.rehabilitate(provider, targetModel, key);
          this.directCursors.set(provider, (index + 1) % keys.length);
          this.rememberStickyRoute(
            sticky?.stickyKey,
            sticky?.stickyTargetModel ?? targetModel,
            provider,
            key
          );
          console.info(
            `[Gateway] ${provider} stream success: ${targetModel} (키: ${key.slice(-8)})`
          );
          return { ok: true, stream: result.stream };
        }
        const category = this.classifier.classify(result.status, result.errorBody);
        this.logAttempt(
          'chat-stream',
          provider,
          targetModel,
          key,
          result.status,
          category,
          Date.now() - attemptStartedAt,
          result.errorBody
        );
        attempts.push({
          provider,
          modelId: targetModel,
          apiKeyHash: key.slice(-8),
          httpStatus: result.status,
          errorCategory: category,
          errorSnippet: result.errorBody.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
        await this.handleError(category, provider, targetModel, key, keys, {
          header: result.resetAt,
          errorBody: result.errorBody,
        });
        if (this.shouldBreakModelLoop(category, provider, targetModel)) break;
      } finally {
        this.rotator.releaseKey(provider, key);
      }
    }
    return null;
  }

  private async chatVaayaDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | null> {
    return this.chatDirect('vaaya', request, targetModel, attempts, signal, deadlineMs, sticky);
  }

  private async chatStreamVaayaDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | null> {
    return this.chatStreamDirect('vaaya', request, targetModel, attempts, sticky);
  }

  /**
   * SandBase 직통 대상 여부. SandBase id는 벤더/모델 표기라 타 제공사와 겹칠 수 있어
   * 통합 슬롯 풀을 태우지 않고 명시 선택일 때만 직통한다:
   * - `sandbase/` 접두를 붙인 명시 요청 (업스트림 id로 벗겨 호출)
   * - SandBase 카탈로그에서 새로 합친 전용 모델(sandbaseIds)
   */
  private isSandbaseDirectModel(modelId: string): boolean {
    const trimmed = modelId.trim();
    return trimmed.startsWith('sandbase/') || modelService.isSandbaseModel(trimmed);
  }

  private async chatSandbaseDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | null> {
    return this.chatDirect('sandbase', request, targetModel, attempts, signal, deadlineMs, sticky);
  }

  private async chatStreamSandbaseDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | null> {
    return this.chatStreamDirect('sandbase', request, targetModel, attempts, sticky);
  }

  /**
   * TokenHarbor 직통 대상 여부. `tokenharbor/` 접두 명시 요청이거나
   * TokenHarbor 무료 카탈로그에서 새로 합친 전용 모델일 때만 직통한다.
   */
  private isTokenharborDirectModel(modelId: string): boolean {
    const trimmed = modelId.trim();
    return trimmed.startsWith('tokenharbor/') || modelService.isTokenharborModel(trimmed);
  }

  private async chatTokenharborDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | null> {
    return this.chatDirect(
      'tokenharbor',
      request,
      targetModel,
      attempts,
      signal,
      deadlineMs,
      sticky
    );
  }

  private async chatStreamTokenharborDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | null> {
    return this.chatStreamDirect('tokenharbor', request, targetModel, attempts, sticky);
  }

  /**
   * MoonMath(Zro) 직통 대상 여부. `moonmath/` 접두 명시 요청이거나
   * MoonMath 카탈로그에서 새로 합친 전용 모델일 때만 직통한다.
   */
  private isMoonmathDirectModel(modelId: string): boolean {
    const trimmed = modelId.trim();
    return trimmed.startsWith('moonmath/') || modelService.isMoonmathModel(trimmed);
  }

  private async chatMoonmathDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | null> {
    return this.chatDirect('moonmath', request, targetModel, attempts, signal, deadlineMs, sticky);
  }

  private async chatStreamMoonmathDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | null> {
    return this.chatStreamDirect('moonmath', request, targetModel, attempts, sticky);
  }

  /**
   * Naga 직통 대상 여부. `naga/` 접두 명시 요청이거나 Naga 무료 카탈로그에서
   * 새로 합친 전용 모델일 때만 직통한다.
   */
  private isNagaDirectModel(modelId: string): boolean {
    const trimmed = modelId.trim();
    return trimmed.startsWith('naga/') || modelService.isNagaModel(trimmed);
  }

  private async chatNagaDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | null> {
    return this.chatDirect('naga', request, targetModel, attempts, signal, deadlineMs, sticky);
  }

  private async chatStreamNagaDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | null> {
    return this.chatStreamDirect('naga', request, targetModel, attempts, sticky);
  }

  /**
   * xKiro 직통 대상 여부. `xkiro/` 접두 명시 요청이거나 xKiro 무료 카탈로그에서
   * 새로 합친 전용 모델일 때만 직통한다.
   */
  private isXkiroDirectModel(modelId: string): boolean {
    const trimmed = modelId.trim();
    return trimmed.startsWith('xkiro/') || modelService.isXkiroModel(trimmed);
  }

  private async chatXkiroDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    deadlineMs?: number,
    sticky?: StickyRoutingInfo
  ): Promise<ChatResponse | null> {
    return this.chatDirect('xkiro', request, targetModel, attempts, signal, deadlineMs, sticky);
  }

  private async chatStreamXkiroDirect(
    request: ChatRequest,
    targetModel: string,
    attempts: GatewayAttempt[],
    sticky?: StickyRoutingInfo
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | null> {
    return this.chatStreamDirect('xkiro', request, targetModel, attempts, sticky);
  }

  private appendKoreanRule(content: ChatMessage['content']): string | MessageContentPart[] {
    const rule =
      '\n출력은 반드시 한국어로만 작성한다. 중국어 한자와 일본어 가나를 한 글자도 사용하지 마라.';
    if (typeof content === 'string') return `${content}${rule}`;
    if (Array.isArray(content)) return [...content, { type: 'text', text: rule.trim() }];
    return rule.trim();
  }

  /**
   * 텍스트 전용 요청(동물 대화·트렌드·토론 자료 조사)은 한국어 출력만 기대한다.
   * 모델이 중국어·일본어를 섞어 내면 클라이언트 검증을 통과해 화면에 노출될 수 있어
   * 프롬프트에 언어 규칙을 보강하고, 응답도 게이트웨이에서 먼저 검증한다.
   */
  private prepareKoreanOutputRequest(request: ChatRequest): ChatRequest {
    const systemIndex = request.messages.findIndex((message) => message.role === 'system');
    const messages = request.messages.map((message, index) =>
      index === systemIndex
        ? { ...message, content: this.appendKoreanRule(message.content) }
        : message
    );
    if (systemIndex === -1) {
      messages.unshift({
        role: 'system',
        content:
          '출력은 반드시 한국어로만 작성한다. 중국어 한자와 일본어 가나를 한 글자도 사용하지 마라.',
      });
    }
    return { ...request, messages };
  }

  private recordLanguageRejection(
    attempts: GatewayAttempt[],
    provider: LLMProvider,
    modelId: string,
    apiKey: string,
    response: ChatResponse
  ): void {
    const snippet = response.choices
      .map((choice) => extractMessageText(choice?.message?.content))
      .join(' ')
      .slice(0, 200);
    attempts.push({
      provider,
      modelId,
      apiKeyHash: apiKey.slice(-8),
      httpStatus: 200,
      errorCategory: 'invalid_output_language',
      errorSnippet: `출력 언어 가드 거부: ${snippet}`,
      attemptedAt: new Date().toISOString(),
    });
    this.logAttempt(
      'chat',
      provider,
      modelId,
      apiKey,
      200,
      'invalid_output_language',
      null,
      snippet
    );
    console.warn(
      `[Gateway] 기대 언어와 다른 문자 감지 → ${provider}:${modelId} 응답 거부, 다음 후보로 전환`
    );
  }

  async chat(
    request: ChatRequest,
    opencodeKeyOverride?: string,
    options?: {
      textOnlyModels?: boolean;
      outputLanguage?: OutputLanguage;
      preferFastNonReasoning?: boolean;
      signal?: AbortSignal;
      deadlineMs?: number;
      routingRole?: 'fast-extract' | 'deep-judge';
      modelFamily?: string;
      excludeFamilies?: string[];
      sessionKey?: string;
    }
  ): Promise<ChatResponse | GatewayError> {
    this.refreshKeyPoolsInBackground();
    const attempts: GatewayAttempt[] = [];
    const signal = options?.signal;
    const deadlineMs = options?.deadlineMs ?? 60_000;
    const startedAt = Date.now();
    const isAborted = (): boolean =>
      Boolean(signal?.aborted || Date.now() - startedAt >= deadlineMs);
    const abortedError = (): GatewayError => ({
      error: {
        code: 'GATEWAY_REQUEST_ABORTED',
        message: '요청 시간 예산을 초과했거나 클라이언트가 취소했습니다.',
        type: 'gateway_error',
        attempts,
      },
    });

    // 출력 언어 가드: 텍스트 전용 요청의 하위 호환 기본값은 'ko'.
    // 'ko'일 때만 시스템 프롬프트에 한국어 규칙을 주입하고, 다른 언어에는 절대 넣지 않는다.
    const outputLanguage = options?.outputLanguage ?? (options?.textOnlyModels ? 'ko' : 'any');
    const enforceLanguageGuard = outputLanguage !== 'any';
    const effectiveRequest =
      outputLanguage === 'ko' ? this.prepareKoreanOutputRequest(request) : request;

    const requireTools = this.requestNeedsToolCalling(effectiveRequest);
    const directModel = request.model?.trim();
    if (directModel?.startsWith('opencode/')) {
      if (requireTools) {
        return {
          error: {
            code: 'GATEWAY_MODEL_NOT_SUPPORTED',
            message: `요청 모델 ${directModel}은(는) opencode-shim 텍스트 전용 경로라 도구 호출(tools)을 지원하지 않아요. deepseek-4.1 등 도구 호출 지원 모델을 사용해 주세요.`,
            type: 'gateway_error',
            attempts,
          },
        } as GatewayError;
      }
      if (isAborted()) return abortedError();
      const directResult = await this.chatOpenCode(
        effectiveRequest,
        directModel,
        opencodeKeyOverride,
        signal,
        deadlineMs
      );
      if ('error' in directResult) return directResult;
      if (!enforceLanguageGuard || isExpectedLanguageOutput(directResult, outputLanguage)) {
        return directResult;
      }
      this.recordLanguageRejection(
        attempts,
        'opencode',
        directModel,
        opencodeKeyOverride ?? '',
        directResult
      );
      // 명시 모델은 그대로 재시도하지 않고 로컬 폴백을 쓰도록 언어 오류를 반환한다.
      return {
        error: {
          code: 'GATEWAY_OUTPUT_LANGUAGE_REJECTED',
          message: `요청 모델 ${directModel}이(가) 기대 언어(${outputLanguage})와 다른 문자로 응답했습니다.`,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }
    if (isAborted()) return abortedError();
    const stickySessionKey = options?.sessionKey ?? deriveSessionKeyFromChatRequest(request);
    const stickyAlias = this.resolveStickyAliasName(request.model);
    const stickyKey =
      stickyAlias && stickySessionKey
        ? this.buildStickyRouteKey(stickyAlias, stickySessionKey, requireTools)
        : undefined;
    const stickyRoute = stickyKey ? this.getStickyRoute(stickyKey) : undefined;
    const requiredInputs = this.inferRequiredInputs(effectiveRequest);
    const preferFastNonReasoning =
      options?.preferFastNonReasoning === true ||
      options?.routingRole === 'fast-extract' ||
      (options?.textOnlyModels === true && isReasoningDisabledEffort(request.reasoning_effort));
    const targetModels = await this.resolveTargetModels(
      request.model,
      requiredInputs,
      'text',
      options?.textOnlyModels === true,
      preferFastNonReasoning,
      requireTools,
      {
        routingRole: options?.routingRole,
        modelFamily: options?.modelFamily,
        excludeFamilies: options?.excludeFamilies,
        sticky: stickyKey && stickyRoute ? { stickyKey, route: stickyRoute } : undefined,
      }
    );
    const isGeminiDirectRequest = Boolean(request.model?.trim().startsWith('gemini'));
    // 명시 모델이 대상에서 제외됐으면(모달리티 불일치/제공사에서 내려짐) 대체하지 않고 에러로 끝낸다.
    if (targetModels.length === 0) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `요청 모델 ${request.model?.trim()}은(는) 이 엔드포인트에서 지원되지 않아요.`,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    for (const targetModel of targetModels) {
      if (isAborted()) return abortedError();
      const sticky = this.stickyRoutingFor(stickyKey, targetModel);
      const modelRequest = await this.adaptRequestForModel(effectiveRequest, targetModel);
      if (targetModel.startsWith('opencode/')) {
        const opencodeResult = await this.chatOpenCode(
          effectiveRequest,
          targetModel,
          opencodeKeyOverride,
          signal,
          deadlineMs,
          sticky
        );
        if (!('error' in opencodeResult)) {
          if (!enforceLanguageGuard || isExpectedLanguageOutput(opencodeResult, outputLanguage)) {
            return opencodeResult;
          }
          this.recordLanguageRejection(
            attempts,
            'opencode',
            targetModel,
            opencodeKeyOverride ?? '',
            opencodeResult
          );
          continue;
        }
        attempts.push(...(opencodeResult.error.attempts ?? []));
        continue;
      }

      // Vaaya 티어 별칭(vaaya/*)과 Vaaya 무료 전용 모델은 Vaaya 직통으로만 호출한다.
      // 통합 슬롯 풀을 거치면 타 제공사 슬롯의 404/유료 라우팅이 섞일 수 있다.
      // 본문이 512KB를 넘으면 Vaaya는 413을 돌려주므로, 다른 후보가 남아 있으면 건너뛴다.
      if (this.isVaayaDirectModel(targetModel)) {
        if (targetModels.length > 1 && this.exceedsVaayaBodyLimit(modelRequest)) {
          console.info(
            `[Gateway] 요청 본문이 Vaaya 512KB 한도를 넘어 ${targetModel} 후보를 건너뜁니다.`
          );
          continue;
        }
        const vaayaResult = await this.chatVaayaDirect(
          modelRequest,
          targetModel,
          attempts,
          signal,
          deadlineMs,
          sticky
        );
        if (vaayaResult) {
          if (!enforceLanguageGuard || isExpectedLanguageOutput(vaayaResult, outputLanguage)) {
            return vaayaResult;
          }
          this.recordLanguageRejection(attempts, 'vaaya', targetModel, '', vaayaResult);
        }
        continue;
      }

      // SandBase 카탈로그 전용 모델과 sandbase/ 접두 명시 요청은 SandBase 직통으로만 호출한다.
      // 통합 슬롯 풀을 거치면 타 제공사 슬롯의 404/유료 라우팅이 섞일 수 있다.
      if (this.isSandbaseDirectModel(targetModel)) {
        const sandbaseResult = await this.chatSandbaseDirect(
          modelRequest,
          toSandbaseUpstreamModelId(targetModel),
          attempts,
          signal,
          deadlineMs,
          sticky
        );
        if (sandbaseResult) {
          if (!enforceLanguageGuard || isExpectedLanguageOutput(sandbaseResult, outputLanguage)) {
            return sandbaseResult;
          }
          this.recordLanguageRejection(attempts, 'sandbase', targetModel, '', sandbaseResult);
        }
        continue;
      }

      // TokenHarbor 전용 무료 모델과 tokenharbor/ 접두 명시 요청은 TokenHarbor 직통으로만 호출한다.
      if (this.isTokenharborDirectModel(targetModel)) {
        const tokenharborResult = await this.chatTokenharborDirect(
          modelRequest,
          toTokenharborUpstreamModelId(targetModel),
          attempts,
          signal,
          deadlineMs,
          sticky
        );
        if (tokenharborResult) {
          if (
            !enforceLanguageGuard ||
            isExpectedLanguageOutput(tokenharborResult, outputLanguage)
          ) {
            return tokenharborResult;
          }
          this.recordLanguageRejection(attempts, 'tokenharbor', targetModel, '', tokenharborResult);
        }
        continue;
      }

      // MoonMath 전용 모델과 moonmath/ 접두 명시 요청은 MoonMath 직통으로만 호출한다.
      if (this.isMoonmathDirectModel(targetModel)) {
        const moonmathResult = await this.chatMoonmathDirect(
          modelRequest,
          toMoonmathUpstreamModelId(targetModel),
          attempts,
          signal,
          deadlineMs,
          sticky
        );
        if (moonmathResult) {
          if (!enforceLanguageGuard || isExpectedLanguageOutput(moonmathResult, outputLanguage)) {
            return moonmathResult;
          }
          this.recordLanguageRejection(attempts, 'moonmath', targetModel, '', moonmathResult);
        }
        continue;
      }

      // Naga 전용 무료 모델과 naga/ 접두 명시 요청은 Naga 직통으로만 호출한다.
      if (this.isNagaDirectModel(targetModel)) {
        const nagaResult = await this.chatNagaDirect(
          modelRequest,
          toNagaUpstreamModelId(targetModel),
          attempts,
          signal,
          deadlineMs,
          sticky
        );
        if (nagaResult) {
          if (!enforceLanguageGuard || isExpectedLanguageOutput(nagaResult, outputLanguage)) {
            return nagaResult;
          }
          this.recordLanguageRejection(attempts, 'naga', targetModel, '', nagaResult);
        }
        continue;
      }

      // xKiro 전용 무료 모델과 xkiro/ 접두 명시 요청은 xKiro 직통으로만 호출한다.
      if (this.isXkiroDirectModel(targetModel)) {
        const xkiroResult = await this.chatXkiroDirect(
          modelRequest,
          toXkiroUpstreamModelId(targetModel),
          attempts,
          signal,
          deadlineMs,
          sticky
        );
        if (xkiroResult) {
          if (!enforceLanguageGuard || isExpectedLanguageOutput(xkiroResult, outputLanguage)) {
            return xkiroResult;
          }
          this.recordLanguageRejection(attempts, 'xkiro', targetModel, '', xkiroResult);
        }
        continue;
      }

      const isGeminiDirect = targetModel.startsWith('gemini');

      // 1. OpenRouter / Kilo / Cline 통합 슬롯 풀 (교차 라운드빈 로테이션)
      if (!isGeminiDirect && this.slots.length > 0) {
        // 시간 예산이 있는 요청(동물 대화 등)은 모델당 키 시도 상한을 둬 다음 모델로 빨리 넘어간다.
        const maxAttempts = options?.deadlineMs
          ? Math.min(this.slots.length, 4)
          : this.slots.length;
        let consecutiveServerErrors = 0;
        const preferredSlot =
          sticky?.preferredProvider && sticky.preferredKey
            ? { provider: sticky.preferredProvider, key: sticky.preferredKey }
            : undefined;
        const triedSlots = new Set<string>();
        console.info(
          `[Gateway] 🚀 통합 풀 호출 시작 (총 ${this.slots.length}개 슬롯 교차 로테이션, 최대 ${maxAttempts}회 시도, 모델=${targetModel})`
        );

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          if (isAborted()) break;
          const slot = this.getNextSlot(
            targetModel,
            attempt === 1 ? preferredSlot : undefined,
            triedSlots
          );
          if (!slot) break;

          const { provider, key } = slot;
          triedSlots.add(`${provider}:${key}`);
          const keyMasked = key.length > 12 ? `${key.slice(0, 8)}...${key.slice(-4)}` : '***';

          if (this.cooldown.isCoolingDown(provider, targetModel, key)) {
            continue;
          }

          const adapter = this.adapters.get(provider);
          if (!adapter) continue;

          this.rotator.acquireKey(provider, key);
          try {
            const attemptStartedAt = Date.now();
            const result = await this.callWithColdStartRetry(
              adapter,
              modelRequest,
              targetModel,
              key,
              provider,
              attempts,
              signal,
              deadlineMs
            );
            if (isAborted()) break;

            if (result.ok && result.response) {
              if (
                !enforceLanguageGuard ||
                isExpectedLanguageOutput(result.response, outputLanguage)
              ) {
                this.logSuccess('chat', provider, targetModel, key, Date.now() - attemptStartedAt);
                this.rehabilitate(provider, targetModel, key);
                this.rememberStickyRoute(
                  sticky?.stickyKey,
                  sticky?.stickyTargetModel ?? targetModel,
                  provider,
                  key
                );
                console.info(`[Gateway] Success: [${provider}] ${targetModel} (키: ${keyMasked})`);
                return result.response;
              }
              this.recordLanguageRejection(attempts, provider, targetModel, key, result.response);
              continue;
            }

            const category = this.classifier.classify(result.status, result.errorBody);
            this.logAttempt(
              'chat',
              provider,
              targetModel,
              key,
              result.status,
              category,
              Date.now() - attemptStartedAt,
              result.errorBody
            );
            attempts.push({
              provider,
              modelId: targetModel,
              apiKeyHash: key.slice(-8),
              httpStatus: result.status,
              errorCategory: category,
              errorSnippet: result.errorBody.slice(0, 200),
              attemptedAt: new Date().toISOString(),
            });

            if (result.status === 429) {
              consecutiveServerErrors = 0;
              // RPM/TPM은 쿨다운, 일일 소진(RPD)은 리셋 시각까지 사용 제외로 처리한다.
              const allProviderKeys = this.slots
                .filter((slot) => slot.provider === provider)
                .map((slot) => slot.key);
              const failureOutcome = await this.handleError(
                category,
                provider,
                targetModel,
                key,
                allProviderKeys,
                {
                  header: result.resetAt,
                  errorBody: result.errorBody,
                }
              );
              console.warn(
                `[Gateway] 429 RateLimit 감지 ([${provider}], 키: ${keyMasked}, ${category}) -> 다음 슬롯으로 전환 (시도 ${attempt}/${maxAttempts})`
              );
              // 공유 한도로 회로가 열렸으면 남은 키를 더 태우지 않고 다음 모델로 간다.
              if (failureOutcome.circuitOpened) {
                console.info(
                  `[Gateway] 공유 한도 회로 개방 → 다음 모델로 전환: ${provider}:${targetModel} (${category})`
                );
                break;
              }
            } else if (
              result.status === 500 ||
              result.status === 502 ||
              result.status === 503 ||
              result.status === 504
            ) {
              consecutiveServerErrors += 1;
              console.warn(
                `[Gateway] ⚠️ [${provider}] HTTP ${result.status} -> 다음 슬롯으로 전환 (키: ${keyMasked}) (시도 ${attempt}/${maxAttempts})`
              );
              this.cooldown.setCooldown(provider, targetModel, key, 60_000, 'server_overloaded');
              if (consecutiveServerErrors >= 2) {
                console.info(
                  `[Gateway] 연속 ${consecutiveServerErrors}회 서버 오류(${result.status}) → 다음 모델로 전환: ${provider}:${targetModel}`
                );
                break;
              }
            } else {
              consecutiveServerErrors = 0;
              console.warn(
                `[Gateway] HTTP ${result.status} ([${provider}], 키: ${keyMasked}): ${result.errorBody.slice(0, 180)} (시도 ${attempt}/${maxAttempts})`
              );
              const providerKeys = this.slots
                .filter((slot) => slot.provider === provider)
                .map((slot) => slot.key);
              await this.handleError(category, provider, targetModel, key, providerKeys, {
                header: result.resetAt,
                errorBody: result.errorBody,
              });
              if (this.shouldBreakModelLoop(category, provider, targetModel)) {
                console.info(
                  `[Gateway] 다음 모델로 전환: ${provider}:${targetModel} (${category})`
                );
                break;
              }
            }

            // 401/402/403/404(가드레일/미존재)는 키를 바꿔도 즉시 다음 슬롯/모델로 가는 편이 지연이 적다.
            if (
              attempt < maxAttempts &&
              category !== 'unauthorized' &&
              category !== 'insufficient_credits' &&
              category !== 'forbidden' &&
              category !== 'provider_rejected' &&
              category !== 'model_not_found'
            ) {
              await new Promise((r) => setTimeout(r, 400));
            }
          } finally {
            this.rotator.releaseKey(provider, key);
          }
        }
      }
    }

    // 2. Gemini 직통 또는 통합 풀 소진 시 Gemini 폴백
    // 텍스트 전용 요청에서는 멀티모달 Gemini로 새지 않도록 폴백을 건너뜀다.
    // 명시 모델이 Gemini가 아니면 대체 모델로 응답하지 않고 폴백을 건너뛴다(엄격 모드).
    const geminiAdapter = this.adapters.get('gemini');
    const geminiKeys = this.keyStore.getKeys('gemini');
    const explicitModel = Boolean(request.model?.trim());
    if (
      !options?.textOnlyModels &&
      (!explicitModel || isGeminiDirectRequest) &&
      geminiAdapter &&
      geminiKeys.length > 0
    ) {
      const geminiModel = isGeminiDirectRequest
        ? request.model?.trim() || 'gemini-3.5-flash-lite'
        : 'gemini-3.5-flash-lite';
      for (const { key: apiKey, index } of this.orderKeysForUse(
        'gemini',
        geminiKeys,
        this.geminiIndex
      )) {
        if (this.cooldown.isModelBlocked('gemini', geminiModel)) break;
        if (this.cooldown.isCoolingDown('gemini', geminiModel, apiKey)) continue;
        this.rotator.acquireKey('gemini', apiKey);
        try {
          const attemptStartedAt = Date.now();
          const result = await this.callWithColdStartRetry(
            geminiAdapter,
            request,
            geminiModel,
            apiKey,
            'gemini',
            attempts
          );
          if (result.ok && result.response) {
            this.logSuccess('chat', 'gemini', geminiModel, apiKey, Date.now() - attemptStartedAt);
            this.rehabilitate('gemini', geminiModel, apiKey);
            this.geminiIndex = (index + 1) % geminiKeys.length;
            console.info(`[Gateway] Fallback success: [gemini] ${geminiModel}`);
            return result.response;
          }
          const category = this.classifier.classify(result.status, result.errorBody);
          this.logAttempt(
            'chat',
            'gemini',
            geminiModel,
            apiKey,
            result.status,
            category,
            Date.now() - attemptStartedAt,
            result.errorBody
          );
          attempts.push({
            provider: 'gemini',
            modelId: geminiModel,
            apiKeyHash: apiKey.slice(-8),
            httpStatus: result.status,
            errorCategory: category,
            errorSnippet: result.errorBody.slice(0, 200),
            attemptedAt: new Date().toISOString(),
          });
          await this.handleError(category, 'gemini', geminiModel, apiKey, geminiKeys, {
            header: result.resetAt,
            errorBody: result.errorBody,
          });
        } finally {
          this.rotator.releaseKey('gemini', apiKey);
        }
      }
    }

    // 언어 가드 거부가 있으면 단순 키 소진이 아닌 출력 언어 문제로 별도 보고한다.
    const languageRejections = attempts.filter(
      (attempt) => attempt.errorCategory === 'invalid_output_language'
    );
    if (languageRejections.length > 0) {
      await this.errorLogger.critical(
        'GATEWAY_OUTPUT_LANGUAGE_REJECTED',
        `한국어 출력 요청에서 중국어·일본어 문자가 섞인 응답 ${languageRejections.length}건을 거부했습니다`,
        {
          attemptsCount: attempts.length,
          modelRequested: request.model,
          lastAttempts: attempts.slice(-5),
        }
      );
      return {
        error: {
          code: 'GATEWAY_OUTPUT_LANGUAGE_REJECTED',
          message:
            '모든 후보 모델이 한국어가 아닌 문자를 포함해 응답해 출력 언어 가드에 걸렸습니다.',
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    // 모든 제공사/모델/키 소진
    await this.errorLogger.critical(
      'GATEWAY_ALL_KEYS_EXHAUSTED',
      '모든 LLM 제공사의 키와 모델이 소진되었습니다',
      {
        attemptsCount: attempts.length,
        modelRequested: request.model,
        lastAttempts: attempts.slice(-5),
      }
    );

    return {
      error: {
        code: 'GATEWAY_ALL_EXHAUSTED',
        message: '모든 LLM 제공사의 키와 모델이 소진되었습니다',
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  async chatStream(
    request: ChatRequest,
    opencodeKeyOverride?: string,
    options?: {
      routingRole?: 'fast-extract' | 'deep-judge';
      modelFamily?: string;
      excludeFamilies?: string[];
      sessionKey?: string;
    }
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | GatewayError> {
    this.refreshKeyPoolsInBackground();
    const attempts: GatewayAttempt[] = [];
    const requireTools = this.requestNeedsToolCalling(request);
    const directModel = request.model?.trim();
    if (directModel?.startsWith('opencode/')) {
      if (requireTools) {
        return {
          error: {
            code: 'GATEWAY_MODEL_NOT_SUPPORTED',
            message: `요청 모델 ${directModel}은(는) opencode-shim 텍스트 전용 경로라 도구 호출(tools)을 지원하지 않아요. deepseek-4.1 등 도구 호출 지원 모델을 사용해 주세요.`,
            type: 'gateway_error',
            attempts,
          },
        } as GatewayError;
      }
      return this.chatStreamOpenCode(request, directModel, opencodeKeyOverride);
    }
    const stickySessionKey = options?.sessionKey ?? deriveSessionKeyFromChatRequest(request);
    const stickyAlias = this.resolveStickyAliasName(request.model);
    const stickyKey =
      stickyAlias && stickySessionKey
        ? this.buildStickyRouteKey(stickyAlias, stickySessionKey, requireTools)
        : undefined;
    const stickyRoute = stickyKey ? this.getStickyRoute(stickyKey) : undefined;
    const requiredInputs = this.inferRequiredInputs(request);
    const targetModels = await this.resolveTargetModels(
      request.model,
      requiredInputs,
      'text',
      false,
      options?.routingRole === 'fast-extract',
      requireTools,
      {
        routingRole: options?.routingRole,
        modelFamily: options?.modelFamily,
        excludeFamilies: options?.excludeFamilies,
        sticky: stickyKey && stickyRoute ? { stickyKey, route: stickyRoute } : undefined,
      }
    );
    const isGeminiDirectRequest = Boolean(request.model?.trim().startsWith('gemini'));
    // 명시 모델이 대상에서 제외됐으면(모달리티 불일치/제공사에서 내려짐) 대체하지 않고 에러로 끝낸다.
    if (targetModels.length === 0) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `요청 모델 ${request.model?.trim()}은(는) 이 엔드포인트에서 지원되지 않아요.`,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    for (const targetModel of targetModels) {
      const sticky = this.stickyRoutingFor(stickyKey, targetModel);
      const modelRequest = await this.adaptRequestForModel(request, targetModel);
      if (targetModel.startsWith('opencode/')) {
        const opencodeResult = await this.chatStreamOpenCode(
          request,
          targetModel,
          opencodeKeyOverride,
          sticky
        );
        if (!('error' in opencodeResult)) return opencodeResult;
        attempts.push(...(opencodeResult.error.attempts ?? []));
        continue;
      }
      // Vaaya 티어 별칭/전용 무료 모델은 Vaaya 직통 스트리밍으로만 호출한다.
      // 본문이 512KB를 넘으면 Vaaya는 413을 돌려주므로, 다른 후보가 남아 있으면 건너뛴다.
      if (this.isVaayaDirectModel(targetModel)) {
        if (targetModels.length > 1 && this.exceedsVaayaBodyLimit(modelRequest)) {
          console.info(
            `[Gateway] 요청 본문이 Vaaya 512KB 한도를 넘어 ${targetModel} 후보를 건너뜁니다.`
          );
          continue;
        }
        const vaayaResult = await this.chatStreamVaayaDirect(
          modelRequest,
          targetModel,
          attempts,
          sticky
        );
        if (vaayaResult) return vaayaResult;
        continue;
      }
      // SandBase 전용 모델/sandbase/ 접두 명시 요청은 SandBase 직통 스트리밍으로만 호출한다.
      if (this.isSandbaseDirectModel(targetModel)) {
        const sandbaseResult = await this.chatStreamSandbaseDirect(
          modelRequest,
          toSandbaseUpstreamModelId(targetModel),
          attempts,
          sticky
        );
        if (sandbaseResult) return sandbaseResult;
        continue;
      }
      // TokenHarbor/MoonMath/Naga/xKiro 전용 모델·접두 명시 요청도 각 직통 스트리밍으로만 호출한다.
      if (this.isTokenharborDirectModel(targetModel)) {
        const tokenharborResult = await this.chatStreamTokenharborDirect(
          modelRequest,
          toTokenharborUpstreamModelId(targetModel),
          attempts,
          sticky
        );
        if (tokenharborResult) return tokenharborResult;
        continue;
      }
      if (this.isMoonmathDirectModel(targetModel)) {
        const moonmathResult = await this.chatStreamMoonmathDirect(
          modelRequest,
          toMoonmathUpstreamModelId(targetModel),
          attempts,
          sticky
        );
        if (moonmathResult) return moonmathResult;
        continue;
      }
      if (this.isNagaDirectModel(targetModel)) {
        const nagaResult = await this.chatStreamNagaDirect(
          modelRequest,
          toNagaUpstreamModelId(targetModel),
          attempts,
          sticky
        );
        if (nagaResult) return nagaResult;
        continue;
      }
      if (this.isXkiroDirectModel(targetModel)) {
        const xkiroResult = await this.chatStreamXkiroDirect(
          modelRequest,
          toXkiroUpstreamModelId(targetModel),
          attempts,
          sticky
        );
        if (xkiroResult) return xkiroResult;
        continue;
      }
      const isGeminiDirect = targetModel.startsWith('gemini');

      // 1. OpenRouter / Kilo / Cline 통합 슬롯 풀 (교차 라운드로빈 로테이션)
      if (!isGeminiDirect && this.slots.length > 0) {
        // 실패한 키는 즉시 쿨다운되므로 같은 키를 두 번 시도할 이유가 없다.
        const maxAttempts = this.slots.length;
        const preferredSlot =
          sticky?.preferredProvider && sticky.preferredKey
            ? { provider: sticky.preferredProvider, key: sticky.preferredKey }
            : undefined;
        const triedSlots = new Set<string>();
        console.info(
          `[Gateway] 🚀 통합 풀 호출 시작 (총 ${this.slots.length}개 슬롯 교차 로테이션, 최대 ${maxAttempts}회 시도, 모델=${targetModel})`
        );

        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          const slot = this.getNextSlot(
            targetModel,
            attempt === 1 ? preferredSlot : undefined,
            triedSlots
          );
          if (!slot) break;

          const { provider, key } = slot;
          triedSlots.add(`${provider}:${key}`);
          const keyMasked = key.length > 12 ? `${key.slice(0, 8)}...${key.slice(-4)}` : '***';

          if (this.cooldown.isCoolingDown(provider, targetModel, key)) {
            continue;
          }

          const adapter = this.adapters.get(provider);
          if (!adapter || !adapter.callStream) {
            continue;
          }

          this.rotator.acquireKey(provider, key);
          try {
            const attemptStartedAt = Date.now();
            const result = await adapter.callStream(modelRequest, targetModel, key, 120_000);
            if (result.ok && result.stream) {
              this.logSuccess(
                'chat-stream',
                provider,
                targetModel,
                key,
                Date.now() - attemptStartedAt
              );
              this.rehabilitate(provider, targetModel, key);
              this.rememberStickyRoute(
                sticky?.stickyKey,
                sticky?.stickyTargetModel ?? targetModel,
                provider,
                key
              );
              console.info(
                `[Gateway] Stream success: [${provider}] ${targetModel} (키: ${keyMasked})`
              );
              return { ok: true, stream: result.stream };
            }

            const category = this.classifier.classify(result.status, result.errorBody);
            this.logAttempt(
              'chat-stream',
              provider,
              targetModel,
              key,
              result.status,
              category,
              Date.now() - attemptStartedAt,
              result.errorBody
            );
            attempts.push({
              provider,
              modelId: targetModel,
              apiKeyHash: key.slice(-8),
              httpStatus: result.status,
              errorCategory: category,
              errorSnippet: result.errorBody.slice(0, 200),
              attemptedAt: new Date().toISOString(),
            });

            if (result.status === 429) {
              // RPM/TPM은 쿨다운, 일일 소진(RPD)은 리셋 시각까지 사용 제외로 처리한다.
              const allProviderKeys = this.slots
                .filter((slot) => slot.provider === provider)
                .map((slot) => slot.key);
              const failureOutcome = await this.handleError(
                category,
                provider,
                targetModel,
                key,
                allProviderKeys,
                {
                  header: result.resetAt,
                  errorBody: result.errorBody,
                }
              );
              console.warn(
                `[Gateway] 429 RateLimit 감지 ([${provider}], 키: ${keyMasked}, ${category}) -> 다음 슬롯으로 전환 (시도 ${attempt}/${maxAttempts})`
              );
              if (failureOutcome.circuitOpened) {
                console.info(
                  `[Gateway] 공유 한도 회로 개방 → 다음 모델로 전환: ${provider}:${targetModel} (${category})`
                );
                break;
              }
            } else if (
              result.status === 500 ||
              result.status === 502 ||
              result.status === 503 ||
              result.status === 504
            ) {
              console.warn(
                `[Gateway] ⚠️ [${provider}] HTTP ${result.status} -> 다음 슬롯으로 전환 (키: ${keyMasked}) (시도 ${attempt}/${maxAttempts})`
              );
              this.cooldown.setCooldown(provider, targetModel, key, 15_000, 'server_overloaded');
            } else {
              console.warn(
                `[Gateway] HTTP ${result.status} ([${provider}], 키: ${keyMasked}): ${result.errorBody.slice(0, 180)} (시도 ${attempt}/${maxAttempts})`
              );
              const providerKeys = this.slots
                .filter((slot) => slot.provider === provider)
                .map((slot) => slot.key);
              await this.handleError(category, provider, targetModel, key, providerKeys, {
                header: result.resetAt,
                errorBody: result.errorBody,
              });
              if (this.shouldBreakModelLoop(category, provider, targetModel)) {
                console.info(
                  `[Gateway] 다음 모델로 전환: ${provider}:${targetModel} (${category})`
                );
                break;
              }
            }

            // 401/402/403은 모델/키를 바꿔도 소용이 없으므로 400ms 대기 없이 다음 슬롯으로 넘어간다.
            if (
              attempt < maxAttempts &&
              category !== 'unauthorized' &&
              category !== 'insufficient_credits' &&
              category !== 'forbidden'
            ) {
              await new Promise((r) => setTimeout(r, 400));
            }
          } finally {
            this.rotator.releaseKey(provider, key);
          }
        }
      }
    }

    // 2. Gemini 직통 또는 통합 풀 소진 시 Gemini 폴백
    // 명시 모델이 Gemini가 아니면 대체 모델로 응답하지 않고 폴백을 건너뛴다(엄격 모드).
    const geminiAdapter = this.adapters.get('gemini');
    const geminiKeys = this.keyStore.getKeys('gemini');
    if (
      (!directModel || isGeminiDirectRequest) &&
      geminiAdapter?.callStream &&
      geminiKeys.length > 0
    ) {
      const geminiModel = isGeminiDirectRequest
        ? request.model?.trim() || 'gemini-3.5-flash-lite'
        : 'gemini-3.5-flash-lite';
      for (const { key: apiKey, index } of this.orderKeysForUse(
        'gemini',
        geminiKeys,
        this.geminiIndex
      )) {
        if (this.cooldown.isModelBlocked('gemini', geminiModel)) break;
        if (this.cooldown.isCoolingDown('gemini', geminiModel, apiKey)) continue;
        this.rotator.acquireKey('gemini', apiKey);
        try {
          const attemptStartedAt = Date.now();
          const result = await geminiAdapter.callStream(request, geminiModel, apiKey, 120_000);
          if (result.ok && result.stream) {
            this.logSuccess(
              'chat-stream',
              'gemini',
              geminiModel,
              apiKey,
              Date.now() - attemptStartedAt
            );
            this.rehabilitate('gemini', geminiModel, apiKey);
            this.geminiIndex = (index + 1) % geminiKeys.length;
            console.info(`[Gateway] Stream fallback success: [gemini] ${geminiModel}`);
            return { ok: true, stream: result.stream };
          }
          const category = this.classifier.classify(result.status, result.errorBody);
          this.logAttempt(
            'chat-stream',
            'gemini',
            geminiModel,
            apiKey,
            result.status,
            category,
            Date.now() - attemptStartedAt,
            result.errorBody
          );
          attempts.push({
            provider: 'gemini',
            modelId: geminiModel,
            apiKeyHash: apiKey.slice(-8),
            httpStatus: result.status,
            errorCategory: category,
            errorSnippet: result.errorBody.slice(0, 200),
            attemptedAt: new Date().toISOString(),
          });
          await this.handleError(category, 'gemini', geminiModel, apiKey, geminiKeys, {
            header: result.resetAt,
            errorBody: result.errorBody,
          });
        } finally {
          this.rotator.releaseKey('gemini', apiKey);
        }
      }
    }

    // 모든 제공사/키 소진
    await this.errorLogger.critical(
      'GATEWAY_ALL_KEYS_EXHAUSTED',
      '모든 LLM 제공사의 키와 모델이 소진되었습니다',
      {
        attemptsCount: attempts.length,
        modelRequested: request.model,
        lastAttempts: attempts.slice(-5),
      }
    );

    return {
      error: {
        code: 'GATEWAY_ALL_EXHAUSTED',
        message: '모든 LLM 제공사의 키와 모델이 소진되었습니다',
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  /**
   * 이미지 생성 (OpenRouter Image API).
   * 텍스트 채팅과 달리 /api/v1/images 엔드포인트를 사용하며 스트리밍을 지원하지 않는다.
   * 무료 이미지 모델은 계정 가드레일(ZDR/학습 데이터 거부)에 걸릴 수 있으므로
   * 요청마다 zdr=false, data_collection=allow 를 명시하고 사용 가능한 키로 로테이션한다.
   */
  async generateImage(
    request: ImageGenerationRequest
  ): Promise<ImageGenerationResponse | GatewayError> {
    const autoModel = await modelService.selectBestModel({
      outputModality: 'image',
      requiredInputs: ['text'],
    });
    const model = request.model?.trim() || autoModel?.id;
    const keys = this.keyStore.getKeys('openrouter');
    const attempts: GatewayAttempt[] = [];

    // 기본 이미지 모델이 없는 껍데기 상태: 명시 모델 없이는 죽은 모델로 호출하지 않는다.
    if (!model) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: '사용 가능한 이미지 생성 모델이 없어요. model을 명시해 주세요.',
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    if (keys.length === 0) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: '이미지 생성을 위한 OpenRouter API 키가 설정되지 않았어요.',
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    // 모든 키를 한 번씩 시도 (가드레일/할당량에 걸린 키는 건너뛴다)
    for (let attempt = 1; attempt <= keys.length; attempt++) {
      const apiKey = keys[(attempt - 1) % keys.length];
      const keyMasked = apiKey.length > 12 ? `${apiKey.slice(0, 8)}...${apiKey.slice(-4)}` : '***';

      if (this.cooldown.isCoolingDown('openrouter', model, apiKey)) continue;

      try {
        const attemptStartedAt = Date.now();
        const result = await this.callImageApi(request, model, apiKey, 120_000);
        if (result.ok && result.response) {
          this.logSuccess('images', 'openrouter', model, apiKey, Date.now() - attemptStartedAt);
          console.info(`[Gateway] Image success: [openrouter] ${model} (키: ${keyMasked})`);
          return result.response;
        }

        const category = this.classifier.classify(result.status, result.errorBody);
        this.logAttempt(
          'images',
          'openrouter',
          model,
          apiKey,
          result.status,
          category,
          Date.now() - attemptStartedAt,
          result.errorBody
        );
        attempts.push({
          provider: 'openrouter',
          modelId: model,
          apiKeyHash: apiKey.slice(-8),
          httpStatus: result.status,
          errorCategory: category,
          errorSnippet: result.errorBody.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });

        if (result.status === 404) {
          // 가드레일/모델 미지원 — 해당 키는 하루 동안 이미지 생성에 사용하지 않는다
          this.cooldown.setCooldown('openrouter', model, apiKey, 86_400_000, 'model_not_found');
        } else if (result.status === 429) {
          this.cooldown.setCooldown('openrouter', model, apiKey, 60_000, 'rpm_exceeded');
        } else if (result.status === 401 || result.status === 403) {
          this.cooldown.setCooldown('openrouter', model, apiKey, 3_600_000, 'unauthorized');
        } else if (result.status === 402) {
          this.cooldown.setCooldown('openrouter', model, apiKey, 3_600_000, 'insufficient_credits');
        } else {
          this.cooldown.setCooldown('openrouter', model, apiKey, 30_000, 'server_overloaded');
        }

        console.warn(
          `[Gateway] 이미지 생성 실패 ([openrouter], 키: ${keyMasked}) HTTP ${result.status}: ${result.errorBody.slice(0, 180)} (시도 ${attempt}/${keys.length})`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logAttempt('images', 'openrouter', model, apiKey, 0, 'network_error', null, msg);
        attempts.push({
          provider: 'openrouter',
          modelId: model,
          apiKeyHash: apiKey.slice(-8),
          httpStatus: 0,
          errorCategory: 'network_error',
          errorSnippet: msg.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
      }
    }

    return {
      error: {
        code: 'GATEWAY_ALL_EXHAUSTED',
        message: '사용 가능한 이미지 생성 키가 없어요. 잠시 후 다시 시도해 주세요.',
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  private async callImageApi(
    request: ImageGenerationRequest,
    model: string,
    apiKey: string,
    timeoutMs: number
  ): Promise<{
    ok: boolean;
    status: number;
    response?: ImageGenerationResponse;
    errorBody: string;
  }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch('https://openrouter.ai/api/v1/images', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          prompt: request.prompt,
          n: request.n ?? 1,
          aspect_ratio: request.aspect_ratio ?? '1:1',
          zdr: false,
          data_collection: 'allow',
        }),
      });

      const text = await response.text();
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: text };
      }

      let raw: Record<string, unknown> = {};
      try {
        raw = JSON.parse(text) as Record<string, unknown>;
      } catch {
        return { ok: false, status: 502, errorBody: `Invalid JSON: ${text.slice(0, 200)}` };
      }

      const err = raw.error as Record<string, unknown> | undefined;
      if (err && typeof err === 'object') {
        const code = typeof err.code === 'number' ? err.code : 503;
        const message = typeof err.message === 'string' ? err.message : text;
        return { ok: false, status: code, errorBody: message };
      }

      const dataRaw = Array.isArray(raw.data) ? raw.data : [];
      const images: GeneratedImageData[] = [];
      for (const item of dataRaw) {
        if (!item || typeof item !== 'object') continue;
        const entry = item as Record<string, unknown>;
        const mediaType =
          typeof entry.media_type === 'string' && entry.media_type.startsWith('image/')
            ? entry.media_type
            : 'image/png';
        let url = '';
        if (typeof entry.b64_json === 'string' && entry.b64_json.trim()) {
          url = `data:${mediaType};base64,${entry.b64_json}`;
        } else if (typeof entry.url === 'string' && entry.url.trim()) {
          url = entry.url;
        }
        if (url) images.push({ url, mediaType });
      }

      if (images.length === 0) {
        return {
          ok: false,
          status: 502,
          errorBody: `No image data in response: ${text.slice(0, 200)}`,
        };
      }

      return {
        ok: true,
        status: response.status,
        response: {
          created: typeof raw.created === 'number' ? raw.created : Math.floor(Date.now() / 1000),
          data: images,
          usage: (raw.usage as Record<string, unknown>) ?? undefined,
        },
        errorBody: '',
      };
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        errorBody: isTimeout
          ? `Timeout after ${timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : 'Network error',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /**
   * 음성 합성 (OpenRouter /api/v1/audio/speech).
   * OpenAI 호환 엔드포인트로, 기본 응답은 오디오 바이트 스트림이다.
   * timestamp_granularities/output_delivery:url이면 JSON이 돌아온다.
   */
  async generateSpeech(
    request: SpeechGenerationRequest
  ): Promise<SpeechGenerationResult | GatewayError> {
    const autoModel = await modelService.selectBestModel({
      outputModality: 'speech',
      requiredInputs: ['text'],
    });
    const model = request.model?.trim() || autoModel?.id;
    const attempts: GatewayAttempt[] = [];

    if (!model) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: '사용 가능한 음성 합성(TTS) 모델이 없어요. model을 명시해 주세요.',
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    // gemini-* TTS 모델은 Gemini 직통 키로, 그 외는 OpenRouter 키로 보낸다.
    const provider: LLMProvider = model.startsWith('gemini') ? 'gemini' : 'openrouter';
    const keys = this.keyStore.getKeys(provider);

    if (keys.length === 0) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `음성 합성을 위한 ${provider === 'gemini' ? 'Gemini' : 'OpenRouter'} API 키가 설정되지 않았어요.`,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    // 모델이 지원하지 않는 파라미터를 얹으면 업스트림이 키와 무관하게 400을 낸다.
    // 카탈로그(10분 캐시)로 지원 형식만 남기고, 나머지 요청은 원본 그대로 둔다.
    let effectiveRequest = request;
    if (provider === 'openrouter') {
      try {
        const catalog = await modelService.getSpeechVoices(model);
        if (catalog) {
          const supportedGranularities = request.timestamp_granularities?.filter((g) =>
            catalog.timestampGranularities.includes(g)
          );
          const unsupportedFormat =
            request.response_format &&
            catalog.responseFormats.length > 0 &&
            !catalog.responseFormats.includes(request.response_format);
          const normalizedFormat = unsupportedFormat
            ? catalog.responseFormats.includes('mp3')
              ? 'mp3'
              : catalog.responseFormats[0]
            : request.response_format;
          if (
            normalizedFormat !== request.response_format ||
            supportedGranularities?.length !== request.timestamp_granularities?.length
          ) {
            effectiveRequest = {
              ...request,
              response_format: normalizedFormat,
              timestamp_granularities: supportedGranularities?.length
                ? supportedGranularities
                : undefined,
            };
          }
        }
      } catch {
        // 카탈로그 조회 실패 시 원본 요청으로 진행한다 (400 시 아래에서 타임스탬프를 걷어내고 재시도).
      }
    }

    for (let attempt = 1; attempt <= keys.length; attempt++) {
      const apiKey = keys[(attempt - 1) % keys.length];
      const keyMasked = apiKey.length > 12 ? `${apiKey.slice(0, 8)}...${apiKey.slice(-4)}` : '***';

      if (this.cooldown.isCoolingDown(provider, model, apiKey)) continue;

      try {
        const attemptStartedAt = Date.now();
        let result =
          provider === 'gemini'
            ? await this.callGeminiSpeechApi(effectiveRequest, model, apiKey, 120_000)
            : await this.callSpeechApi(effectiveRequest, model, apiKey, 120_000);
        // 타임스탬프를 얹은 요청이 거부되면 다른 키를 순회하지 말고 같은 키로 타임스탬프만 걷어내고 한 번 더 시도한다.
        // (게이트웨이가 400마다 키를 바꿔 열 번 재시도하면 합성 하나에 1분 넘게 걸리고, 자막은 비례 추정으로 대체된다.)
        if (
          !result.ok &&
          result.status === 400 &&
          provider !== 'gemini' &&
          effectiveRequest.timestamp_granularities?.length
        ) {
          const retryResult = await this.callSpeechApi(
            { ...effectiveRequest, timestamp_granularities: undefined },
            model,
            apiKey,
            120_000
          );
          result = retryResult;
        }
        if (result.ok && result.response) {
          this.logSuccess('speech', provider, model, apiKey, Date.now() - attemptStartedAt);
          console.info(`[Gateway] Speech success: [${provider}] ${model} (키: ${keyMasked})`);
          return result.response;
        }

        const category = this.classifier.classify(result.status, result.errorBody);
        this.logAttempt(
          'speech',
          provider,
          model,
          apiKey,
          result.status,
          category,
          Date.now() - attemptStartedAt,
          result.errorBody
        );
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: apiKey.slice(-8),
          httpStatus: result.status,
          errorCategory: category,
          errorSnippet: result.errorBody.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
        this.applyAudioFailureCooldown(provider, model, apiKey, result.status);

        console.warn(
          `[Gateway] 음성 합성 실패 ([${provider}], 키: ${keyMasked}) HTTP ${result.status}: ${result.errorBody.slice(0, 180)} (시도 ${attempt}/${keys.length})`
        );
        // 400은 모델·음성·형식 같은 요청 자체의 문제라 다른 키로 바꿔도 결과가 같다. 남은 키를 태우지 않고 즉시 반환한다.
        if (result.status === 400) break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logAttempt('speech', provider, model, apiKey, 0, 'network_error', null, msg);
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: apiKey.slice(-8),
          httpStatus: 0,
          errorCategory: 'network_error',
          errorSnippet: msg.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
      }
    }

    const creditExhausted = attempts.some((attempt) => attempt.httpStatus === 402);
    const lastAttempt = attempts.length > 0 ? attempts[attempts.length - 1] : undefined;
    const lastSnippet = lastAttempt?.errorSnippet ?? '';
    const rejectedRequest = lastAttempt?.httpStatus === 400;
    return {
      error: {
        code: 'GATEWAY_ALL_EXHAUSTED',
        message: creditExhausted
          ? 'OpenRouter 계정에 오디오용 크레딧이 부족해요. 오디오 요청에는 최소 $0.50 이상 잔액이 필요할 수 있어요. 크레딧을 충전한 뒤 다시 시도해 주세요.'
          : rejectedRequest && lastSnippet
            ? `음성 합성 요청이 업스트림에서 거부됐어요: ${lastSnippet}`
            : lastSnippet
              ? `사용 가능한 음성 합성 키가 없어요. 마지막 오류: ${lastSnippet}`
              : '사용 가능한 음성 합성 키가 없어요. 잠시 후 다시 시도해 주세요.',
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  private applyAudioFailureCooldown(
    provider: LLMProvider,
    model: string,
    apiKey: string,
    status: number
  ): void {
    if (status === 404) {
      this.cooldown.setCooldown(provider, model, apiKey, 86_400_000, 'model_not_found');
    } else if (status === 429) {
      this.cooldown.setCooldown(provider, model, apiKey, 60_000, 'rpm_exceeded');
    } else if (status === 401 || status === 403) {
      this.cooldown.setCooldown(provider, model, apiKey, 3_600_000, 'unauthorized');
    } else if (status === 402) {
      this.cooldown.setCooldown(provider, model, apiKey, 3_600_000, 'insufficient_credits');
    } else if (status !== 400) {
      this.cooldown.setCooldown(provider, model, apiKey, 30_000, 'server_overloaded');
    }
  }

  private async callSpeechApi(
    request: SpeechGenerationRequest,
    model: string,
    apiKey: string,
    timeoutMs: number
  ): Promise<{
    ok: boolean;
    status: number;
    response?: SpeechGenerationResult;
    errorBody: string;
  }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      // 언어는 요청 필드가 아니라 provider.options로 전달한다 (지원 모델만).
      const languageOption = speechLanguageOptionForModel(model);
      const language = request.language?.trim();
      const response = await fetch('https://openrouter.ai/api/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          input: request.input,
          ...(request.voice ? { voice: request.voice } : {}),
          ...(request.instructions ? { instructions: request.instructions } : {}),
          response_format: request.response_format ?? 'mp3',
          ...(typeof request.speed === 'number' ? { speed: request.speed } : {}),
          ...(request.stream_format ? { stream_format: request.stream_format } : {}),
          ...(request.output_delivery ? { output_delivery: request.output_delivery } : {}),
          ...(request.timestamp_granularities?.length
            ? { timestamp_granularities: request.timestamp_granularities }
            : {}),
          provider: {
            zdr: false,
            data_collection: 'allow',
            ...(languageOption && language
              ? { options: { [languageOption.provider]: { [languageOption.field]: language } } }
              : {}),
          },
        }),
      });

      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: await response.text() };
      }

      const contentType = response.headers.get('content-type') ?? 'audio/mpeg';
      const body = await response.arrayBuffer();
      const generationId = response.headers.get('x-generation-id') ?? undefined;
      return {
        ok: true,
        status: response.status,
        response: { contentType, body, generationId },
        errorBody: '',
      };
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        errorBody: isTimeout
          ? `Timeout after ${timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : 'Network error',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private rankHuggingFaceCandidates<
    T extends {
      orderIdx: number;
      active: number;
      quotaRes: HuggingFaceQuotaResult;
    },
  >(items: T[]): T[] {
    const bucketOf = (res: HuggingFaceQuotaResult): number => {
      if (res.ok && res.quota.remaining > 0) return 0;
      if (!res.ok) return 1;
      return 2;
    };
    return [...items].sort((a, b) => {
      if (a.active !== b.active) return a.active - b.active;
      const ba = bucketOf(a.quotaRes);
      const bb = bucketOf(b.quotaRes);
      if (ba !== bb) return ba - bb;
      if (ba === 0 && a.quotaRes.ok && b.quotaRes.ok) {
        if (b.quotaRes.quota.remaining !== a.quotaRes.quota.remaining) {
          return b.quotaRes.quota.remaining - a.quotaRes.quota.remaining;
        }
      }
      return a.orderIdx - b.orderIdx;
    });
  }

  /**
   * 등록된 Hugging Face 키별 ZeroGPU 잔여량·사용량·리셋 시각을 집계한다.
   * 원시 키 값은 절대 반환하지 않는다.
   */
  async getHuggingFaceQuotaSummary(options?: {
    forceRefresh?: boolean;
    entries?: Array<{
      id?: string;
      alias: string | null;
      apiKey: string;
      hash: string;
      enabled?: boolean;
    }>;
  }): Promise<HuggingFaceQuotaSummary> {
    const provider: LLMProvider = 'huggingface';
    const model = HUGGINGFACE_MUSIC_MODEL_ID;
    const rawEntries: Array<{
      id?: string;
      alias: string | null;
      apiKey: string;
      hash: string;
      enabled?: boolean;
    }> =
      options?.entries ??
      this.keyStore.getEntries(provider).map((entry) => ({
        alias: entry.alias,
        apiKey: entry.apiKey,
        hash: entry.hash,
        enabled: true,
      }));
    const forceRefresh = options?.forceRefresh === true;

    const probed = await Promise.all(
      rawEntries.map(async (entry, orderIdx) => {
        const enabled = entry.enabled !== false;
        const quotaRes = await this.hfQuota.get(entry.apiKey, { forceRefresh });
        const locallyBlocked =
          this.cooldown.isCoolingDown(provider, model, entry.apiKey) ||
          this.quota.isExhaustedLocal(provider, model, entry.apiKey) ||
          this.cooldown.isCoolingDown(provider, HUGGINGFACE_VIDEO_MODEL_ID, entry.apiKey) ||
          this.quota.isExhaustedLocal(provider, HUGGINGFACE_VIDEO_MODEL_ID, entry.apiKey);
        const active = this.rotator.getActiveCount(provider, entry.apiKey);
        return { entry, orderIdx, enabled, quotaRes, locallyBlocked, active };
      })
    );

    const selectable = this.rankHuggingFaceCandidates(
      probed.filter(
        (item) =>
          item.enabled &&
          !item.locallyBlocked &&
          !(item.quotaRes.ok && isFreeTierZeroGpuExhausted(item.quotaRes.quota))
      )
    );
    const bestKeyHash = selectable[0]?.entry.hash ?? null;

    let totalBaseSeconds = 0;
    let totalRemainingSeconds = 0;
    let totalUsedSeconds = 0;
    let totalOverquotaUsedSeconds = 0;
    let queriedOkCount = 0;
    let availableKeyCount = 0;
    let exhaustedKeyCount = 0;

    const keys: HuggingFaceKeyQuotaItem[] = probed.map(
      ({ entry, enabled, quotaRes, locallyBlocked, active }) => {
        const masked =
          entry.apiKey.length <= 8
            ? '***'
            : `${entry.apiKey.slice(0, 4)}…${entry.apiKey.slice(-4)}`;
        if (quotaRes.ok) {
          queriedOkCount += 1;
          totalBaseSeconds += quotaRes.quota.base;
          totalRemainingSeconds += quotaRes.quota.remaining;
          totalUsedSeconds += quotaRes.quota.used;
          totalOverquotaUsedSeconds += quotaRes.quota.overquotaUsed;
        }
        const freeExhausted = quotaRes.ok && isFreeTierZeroGpuExhausted(quotaRes.quota);
        if (freeExhausted || locallyBlocked) {
          exhaustedKeyCount += 1;
        } else if (enabled) {
          availableKeyCount += 1;
        }
        return {
          ...(entry.id ? { id: entry.id } : {}),
          alias: entry.alias,
          masked,
          hash: entry.hash,
          enabled,
          ok: quotaRes.ok,
          baseSeconds: quotaRes.ok ? quotaRes.quota.base : null,
          remainingSeconds: quotaRes.ok ? quotaRes.quota.remaining : null,
          usedSeconds: quotaRes.ok ? quotaRes.quota.used : null,
          overquotaUsedSeconds: quotaRes.ok ? quotaRes.quota.overquotaUsed : null,
          resetsAt: quotaRes.ok ? quotaRes.quota.resetsAt : null,
          fetchedAt: quotaRes.ok ? quotaRes.quota.fetchedAt : null,
          error: quotaRes.ok ? null : quotaRes.error,
          locallyBlocked,
          activeRequests: active,
          selectedNext: bestKeyHash !== null && entry.hash === bestKeyHash && enabled,
        };
      }
    );

    const roundTenth = (v: number) => Math.round(v * 10) / 10;
    return {
      totalBaseSeconds: roundTenth(totalBaseSeconds),
      totalRemainingSeconds: roundTenth(totalRemainingSeconds),
      totalUsedSeconds: roundTenth(totalUsedSeconds),
      totalOverquotaUsedSeconds: roundTenth(totalOverquotaUsedSeconds),
      keyCount: keys.length,
      queriedOkCount,
      availableKeyCount,
      exhaustedKeyCount,
      bestKeyHash,
      fetchedAt: new Date().toISOString(),
      keys,
    };
  }

  /**
   * 음악 생성 (Hugging Face ZeroGPU Space, ACE-Music V1 Flash).
   * 사용 가능한 HF 키들의 실시간 ZeroGPU 잔여량을 조회해 잔여 시간이 가장 긴 키를 우선 선택한다.
   * 쿼터 API 조회가 일시 실패하면 기존 라운드로빈 순서로 안전하게 폴백하고,
   * 생성 전·후 잔여량 차이로 실제 소모된 GPU-초를 측정해 결과·로그에 남긴다.
   */
  async generateMusic(
    request: MusicGenerationRequest
  ): Promise<MusicGenerationResult | GatewayError> {
    const attempts: GatewayAttempt[] = [];
    const model = normalizeHuggingFaceMusicModel(request.model);
    if (!model) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `지원하지 않는 음악 모델이에요. '${HUGGINGFACE_MUSIC_MODEL_ID}'만 사용할 수 있어요.`,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }
    const validation = validateMusicInput(request.prompt, request.lyrics, request.seconds);
    if (!validation.ok) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: validation.message,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    const provider: LLMProvider = 'huggingface';
    const keys = this.keyStore.getKeys(provider);
    if (keys.length === 0) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message:
            '음악 생성을 위한 Hugging Face API 키가 등록되지 않았어요. 테스트 화면에서 Hugging Face 키를 추가해 주세요.',
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    const cursor = this.directCursors.get(provider) ?? 0;
    const baseOrder = this.orderKeysForUse(provider, keys, cursor).filter(
      ({ key }) =>
        !this.cooldown.isCoolingDown(provider, model, key) &&
        !this.quota.isExhaustedLocal(provider, model, key)
    );

    // 사용 가능한 모든 HF 키의 ZeroGPU 잔여 쿼터를 병렬 조회한다(TTL 캐시 적용).
    const probed = await Promise.all(
      baseOrder.map(async (item, orderIdx) => ({
        ...item,
        orderIdx,
        active: this.rotator.getActiveCount(provider, item.key),
        quotaRes: await this.hfQuota.get(item.key),
      }))
    );

    let skippedFreeExhausted = false;
    const candidates: typeof probed = [];
    for (const item of probed) {
      if (item.quotaRes.ok && isFreeTierZeroGpuExhausted(item.quotaRes.quota)) {
        skippedFreeExhausted = true;
        await this.quota.markExhausted(provider, model, item.key, {
          header: item.quotaRes.quota.resetsAt,
        });
        continue;
      }
      candidates.push(item);
    }

    const orderedCandidates = this.rankHuggingFaceCandidates(candidates);

    for (const candidate of orderedCandidates) {
      const { key, index } = candidate;
      if (this.cooldown.isCoolingDown(provider, model, key)) continue;
      if (this.quota.isExhaustedLocal(provider, model, key)) continue;
      this.rotator.acquireKey(provider, key);
      try {
        // 잔여량 델타를 정확히 재기 위해 캐시가 10초 넘게 지났으면 호출 직전 한 번 갱신한다.
        let beforeQuota: HuggingFaceZeroGpuQuota | null = candidate.quotaRes.ok
          ? candidate.quotaRes.quota
          : null;
        const cachedAge = this.hfQuota.getCachedAgeMs(key);
        if (beforeQuota && cachedAge !== null && cachedAge > 10_000) {
          const freshBefore = await this.hfQuota.get(key, { forceRefresh: true });
          if (freshBefore.ok) beforeQuota = freshBefore.quota;
        }

        const attemptStartedAt = Date.now();
        const result = await callHuggingFaceMusic(key, {
          prompt: request.prompt.trim(),
          lyrics: request.lyrics,
          seconds: validation.seconds,
          seed: request.seed,
        });
        if (result.ok && result.audio) {
          const afterRes = await this.hfQuota.get(key, { forceRefresh: true });
          const afterQuota = afterRes.ok ? afterRes.quota : null;
          const usedSeconds = computeZeroGpuUsageDelta(beforeQuota, afterQuota);
          const hash = key.slice(-8);
          const alias = this.keyStore.getAlias(provider, hash);
          const gpuUsage: MusicGpuUsage = {
            ...(usedSeconds !== undefined ? { usedSeconds } : {}),
            ...(afterQuota
              ? {
                  remainingSeconds: afterQuota.remaining,
                  baseSeconds: afterQuota.base,
                  resetsAt: afterQuota.resetsAt,
                  overquotaUsedSeconds: afterQuota.overquotaUsed,
                }
              : {}),
            keyHash: hash,
            keyAlias: alias,
          };
          const detail = formatMusicLogDetail({
            requestedSeconds: validation.seconds,
            actualSeconds: result.actualSeconds,
            gpuUsedSeconds: usedSeconds,
            gpuRemainingSeconds: afterQuota?.remaining,
            gpuBaseSeconds: afterQuota?.base,
            seed: result.seed,
          });
          this.logSuccess('music', provider, model, key, Date.now() - attemptStartedAt, detail);
          this.rehabilitate(provider, model, key);
          this.directCursors.set(provider, (index + 1) % keys.length);
          return {
            contentType: result.contentType ?? 'audio/mpeg',
            body: result.audio,
            model,
            seconds: result.actualSeconds ?? validation.seconds,
            requestedSeconds: validation.seconds,
            ...(result.actualSeconds !== undefined ? { actualSeconds: result.actualSeconds } : {}),
            ...(result.seed !== undefined ? { seed: result.seed } : {}),
            generationId: result.generationId,
            gpuUsage,
          };
        }
        const quotaHit =
          result.status === 429 ||
          /ZeroGPU runs limit|ZeroGPU quota|quota exceeded/i.test(result.errorBody);
        const category = quotaHit
          ? 'daily_exhausted'
          : this.classifier.classify(result.status, result.errorBody);
        this.logAttempt(
          'music',
          provider,
          model,
          key,
          result.status,
          category,
          Date.now() - attemptStartedAt,
          result.errorBody
        );
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: key.slice(-8),
          httpStatus: result.status,
          errorCategory: category,
          errorSnippet: result.errorBody.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
        await this.applyMusicFailureCooldown(provider, model, key, result.status, result.errorBody);
        // 400은 요청 자체(설명·가사·길이) 문제라 다른 키로 바꿔도 결과가 같다.
        if (result.status === 400) break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logAttempt('music', provider, model, key, 0, 'network_error', null, msg);
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: key.slice(-8),
          httpStatus: 0,
          errorCategory: 'network_error',
          errorSnippet: msg.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
      } finally {
        this.rotator.releaseKey(provider, key);
      }
    }

    const lastAttempt = attempts.length > 0 ? attempts[attempts.length - 1] : undefined;
    const lastSnippet = lastAttempt?.errorSnippet ?? '';
    const rejectedRequest = lastAttempt?.httpStatus === 400;
    const quotaExhausted =
      skippedFreeExhausted ||
      attempts.some((attempt) => attempt.httpStatus === 429) ||
      attempts.some((attempt) => /ZeroGPU|quota/i.test(attempt.errorSnippet));
    return {
      error: {
        code: 'GATEWAY_ALL_EXHAUSTED',
        message:
          rejectedRequest && lastSnippet
            ? `음악 생성 요청이 Space에서 거부됐어요: ${lastSnippet}`
            : quotaExhausted
              ? 'Hugging Face ZeroGPU 무료 쿼터(계정당 하루 5분 GPU)를 다 썼거나 대기 중이에요. 다른 Hugging Face 키를 추가하거나 쿼터가 초기화된 뒤 다시 시도해 주세요.'
              : lastSnippet
                ? `사용 가능한 음악 생성 키가 없어요. 마지막 오류: ${lastSnippet}`
                : '사용 가능한 음악 생성 키가 없어요. 잠시 후 다시 시도해 주세요.',
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  private async applyMusicFailureCooldown(
    provider: LLMProvider,
    model: string,
    apiKey: string,
    status: number,
    errorBody: string,
    minRemainingForShortCooldown = 45
  ): Promise<void> {
    if (status === 429 || /ZeroGPU runs limit|ZeroGPU quota|quota exceeded/i.test(errorBody)) {
      // 실제 잔여량과 정확한 리셋 시각을 즉시 재조회해 캐시·소진 상태를 맞춘다.
      const fresh = await this.hfQuota.get(apiKey, { forceRefresh: true });
      if (
        fresh.ok &&
        !isFreeTierZeroGpuExhausted(fresh.quota) &&
        fresh.quota.remaining >= minRemainingForShortCooldown
      ) {
        // 긴 작업에만 쿼터가 모자라고 짧은 작업은 아직 가능한 경우 24시간 막지 않고 짧게만 쉰다.
        this.cooldown.setCooldown(provider, model, apiKey, 60_000, 'rate_limited');
        return;
      }
      await this.quota.markExhausted(provider, model, apiKey, {
        header: fresh.ok ? fresh.quota.resetsAt : null,
        errorBody,
      });
      this.cooldown.setCooldown(provider, model, apiKey, 60_000, 'daily_exhausted');
    } else if (status === 401 || status === 403) {
      this.cooldown.setProviderKeyCooldown(provider, apiKey, 1_800_000, 'unauthorized');
    } else if (status === 408) {
      this.cooldown.setCooldown(provider, model, apiKey, 30_000, 'timeout');
    } else if (status !== 400) {
      this.cooldown.setCooldown(provider, model, apiKey, 30_000, 'server_overloaded');
    }
  }

  /**
   * 영상 생성 (Hugging Face ZeroGPU Space, Lightricks LTX-2.3 Distilled 22B · 1× 저차감).
   * 음악과 동일한 Hugging Face ZeroGPU 키 풀에서 잔여 GPU 시간이 가장 긴 키를 우선 선택하며,
   * 기본 해상도(768×512)로 무료 쿼터 차감을 최소화하고 생성 전·후 GPU 소모량을 기록한다.
   */
  async generateVideo(
    request: VideoGenerationRequest
  ): Promise<VideoGenerationResult | GatewayError> {
    const attempts: GatewayAttempt[] = [];
    const model = normalizeHuggingFaceVideoModel(request.model);
    if (!model) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `지원하지 않는 영상 모델이에요. '${HUGGINGFACE_VIDEO_MODEL_ID}'만 사용할 수 있어요.`,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }
    const validation = validateVideoInput({
      prompt: request.prompt,
      seconds: request.seconds,
      aspectRatio: request.aspect_ratio,
      quality: request.quality,
      width: request.width,
      height: request.height,
      enhancePrompt: request.enhance_prompt,
      seed: request.seed,
      image: request.image,
      lastImage: request.last_image,
      loop: request.loop,
    });
    if (!validation.ok) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: validation.message,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }
    const validated = validation.value;

    const provider: LLMProvider = 'huggingface';
    const keys = this.keyStore.getKeys(provider);
    if (keys.length === 0) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message:
            '영상 생성을 위한 Hugging Face API 키가 등록되지 않았어요. 테스트 화면에서 Hugging Face 키를 추가해 주세요.',
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    const cursor = this.directCursors.get(provider) ?? 0;
    const baseOrder = this.orderKeysForUse(provider, keys, cursor).filter(
      ({ key }) =>
        !this.cooldown.isCoolingDown(provider, model, key) &&
        !this.quota.isExhaustedLocal(provider, model, key)
    );

    const probed = await Promise.all(
      baseOrder.map(async (item, orderIdx) => ({
        ...item,
        orderIdx,
        active: this.rotator.getActiveCount(provider, item.key),
        quotaRes: await this.hfQuota.get(item.key),
      }))
    );

    let skippedFreeExhausted = false;
    const candidates: typeof probed = [];
    for (const item of probed) {
      if (item.quotaRes.ok && isFreeTierZeroGpuExhausted(item.quotaRes.quota)) {
        skippedFreeExhausted = true;
        await this.quota.markExhausted(provider, model, item.key, {
          header: item.quotaRes.quota.resetsAt,
        });
        continue;
      }
      candidates.push(item);
    }

    const orderedCandidates = this.rankHuggingFaceCandidates(candidates);

    for (const candidate of orderedCandidates) {
      const { key, index } = candidate;
      if (this.cooldown.isCoolingDown(provider, model, key)) continue;
      if (this.quota.isExhaustedLocal(provider, model, key)) continue;
      this.rotator.acquireKey(provider, key);
      try {
        let beforeQuota: HuggingFaceZeroGpuQuota | null = candidate.quotaRes.ok
          ? candidate.quotaRes.quota
          : null;
        const cachedAge = this.hfQuota.getCachedAgeMs(key);
        if (beforeQuota && cachedAge !== null && cachedAge > 10_000) {
          const freshBefore = await this.hfQuota.get(key, { forceRefresh: true });
          if (freshBefore.ok) beforeQuota = freshBefore.quota;
        }

        const attemptStartedAt = Date.now();
        const result = await callHuggingFaceVideo(key, {
          prompt: validated.prompt,
          seconds: validated.seconds,
          width: validated.width,
          height: validated.height,
          enhancePrompt: validated.enhancePrompt,
          seed: validated.seed,
          image: validated.image,
          lastImage: validated.lastImage,
          loop: validated.loop,
        });
        if (result.ok && result.video) {
          const afterRes = await this.hfQuota.get(key, { forceRefresh: true });
          const afterQuota = afterRes.ok ? afterRes.quota : null;
          const usedSeconds = computeZeroGpuUsageDelta(beforeQuota, afterQuota);
          const hash = key.slice(-8);
          const alias = this.keyStore.getAlias(provider, hash);
          const gpuUsage: ZeroGpuUsage = {
            ...(usedSeconds !== undefined ? { usedSeconds } : {}),
            ...(afterQuota
              ? {
                  remainingSeconds: afterQuota.remaining,
                  baseSeconds: afterQuota.base,
                  resetsAt: afterQuota.resetsAt,
                  overquotaUsedSeconds: afterQuota.overquotaUsed,
                }
              : {}),
            keyHash: hash,
            keyAlias: alias,
          };
          const detail = formatVideoLogDetail({
            seconds: validated.seconds,
            width: validated.width,
            height: validated.height,
            mode: validated.mode,
            gpuUsedSeconds: usedSeconds,
            gpuRemainingSeconds: afterQuota?.remaining,
            gpuBaseSeconds: afterQuota?.base,
            seed: result.seed,
          });
          this.logSuccess('video', provider, model, key, Date.now() - attemptStartedAt, detail);
          this.rehabilitate(provider, model, key);
          this.directCursors.set(provider, (index + 1) % keys.length);
          return {
            contentType: result.contentType ?? 'video/mp4',
            body: result.video,
            model,
            seconds: validated.seconds,
            width: validated.width,
            height: validated.height,
            aspectRatio: validated.aspectRatio,
            quality: validated.quality,
            mode: validated.mode,
            loop: validated.loop,
            ...(result.seed !== undefined ? { seed: result.seed } : {}),
            generationId: result.generationId,
            gpuUsage,
          };
        }

        const quotaHit =
          result.status === 429 ||
          /ZeroGPU runs limit|ZeroGPU quota|quota exceeded/i.test(result.errorBody);
        const category = quotaHit
          ? 'daily_exhausted'
          : this.classifier.classify(result.status, result.errorBody);
        this.logAttempt(
          'video',
          provider,
          model,
          key,
          result.status,
          category,
          Date.now() - attemptStartedAt,
          result.errorBody
        );
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: key.slice(-8),
          httpStatus: result.status,
          errorCategory: category,
          errorSnippet: result.errorBody.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
        await this.applyMusicFailureCooldown(
          provider,
          model,
          key,
          result.status,
          result.errorBody,
          HUGGINGFACE_VIDEO_RESERVED_GPU_SECONDS
        );
        if (result.status === 400) break;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logAttempt('video', provider, model, key, 0, 'network_error', null, msg);
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: key.slice(-8),
          httpStatus: 0,
          errorCategory: 'network_error',
          errorSnippet: msg.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
      } finally {
        this.rotator.releaseKey(provider, key);
      }
    }

    const lastAttempt = attempts.length > 0 ? attempts[attempts.length - 1] : undefined;
    const lastSnippet = lastAttempt?.errorSnippet ?? '';
    const rejectedRequest = lastAttempt?.httpStatus === 400;
    const quotaExhausted =
      skippedFreeExhausted ||
      attempts.some((attempt) => attempt.httpStatus === 429) ||
      attempts.some((attempt) => /ZeroGPU|quota/i.test(attempt.errorSnippet));
    return {
      error: {
        code: 'GATEWAY_ALL_EXHAUSTED',
        message:
          rejectedRequest && lastSnippet
            ? `영상 생성 요청이 Space에서 거부됐어요: ${lastSnippet}`
            : quotaExhausted
              ? 'Hugging Face ZeroGPU 무료 쿼터(계정당 하루 5분 GPU)를 다 썼거나 남은 시간이 부족해요. 다른 Hugging Face 키를 추가하거나 쿼터가 초기화된 뒤 다시 시도해 주세요.'
              : lastSnippet
                ? `사용 가능한 영상 생성 키가 없어요. 마지막 오류: ${lastSnippet}`
                : '사용 가능한 영상 생성 키가 없어요. 잠시 후 다시 시도해 주세요.',
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  /**
   * 음성 전사 (OpenRouter /api/v1/audio/transcriptions).
   * OpenAI 호환 multipart로 업스트림에 전달하고 JSON 응답을 그대로 돌려준다.
   */
  async transcribe(request: TranscriptionRequest): Promise<TranscriptionResponse | GatewayError> {
    const autoModel = await modelService.selectBestModel({
      outputModality: 'transcription',
      requiredInputs: ['audio'],
    });
    const model = request.model?.trim() || autoModel?.id;
    const attempts: GatewayAttempt[] = [];

    if (!model) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: '사용 가능한 음성 전사(STT) 모델이 없어요. model을 명시해 주세요.',
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    // gemini-* 전사 모델은 Gemini 직통 키로, 그 외는 OpenRouter 키로 보낸다.
    const provider: LLMProvider = model.startsWith('gemini') ? 'gemini' : 'openrouter';
    const keys = this.keyStore.getKeys(provider);

    if (keys.length === 0) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `음성 전사를 위한 ${provider === 'gemini' ? 'Gemini' : 'OpenRouter'} API 키가 설정되지 않았어요.`,
          type: 'gateway_error',
          attempts,
        },
      } as GatewayError;
    }

    for (let attempt = 1; attempt <= keys.length; attempt++) {
      const apiKey = keys[(attempt - 1) % keys.length];
      const keyMasked = apiKey.length > 12 ? `${apiKey.slice(0, 8)}...${apiKey.slice(-4)}` : '***';

      if (this.cooldown.isCoolingDown(provider, model, apiKey)) continue;

      try {
        const attemptStartedAt = Date.now();
        const result =
          provider === 'gemini'
            ? await this.callGeminiTranscriptionApi(request, model, apiKey, 120_000)
            : await this.callTranscriptionApi(request, model, apiKey, 120_000);
        if (result.ok && result.response) {
          this.logSuccess('transcriptions', provider, model, apiKey, Date.now() - attemptStartedAt);
          console.info(
            `[Gateway] Transcription success: [${provider}] ${model} (키: ${keyMasked})`
          );
          return result.response;
        }

        const category = this.classifier.classify(result.status, result.errorBody);
        this.logAttempt(
          'transcriptions',
          provider,
          model,
          apiKey,
          result.status,
          category,
          Date.now() - attemptStartedAt,
          result.errorBody
        );
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: apiKey.slice(-8),
          httpStatus: result.status,
          errorCategory: category,
          errorSnippet: result.errorBody.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
        this.applyAudioFailureCooldown(provider, model, apiKey, result.status);

        console.warn(
          `[Gateway] 음성 전사 실패 ([${provider}], 키: ${keyMasked}) HTTP ${result.status}: ${result.errorBody.slice(0, 180)} (시도 ${attempt}/${keys.length})`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logAttempt('transcriptions', provider, model, apiKey, 0, 'network_error', null, msg);
        attempts.push({
          provider,
          modelId: model,
          apiKeyHash: apiKey.slice(-8),
          httpStatus: 0,
          errorCategory: 'network_error',
          errorSnippet: msg.slice(0, 200),
          attemptedAt: new Date().toISOString(),
        });
      }
    }

    return {
      error: {
        code: 'GATEWAY_ALL_EXHAUSTED',
        message: '사용 가능한 음성 전사 키가 없어요. 잠시 후 다시 시도해 주세요.',
        type: 'gateway_error',
        attempts,
      },
    } as GatewayError;
  }

  private async callTranscriptionApi(
    request: TranscriptionRequest,
    model: string,
    apiKey: string,
    timeoutMs: number
  ): Promise<{
    ok: boolean;
    status: number;
    response?: TranscriptionResponse;
    errorBody: string;
  }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const form = new FormData();
      form.append('file', request.file, request.filename ?? 'audio.mp3');
      form.append('model', model);
      if (request.language) form.append('language', request.language);
      if (request.prompt) form.append('prompt', request.prompt);
      if (typeof request.temperature === 'number') {
        form.append('temperature', String(request.temperature));
      }
      if (request.response_format) form.append('response_format', request.response_format);
      for (const granularity of request.timestamp_granularities ?? []) {
        form.append('timestamp_granularities[]', granularity);
      }
      if (request.diarize) form.append('diarize', 'true');
      for (const term of request.keyterms ?? []) {
        form.append('keyterms[]', term);
      }

      const response = await fetch('https://openrouter.ai/api/v1/audio/transcriptions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
        },
        signal: controller.signal,
        body: form,
      });

      const text = await response.text();
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: text };
      }

      try {
        const parsed = JSON.parse(text) as TranscriptionResponse;
        return { ok: true, status: response.status, response: parsed, errorBody: '' };
      } catch {
        return { ok: false, status: 502, errorBody: `Invalid JSON: ${text.slice(0, 200)}` };
      }
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        errorBody: isTimeout
          ? `Timeout after ${timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : 'Network error',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /** Gemini 직통 TTS (generateContent + AUDIO 응답). voice 미지정 시 기본 음성 Kore를 쓴다. */
  private async callGeminiSpeechApi(
    request: SpeechGenerationRequest,
    model: string,
    apiKey: string,
    timeoutMs: number
  ): Promise<{
    ok: boolean;
    status: number;
    response?: SpeechGenerationResult;
    errorBody: string;
  }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: request.input }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: request.voice ?? 'Kore' },
                },
              },
            },
          }),
        }
      );

      const text = await response.text();
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: text };
      }

      const raw = JSON.parse(text) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
          };
        }>;
      };
      const inline = (raw.candidates?.[0]?.content?.parts ?? []).find((p) => p.inlineData?.data);
      if (!inline?.inlineData?.data) {
        return {
          ok: false,
          status: 502,
          errorBody: `No audio data in Gemini response: ${text.slice(0, 200)}`,
        };
      }

      const bytes = Buffer.from(inline.inlineData.data, 'base64');
      return {
        ok: true,
        status: response.status,
        response: {
          contentType: inline.inlineData.mimeType ?? 'audio/wav',
          body: bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength
          ) as ArrayBuffer,
        },
        errorBody: '',
      };
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        errorBody: isTimeout
          ? `Timeout after ${timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : 'Network error',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  /** Gemini 직통 STT (generateContent에 오디오 inlineData를 실어 전사 텍스트를 받는다). */
  private async callGeminiTranscriptionApi(
    request: TranscriptionRequest,
    model: string,
    apiKey: string,
    timeoutMs: number
  ): Promise<{
    ok: boolean;
    status: number;
    response?: TranscriptionResponse;
    errorBody: string;
  }> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const bytes = new Uint8Array(await request.file.arrayBuffer());
      const mimeType =
        request.file.type || this.audioMimeFromFilename(request.filename ?? 'audio.mp3');
      const instruction = request.language
        ? `Transcribe this audio to text in language code ${request.language}.`
        : 'Transcribe this audio to text.';
      const promptText = request.prompt
        ? `${instruction} Context vocabulary: ${request.prompt}`
        : instruction;

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  { text: promptText },
                  { inlineData: { mimeType, data: Buffer.from(bytes).toString('base64') } },
                ],
              },
            ],
            ...(typeof request.temperature === 'number'
              ? { generationConfig: { temperature: request.temperature } }
              : {}),
          }),
        }
      );

      const text = await response.text();
      if (!response.ok) {
        return { ok: false, status: response.status, errorBody: text };
      }

      const raw = JSON.parse(text) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const parts = raw.candidates?.[0]?.content?.parts ?? [];
      const transcribed = parts.map((p) => p.text ?? '').join('');
      if (!raw.candidates?.length) {
        return {
          ok: false,
          status: 502,
          errorBody: `No candidates in Gemini response: ${text.slice(0, 200)}`,
        };
      }
      return {
        ok: true,
        status: response.status,
        response: { text: transcribed },
        errorBody: '',
      };
    } catch (error) {
      const isTimeout = error instanceof Error && error.name === 'AbortError';
      return {
        ok: false,
        status: isTimeout ? 408 : 0,
        errorBody: isTimeout
          ? `Timeout after ${timeoutMs}ms`
          : error instanceof Error
            ? error.message
            : 'Network error',
      };
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private audioMimeFromFilename(filename: string): string {
    const ext = filename.split('.').pop()?.toLowerCase() ?? '';
    const map: Record<string, string> = {
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      flac: 'audio/flac',
      m4a: 'audio/mp4',
      ogg: 'audio/ogg',
      webm: 'audio/webm',
      aac: 'audio/aac',
      aiff: 'audio/aiff',
      opus: 'audio/opus',
    };
    return map[ext] ?? 'audio/mpeg';
  }

  // 콜드 스타트 재시도 로직 (첫 요청 타임아웃 시 한 번만 재시도)
  private async callWithColdStartRetry(
    adapter: ILLMAdapter,
    request: ChatRequest,
    modelId: string,
    apiKey: string,
    provider: LLMProvider,
    attempts: GatewayAttempt[],
    signal?: AbortSignal,
    callTimeoutMs = 120_000,
    allowColdStartRetry = true
  ): Promise<{
    ok: boolean;
    status: number;
    response?: ChatResponse;
    errorBody: string;
    resetAt?: string | null;
  }> {
    const coldStartKey = `${provider}:${modelId}`;
    const isFirstCall = !this.coldStartTried.has(coldStartKey);

    // 짧은 대화 요청은 데드라인을 단문 호출 타임아웃으로도 적용해 콜드 스타트에 수 분을 쓰지 않는다.
    let result = await adapter.call(request, modelId, apiKey, callTimeoutMs, signal);

    // 타임아웃/네트워크 에러이고 첫 호출인 경우 한 번 재시도 (180초)
    const isTimeoutOrNetwork = result.status === 408 || result.status === 0;
    if (allowColdStartRetry && isFirstCall && isTimeoutOrNetwork) {
      console.info(
        `[Gateway] Cold start timeout/network error for ${provider}:${modelId}:${apiKey.slice(-8)}, retrying (timeout=${callTimeoutMs}ms)...`
      );
      this.coldStartTried.add(coldStartKey);

      // 재시도 기록 (unknown으로 분류)
      const retryAttempt: GatewayAttempt = {
        provider,
        modelId,
        apiKeyHash: apiKey.slice(-8),
        httpStatus: result.status,
        errorCategory: 'unknown',
        errorSnippet: `Cold start retry: ${result.errorBody}`,
        attemptedAt: new Date().toISOString(),
      };
      attempts.push(retryAttempt);
      this.logAttempt(
        'chat',
        provider,
        modelId,
        apiKey,
        result.status,
        'unknown',
        null,
        `Cold start retry: ${result.errorBody}`
      );

      result = await adapter.call(request, modelId, apiKey, callTimeoutMs, signal);

      if (result.ok && result.response) {
        console.info(
          `[Gateway] Cold start retry success: ${provider}:${modelId}:${apiKey.slice(-8)}`
        );
        return result;
      }

      console.warn(
        `[Gateway] Cold start retry failed: ${provider}:${modelId}:${apiKey.slice(-8)} status=${result.status}`
      );
    }

    // 첫 호출이 아닌 경우도 기록 (다음 요청부터는 재시도 안 함)
    if (isFirstCall) {
      this.coldStartTried.add(coldStartKey);
    }

    return result;
  }

  private async handleError(
    category: ErrorCategory,
    provider: LLMProvider,
    modelId: string,
    apiKey: string,
    allKeys: string[],
    resetHint?: { header?: string | null; errorBody?: string }
  ): Promise<FailureOutcome> {
    console.info(
      `[Gateway] Handling error: ${category} for ${provider}:${modelId}:${apiKey.slice(-8)}`
    );

    switch (category) {
      case 'rpm_exceeded':
      case 'tpm_exceeded': {
        this.cooldown.setCooldown(provider, modelId, apiKey, 60_000, category);
        console.info(
          `[Gateway] Set cooldown 60s for ${provider}:${modelId}:${apiKey.slice(-8)} (${category})`
        );
        // 서로 다른 키가 연달아 RPM/TPM에 걸리면 키별 한도가 아니라 공유 한도일 확률이
        // 높으므로 남은 키를 마저 태우지 말고 모델 회로를 짧게 연다.
        const rpmOutcome = this.cooldown.recordSharedFailure(
          provider,
          modelId,
          category,
          apiKey,
          SHARED_FAILURE_WINDOW_MS
        );
        if (rpmOutcome.distinctKeys >= SHARED_FATE_ESCALATION_KEY_COUNT) {
          this.cooldown.blockModel(provider, modelId, RPM_CIRCUIT_MS);
          console.info(
            `[Gateway] RPM/TPM 공유 한도 의심 (${rpmOutcome.distinctKeys}개 키) — ${provider}:${modelId} 회로를 5분간 엽니다.`
          );
          return { ...rpmOutcome, circuitOpened: true };
        }
        return { ...rpmOutcome, circuitOpened: false };
      }

      case 'daily_exhausted': {
        // 제공사가 알려준 리셋 시각이 있으면 사용하고, 없으면 소진 시점 + 24시간을 기록한다.
        this.quota.markExhausted(provider, modelId, apiKey, resetHint);
        console.info(
          `[Gateway] Marked daily exhausted for ${provider}:${modelId}:${apiKey.slice(-8)}`
        );
        await this.errorLogger.warning(
          'GATEWAY_DAILY_EXHAUSTED',
          `${provider}:${modelId} 키(${apiKey.slice(-8)}) 일일 할당량(RPD) 소진`,
          { provider, modelId, apiKeyHash: apiKey.slice(-8) }
        );
        // 두 번째 키까지 일일 소진이면 계정/IP/워크스페이스 공유 한도일 수 있다.
        // 남은 키까지 소진으로 찍지 말고 회로를 열어 다음 요청에서 다시 검증한다.
        const dailyOutcome = this.cooldown.recordSharedFailure(
          provider,
          modelId,
          category,
          apiKey,
          SHARED_FAILURE_WINDOW_MS
        );
        if (dailyOutcome.distinctKeys >= SHARED_FATE_ESCALATION_KEY_COUNT) {
          this.cooldown.blockModel(provider, modelId, DAILY_CIRCUIT_MS);
          console.info(
            `[Gateway] 일일 소진 공유 한도 의심 (${dailyOutcome.distinctKeys}개 키) — ${provider}:${modelId} 회로를 30분간 엽니다.`
          );
          return { ...dailyOutcome, circuitOpened: true };
        }
        return { ...dailyOutcome, circuitOpened: false };
      }

      case 'forbidden':
      case 'unauthorized': {
        // 만료된 키는 다른 모델에서도 똑같이 401/403을 내므로 제공사 전체 와일드카드로
        // 차단하되, 시간은 30분으로 짧게 잡는다. 브리지 일시 장애를 전 키 6시간
        // 차단으로 확대 해석하지 않기 위해서다.
        this.cooldown.setProviderKeyCooldown(provider, apiKey, AUTH_KEY_COOLDOWN_MS, category);
        console.info(
          `[Gateway] Set provider-wide cooldown 30m for ${provider}:*:${apiKey.slice(-8)} (${category})`
        );
        void this.errorLogger.warning(
          'GATEWAY_AUTH_FAILED',
          `${provider} 키(${apiKey.slice(-8)}) 인증 실패 (${category}) — 모든 모델에서 차단`,
          { provider, modelId, apiKeyHash: apiKey.slice(-8), category }
        );
        // 401/403을 섞어 내는 브리지도 잡도록 인증 실패는 한 스코프로 센다.
        const authOutcome = this.cooldown.recordSharedFailure(
          provider,
          '*',
          'auth',
          apiKey,
          SHARED_FAILURE_WINDOW_MS
        );
        if (authOutcome.distinctKeys >= SHARED_FATE_ESCALATION_KEY_COUNT) {
          this.cooldown.blockModel(provider, modelId, AUTH_CIRCUIT_MS);
          console.info(
            `[Gateway] 인증 실패 공유 운명 의심 (${authOutcome.distinctKeys}개 키) — ${provider}:${modelId} 회로를 30분간 엽니다. 남은 키는 건드리지 않습니다.`
          );
          return { ...authOutcome, circuitOpened: true };
        }
        return { ...authOutcome, circuitOpened: false };
      }

      case 'insufficient_credits': {
        // 해당 키 계정의 크레딧이 떨어진 것이므로 모델이 아니라 키를 제공사 전체에서
        // 쉬게 한다. 다른 키는 결제가 가능할 수 있어 모델 루프는 끊지 않는다.
        this.cooldown.setProviderKeyCooldown(provider, apiKey, AUTH_KEY_COOLDOWN_MS, category);
        console.info(
          `[Gateway] 크레딧 부족 — ${provider}:*:${apiKey.slice(-8)}를 ${Math.round(AUTH_KEY_COOLDOWN_MS / 60_000)}분간 차단합니다.`
        );
        void this.errorLogger.warning(
          'GATEWAY_INSUFFICIENT_CREDITS',
          `${provider} 키(${apiKey.slice(-8)}) 크레딧 부족 — 충전 전까지 모든 모델에서 차단`,
          { provider, modelId, apiKeyHash: apiKey.slice(-8), category }
        );
        // 서로 다른 키들이 연달아 크레딧 부족이면 같은 결제 계정일 확률이 높다.
        const creditsOutcome = this.cooldown.recordSharedFailure(
          provider,
          '*',
          category,
          apiKey,
          SHARED_FAILURE_WINDOW_MS
        );
        if (creditsOutcome.distinctKeys >= SHARED_FATE_ESCALATION_KEY_COUNT) {
          this.cooldown.blockModel(provider, modelId, AUTH_CIRCUIT_MS);
          console.info(
            `[Gateway] 크레딧 부족 공유 운명 의심 (${creditsOutcome.distinctKeys}개 키) — ${provider}:${modelId} 회로를 30분간 엽니다. 남은 키는 건드리지 않습니다.`
          );
          return { ...creditsOutcome, circuitOpened: true };
        }
        return { ...creditsOutcome, circuitOpened: false };
      }

      case 'model_not_found':
        // OpenCode 브리지가 502로 감싼 provider.no-route는 일시적인 라우팅 실패다.
        // 여기서 모델을 영구 제외하면 릴레이 다음 단계부터 후보가 사라지므로
        // 키만 짧게 쉬게 하고 카탈로그는 유지한다.
        if (provider === 'openrouter' || provider === 'cline' || provider === 'kilo') {
          modelService.markModelUnavailable(modelId);
        }
        this.cooldown.setCooldown(provider, modelId, apiKey, 60_000, category);
        console.info(
          `[Gateway] 모델 미존재 — ${provider}:${modelId} 키(${apiKey.slice(-8)})를 1분간 건너뜁니다.`
        );
        void this.errorLogger.warning(
          'GATEWAY_MODEL_NOT_FOUND',
          `${provider}:${modelId} 모델 미존재 — ${
            provider === 'opencode' ? '일시 실패로 키만 1분 차단' : '카탈로그에서 제외'
          }`,
          { provider, modelId }
        );
        break;

      case 'reasoning_exhausted':
        // 추론이 출력 예산을 소진한 모델은 키를 바꿔도 같은 결과다.
        // 해당 모델의 모든 키를 잠시 쉬게 하고 즉시 다음 모델로 넘어간다.
        this.cooldown.setModelCooldownAllKeys(provider, modelId, allKeys, 5 * 60_000, category);
        console.info(
          `[Gateway] 추론 토큰 소진 — ${provider}:${modelId}의 모든 키를 5분간 건너뜁니다.`
        );
        void this.errorLogger.warning(
          'GATEWAY_REASONING_EXHAUSTED',
          `${provider}:${modelId} 응답 content가 비어 있음 (추론이 출력 예산 소진)`,
          { provider, modelId }
        );
        break;

      case 'provider_rejected': {
        // 단일 키 거부는 키/계정 정책 문제이므로 해당 키만 건너뛴다.
        // 서로 다른 키가 짧은 시간 안에 연달아 거부되면 모델 자체가 이 키 풀에서
        // 쓸 수 없는 것이므로 모델 단위로 차단하고 다음 모델로 넘어가야 한다.
        const { distinctKeys, keyRejections } = this.cooldown.recordGuardrailRejection(
          provider,
          modelId,
          apiKey
        );
        const keyCooldownMs =
          keyRejections >= GUARDRAIL_KEY_REJECTION_LIMIT
            ? GUARDRAIL_KEY_LONG_BLOCK_MS
            : 10 * 60_000;
        this.cooldown.setCooldown(provider, modelId, apiKey, keyCooldownMs, category);
        // 실제 거부 사유(정책/데이터 수집 설정 등)를 로그에서 바로 확인할 수 있게 남긴다.
        const errorSnippet = resetHint?.errorBody?.replace(/\s+/g, ' ').slice(0, 200);

        if (distinctKeys >= GUARDRAIL_ESCALATION_KEY_COUNT) {
          this.cooldown.setModelCooldownAllKeys(
            provider,
            modelId,
            allKeys,
            GUARDRAIL_MODEL_BLOCK_MS,
            category
          );
          this.cooldown.blockModelForGuardrail(provider, modelId, GUARDRAIL_MODEL_BLOCK_MS);
          console.info(
            `[Gateway] 가드레일 거부(${distinctKeys}개 키) — ${provider}:${modelId} 모델을 1시간간 건너뛰고 다음 모델로 전환합니다.`
          );
          void this.errorLogger.warning(
            'GATEWAY_PROVIDER_REJECTED',
            `${provider}:${modelId} 가드레일 거부 (${distinctKeys}개 키 반복) — 모델 단위 1시간 차단`,
            { provider, modelId, distinctKeys, errorSnippet }
          );
        } else {
          const cooldownMinutes = Math.round(keyCooldownMs / 60_000);
          console.info(
            `[Gateway] 제공사 거부(404) — ${provider}:${modelId} 키(${apiKey.slice(-8)})를 ${cooldownMinutes}분간 건너뜁니다. (${keyRejections}회 거부)`
          );
          void this.errorLogger.warning(
            'GATEWAY_PROVIDER_REJECTED',
            `${provider}:${modelId} 가드레일 거부 (${keyRejections}회) — 모델은 유지하고 키만 제외`,
            { provider, modelId, apiKeyHash: apiKey.slice(-8), keyRejections, errorSnippet }
          );
        }
        return {
          distinctKeys,
          keyFailures: keyRejections,
          circuitOpened: distinctKeys >= GUARDRAIL_ESCALATION_KEY_COUNT,
        };
      }

      case 'reasoning_mandatory':
        // 모델 스펙을 몰라 보정하지 못한 요청이었을 수 있으므로 짧게만 차단하고 다음 모델로 넘어간다.
        this.cooldown.setModelCooldownAllKeys(provider, modelId, allKeys, 5 * 60_000, category);
        console.info(
          `[Gateway] Set cooldown 5m for ALL keys of ${provider}:${modelId} (${category})`
        );
        break;

      case 'server_overloaded':
        // 5xx가 다른 키에서도 반복되면 곧바로 다음 모델로 넘어가므로 60초 정도는 유지해도 된다.
        this.cooldown.setCooldown(provider, modelId, apiKey, 60_000, category);
        console.info(
          `[Gateway] Set cooldown 60s for ${provider}:${modelId}:${apiKey.slice(-8)} (${category})`
        );
        break;

      case 'timeout':
      case 'network_error':
        this.cooldown.setCooldown(provider, modelId, apiKey, 30_000, category);
        console.info(
          `[Gateway] Set cooldown 30s for ${provider}:${modelId}:${apiKey.slice(-8)} (${category})`
        );
        break;

      default:
        // context_too_long, safety_filter, unknown 등
        // 키 바꿔도 무의미하므로 다음 모델로
        console.info(`[Gateway] Breaking model loop for ${provider}:${modelId} (${category})`);
        break;
    }
    return DEFAULT_FAILURE_OUTCOME;
  }

  private shouldBreakModelLoop(
    category: ErrorCategory,
    provider?: LLMProvider,
    modelId?: string
  ): boolean {
    // 가드레일 거부가 여러 키에서 반복되면 같은 모델의 남은 키를 모두 건너뛴다.
    if (provider && modelId && this.cooldown.isModelGuardrailBlocked(provider, modelId)) {
      return true;
    }
    // Kilo/OrcaRouter/Vaaya/SandBase 전용 모델은 다른 제공사 슬롯의 404로 중단하지 않는다.
    // 출처 슬롯까지 계속 돌려야 실제로 호출할 수 있다 (슬롯별 쿨다운만 적용).
    if (category === 'model_not_found' && provider && modelId) {
      if (provider !== 'kilo' && modelService.isKiloFreeModel(modelId)) return false;
      if (provider !== 'orcarouter' && modelService.isOrcaRouterFreeModel(modelId)) return false;
      if (provider !== 'vaaya' && modelService.isVaayaFreeModel(modelId)) return false;
      if (provider !== 'sandbase' && modelService.isSandbaseModel(modelId)) return false;
      if (provider !== 'tokenharbor' && modelService.isTokenharborModel(modelId)) return false;
      if (provider !== 'moonmath' && modelService.isMoonmathModel(modelId)) return false;
      if (provider !== 'naga' && modelService.isNagaModel(modelId)) return false;
      if (provider !== 'xkiro' && modelService.isXkiroModel(modelId)) return false;
    }
    // 다음 모델로 이동해야 하는 케이스
    // timeout, network_error는 다음 키로 재시도하도록 break하지 않음
    return [
      'model_not_found',
      'context_too_long',
      'output_too_long',
      'reasoning_exhausted',
      'reasoning_mandatory',
      'safety_filter',
      'unknown',
    ].includes(category);
  }

  // 디버그용 getter
  getCooldownMap(): Map<string, { expiresAt: number | null; reason: string }> {
    return this.cooldown.getMap();
  }

  getExhaustedKeys(): Set<string> {
    return this.quota.getExhaustedSet();
  }

  getExhaustedMap(): Map<string, number> {
    return this.quota.getExhaustedMap();
  }

  getKeyStates(provider: LLMProvider = 'openrouter') {
    return this.rotator.getKeyStates(provider);
  }

  getSlots(): KeySlot[] {
    return [...this.slots];
  }

  private sanitizeCustomBaseUrl(rawUrl: string | undefined): string | undefined {
    if (!rawUrl) return undefined;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return undefined;
      }
      const host = parsed.hostname.toLowerCase();
      // 사설망 및 로컬호스트 / 클라우드 메타데이터 IP 접근 차단 (SSRF 방어)
      if (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host === '0.0.0.0' ||
        host === '169.254.169.254' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        /^10\./.test(host) ||
        /^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(host) ||
        /^192\.168\./.test(host)
      ) {
        return undefined;
      }
      return parsed.toString();
    } catch {
      return undefined;
    }
  }

  /** 명시 선택 전용 직통 제공사들의 접두(sandbase/ 등)를 업스트림 id로 벗긴다. */
  private stripPassthroughPrefix(provider: string, modelId: string): string {
    switch (provider) {
      case 'sandbase':
        return toSandbaseUpstreamModelId(modelId);
      case 'tokenharbor':
        return toTokenharborUpstreamModelId(modelId);
      case 'moonmath':
        return toMoonmathUpstreamModelId(modelId);
      case 'naga':
        return toNagaUpstreamModelId(modelId);
      case 'xkiro':
        return toXkiroUpstreamModelId(modelId);
      default:
        return modelId;
    }
  }

  // === 사용자 직접 입력 API 키(BYOK) 패스스루 처리 ===
  private resolvePassThroughAdapter(config: UserPassThroughConfig): {
    adapter: ILLMAdapter;
    model: string;
    provider: string;
  } {
    const rawProvider = (config.provider || 'openai').toLowerCase().trim();
    let baseUrl = this.sanitizeCustomBaseUrl(config.baseUrl?.trim());
    let resolvedModel = config.model?.trim();

    // Gemini 기본 경로는 OpenAI 호환 엔드포인트 대신 네이티브 어댑터를 쓴다.
    // 호환 엔드포인트는 reasoning/data_collection/zdr 같은 OpenAI 확장 필드를
    // Unknown name 에러(400)로 거부하는데, 어댑터가 effort가 있을 때 이들을 본문에 넣는다.
    // 사용자가 baseUrl을 직접 지정한 경우에만 기존 호환 어댑터로 보낸다.
    if ((rawProvider === 'gemini' || rawProvider === 'google') && !baseUrl) {
      return {
        adapter: new GeminiAdapter({
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta/models/',
          apiKeys: [config.apiKey],
        }),
        model: resolvedModel || 'gemini-3.5-flash-lite',
        provider: 'gemini',
      };
    }

    if (rawProvider === 'claude' || rawProvider === 'anthropic') {
      return {
        adapter: new AnthropicAdapter({
          baseUrl: baseUrl || 'https://api.anthropic.com/v1/messages',
        }),
        model: resolvedModel || 'claude-sonnet-5-5',
        provider: 'anthropic',
      };
    }

    let defaultHeaders: Record<string, string> | undefined;

    switch (rawProvider) {
      case 'openai':
        baseUrl = baseUrl || 'https://api.openai.com/v1/chat/completions';
        resolvedModel = resolvedModel || 'gpt-6.1-sol';
        break;
      case 'gemini':
      case 'google':
        baseUrl =
          baseUrl || 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
        resolvedModel = resolvedModel || 'gemini-3.5-flash-lite';
        break;
      case 'openrouter':
        baseUrl = baseUrl || 'https://openrouter.ai/api/v1/chat/completions';
        resolvedModel = resolvedModel || 'anthropic/claude-sonnet-5.5';
        defaultHeaders = {
          'HTTP-Referer': 'https://reportist.kr',
          'X-Title': 'Reportist',
        };
        break;
      case 'kilo':
        // UI 테스트 채팅의 Kilo 키 직접 호출용 (BYOK 패스스루)
        baseUrl = baseUrl || 'https://api.kilo.ai/api/gateway/chat/completions';
        resolvedModel = resolvedModel || 'inclusionai/ling-3.0-flash-fin:free';
        break;
      case 'cline':
        // UI 테스트 채팅의 Cline 키 직접 호출용 (BYOK 패스스루).
        // 누락 시 default(OpenAI 엔드포인트)로 빠져 Cline 키가 401을 맞는다.
        // 기본 모델은 실제 키로 호출 성공이 검증된 Nemotron Lightning이다
        // (gemma-4-31b-it:free는 공개 목록에만 있고 Cline 채팅은 404를 반환한다).
        baseUrl = baseUrl || 'https://api.cline.bot/api/v1/chat/completions';
        resolvedModel = resolvedModel || 'nvidia/nemotron-3.5-lightning';
        break;
      case 'orcarouter':
        // UI 테스트 채팅의 OrcaRouter 키 직접 호출용 (BYOK 패스스루, OpenRouter 호환).
        baseUrl = baseUrl || 'https://www.orcarouter.ai/api/v1/chat/completions';
        resolvedModel = resolvedModel || 'z-ai/glm-5.3-flash-free';
        break;
      case 'vaaya':
        // UI 테스트 채팅의 Vaaya 키 직접 호출용 (BYOK 패스스루, OpenAI 호환 라우터).
        baseUrl = baseUrl || 'https://vaaya.ai/api/llm/v1/chat/completions';
        resolvedModel = resolvedModel || 'vaaya/free';
        break;
      case 'sandbase':
        // UI 테스트 채팅의 SandBase 키 직접 호출용 (BYOK 패스스루, OpenAI 호환 라우터).
        baseUrl = baseUrl || 'https://api.sandbase.ai/v1/chat/completions';
        resolvedModel = resolvedModel
          ? toSandbaseUpstreamModelId(resolvedModel)
          : 'deepseek/deepseek-v4.1-flash:free';
        break;
      case 'tokenharbor':
        // UI 테스트 채팅의 TokenHarbor 키 직접 호출용 (BYOK 패스스루, OpenAI 호환 라우터).
        baseUrl = baseUrl || 'https://tokenharbor.ai/v1/chat/completions';
        resolvedModel = resolvedModel
          ? toTokenharborUpstreamModelId(resolvedModel)
          : 'deepseek-v4.1-flash:free';
        break;
      case 'moonmath':
        // UI 테스트 채팅의 MoonMath(Zro) 키 직접 호출용 (BYOK 패스스루, OpenAI 호환).
        baseUrl = baseUrl || 'https://zro.moonmath.ai/v1/chat/completions';
        resolvedModel = resolvedModel
          ? toMoonmathUpstreamModelId(resolvedModel)
          : 'deepseek-v4.1-flash';
        break;
      case 'naga':
        // UI 테스트 채팅의 Naga 키 직접 호출용 (BYOK 패스스루, OpenAI 호환 라우터).
        baseUrl = baseUrl || 'https://api.naga.ac/v1/chat/completions';
        resolvedModel = resolvedModel ? toNagaUpstreamModelId(resolvedModel) : 'z-ai/glm-5.3:free';
        break;
      case 'xkiro':
        // UI 테스트 채팅의 xKiro 키 직접 호출용 (BYOK 패스스루, OpenAI 호환 라우터).
        baseUrl = baseUrl || 'https://api.xkiro.com/v1/chat/completions';
        resolvedModel = resolvedModel
          ? toXkiroUpstreamModelId(resolvedModel)
          : 'deepseek/deepseek-v4.1-flash-free';
        break;
      case 'huggingface':
        // Hugging Face Inference Providers 라우터(OpenAI 호환). 음악 생성은 generateMusic 전용 경로를 쓴다.
        baseUrl = baseUrl || 'https://router.huggingface.co/v1/chat/completions';
        resolvedModel = resolvedModel || 'meta-llama/Llama-3.3-70B-Instruct';
        break;
      case 'deepseek':
        baseUrl = baseUrl || 'https://api.deepseek.com/chat/completions';
        resolvedModel = resolvedModel || 'deepseek-v4.1-flash';
        break;
      case 'grok':
      case 'xai':
        baseUrl = baseUrl || 'https://api.x.ai/v1/chat/completions';
        resolvedModel = resolvedModel || 'grok-4.7';
        break;
      case 'qwen':
      case 'dashscope':
        baseUrl =
          baseUrl || 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions';
        resolvedModel = resolvedModel || 'qwen-3.8-max';
        break;
      case 'glm':
      case 'zhipu':
        baseUrl = baseUrl || 'https://open.bigmodel.cn/api/paas/v4/chat/completions';
        resolvedModel = resolvedModel || 'glm-5.3';
        break;
      case 'kimi':
      case 'moonshot':
        baseUrl = baseUrl || 'https://api.moonshot.cn/v1/chat/completions';
        resolvedModel = resolvedModel || 'kimi-k3.1-pro';
        break;
      case 'minimax':
      case 'mimo':
        baseUrl = baseUrl || 'https://api.minimax.chat/v1/text/chatcompletion_v2';
        resolvedModel = resolvedModel || 'mimo-v2.6-pro';
        break;
      case 'muse':
        baseUrl = baseUrl || 'https://api.muse.ai/v1/chat/completions';
        resolvedModel = resolvedModel || 'muse-wonder-full';
        break;
      default:
        baseUrl = baseUrl || 'https://api.openai.com/v1/chat/completions';
        resolvedModel = resolvedModel || 'gpt-6.1-sol';
        break;
    }

    return {
      adapter: new OpenAICompatAdapter({
        baseUrl,
        apiKeys: [config.apiKey],
        defaultHeaders,
      }),
      model: resolvedModel,
      provider: rawProvider,
    };
  }

  async chatPassThrough(
    request: ChatRequest,
    config: UserPassThroughConfig
  ): Promise<ChatResponse | GatewayError> {
    const { adapter, model, provider } = this.resolvePassThroughAdapter(config);
    const targetModel = this.stripPassthroughPrefix(provider, request.model || model);
    const keyMasked =
      config.apiKey.length > 8
        ? `${config.apiKey.slice(0, 4)}...${config.apiKey.slice(-4)}`
        : '***';

    console.info(
      `[Gateway PassThrough] 호출 시작: provider=${provider}, model=${targetModel}, key=${keyMasked}`
    );

    try {
      const modelRequest = await this.adaptRequestForModel(request, targetModel);
      const result = await adapter.call(modelRequest, targetModel, config.apiKey, 120_000);
      if (result.ok && result.response) {
        console.info(`[Gateway PassThrough] 성공: provider=${provider}, model=${targetModel}`);
        return result.response;
      }

      console.warn(
        `[Gateway PassThrough] 실패 (${result.status}): ${result.errorBody.slice(0, 200)}`
      );
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `사용자 지정 공급자(${provider}) 호출 실패 (${result.status}): ${result.errorBody.slice(0, 300)}`,
          type: 'gateway_error',
          attempts: [
            {
              provider: provider as LLMProvider,
              modelId: targetModel,
              apiKeyHash: config.apiKey.slice(-6),
              httpStatus: result.status,
              errorCategory: this.classifier.classify(result.status, result.errorBody),
              errorSnippet: result.errorBody.slice(0, 200),
              attemptedAt: new Date().toISOString(),
            },
          ],
        },
      } as GatewayError;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `사용자 지정 공급자 통신 오류: ${msg}`,
          type: 'gateway_error',
        },
      } as GatewayError;
    }
  }

  async chatStreamPassThrough(
    request: ChatRequest,
    config: UserPassThroughConfig
  ): Promise<{ ok: true; stream: ReadableStream<Uint8Array> } | GatewayError> {
    const { adapter, model, provider } = this.resolvePassThroughAdapter(config);
    const targetModel = this.stripPassthroughPrefix(provider, request.model || model);
    const keyMasked =
      config.apiKey.length > 8
        ? `${config.apiKey.slice(0, 4)}...${config.apiKey.slice(-4)}`
        : '***';

    console.info(
      `[Gateway PassThrough Stream] 호출 시작: provider=${provider}, model=${targetModel}, key=${keyMasked}`
    );

    if (!adapter.callStream) {
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `해당 어댑터(${provider})는 스트리밍을 지원하지 않습니다.`,
          type: 'gateway_error',
        },
      } as GatewayError;
    }

    try {
      const modelRequest = await this.adaptRequestForModel(request, targetModel);
      const result = await adapter.callStream(modelRequest, targetModel, config.apiKey, 120_000);
      if (result.ok && result.stream) {
        console.info(
          `[Gateway PassThrough Stream] 성공: provider=${provider}, model=${targetModel}`
        );
        return { ok: true, stream: result.stream };
      }

      console.warn(
        `[Gateway PassThrough Stream] 실패 (${result.status}): ${result.errorBody.slice(0, 200)}`
      );
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `사용자 지정 공급자(${provider}) 스트리밍 실패 (${result.status}): ${result.errorBody.slice(0, 300)}`,
          type: 'gateway_error',
          attempts: [
            {
              provider: provider as LLMProvider,
              modelId: targetModel,
              apiKeyHash: config.apiKey.slice(-6),
              httpStatus: result.status,
              errorCategory: this.classifier.classify(result.status, result.errorBody),
              errorSnippet: result.errorBody.slice(0, 200),
              attemptedAt: new Date().toISOString(),
            },
          ],
        },
      } as GatewayError;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        error: {
          code: 'GATEWAY_MODEL_NOT_SUPPORTED',
          message: `사용자 지정 공급자 스트리밍 통신 오류: ${msg}`,
          type: 'gateway_error',
        },
      } as GatewayError;
    }
  }
}

export const proxyService = new ProxyService();
