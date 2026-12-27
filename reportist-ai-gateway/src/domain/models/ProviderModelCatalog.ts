// ProviderModelCatalog.ts - 관리 UI 테스트용 제공사별 실제 사용 가능 모델 목록
//
// 공개 카탈로그(/v1/models)는 제공사별로 실제 호출 가능한 집합과 다르다:
// - OpenRouter: :free 변형만 실제로 무료로 호출된다 (공개 API id 접미사 기준).
// - Kilo: 자체 게이트웨이 카탈로그에서 isFree=true인 모델만 무료로 호출된다.
//   토큰 가격이 0으로 기재돼도 isFree=false인 유료 쌍둥이 변형(scaledown/toolcall 등)이 있어
//   pricing만으로는 크레딧을 요구하는 모델이 섞인다.
//   isFree=true인 toolcall:free 변형도 tools 배열이 필수라 텍스트 채팅으로 호출하면 400을
//   반환하므로 listModels 공통 필터에서 제외한다.
// - 공통: decisions/embeddings/rerank처럼 전용 엔드포인트가 필요한 출력 모델도
//   UI 테스트 경로가 없어 채팅으로 보내면 400을 반환하므로 listModels 공통 필터에서 제외한다.
// - OpenCode: 정적 시드 목록은 낡기 쉬우므로 선택한 키로 Zen 모델 목록을 조회해
//   채팅 타입 + 텍스트 출력 + 비용 0인 것만 추린다.
// - Gemini: 선택한 키로 generativelanguage models.list를 조회하되 무료 쿼터가 있는
//   텍스트 모델 허용 목록(GeminiModels)에 있는 것만 추린다.
// - Cline: 공개 목록(api.cline.bot/api/v1/models)은 OpenRouter 카탈로그 미러라 목록에
//   있어도 Cline 채팅 엔드포인트가 404(model not found)를 반환하는 모델이 대부분이다.
//   실제 키로 호출해 검증된 모델만 allowlist로 노출한다.
// - OrcaRouter: OpenRouter 호환 공개 목록(www.orcarouter.ai/api/v1/models)을 조회하되
//   Kilo와 같은 기준(pricing이 0인 무료 모델)으로 추린다. 유료 모델은 키 잔액이
//   있어도 목록에서 제외해 테스트 클릭만으로 과금이 나지 않게 한다. 이미지 모델은
//   토큰 가격이 0이어도 건당 요금(pricing.request)이 붙어 있어 함께 본다.
// - Vaaya: OpenAI 호환 공개 목록(vaaya.ai/api/llm/v1/models)은 id만 내려주므로
//   무료 여부는 id 기준(vaaya/free와 :free 접미사)으로 판정한다(ModelService 공유).
//   선불 지갑 과금 제공사라 유료 티어(vaaya/cheap|mid|best)·유료 모델은 제외한다.
// - SandBase: 인증 필수 목록(api.sandbase.ai/v1/models?type=llm)은 id만 내려주므로
//   무료 여부는 id 기준(:free 접미사)으로만 판정한다(ModelService 공유).
//   선불 과금 제공사라 유료 모델은 제외해 테스트 클릭만으로 과금/무료 쿼터 소진이
//   나지 않게 한다(/v1/models 노출도 같은 기준). architecture가 실려 텍스트 출력이
//   아닌 행은 제외한다.
// - TokenHarbor: 인증 필수 목록(tokenharbor.ai/v1/models)은 isFree/가격을 실어 올 수
//   있어 ModelService.isFreeTokenharborModel과 같은 기준으로 무료만 추린다.
// - MoonMath(Zro): 인증 필수 목록(zro.moonmath.ai/v1/models)에 무료 모델이 없어
//   전 모델을 노출한다(플랜 예산 과금). zro/ 접두 별칭은 원본 id가 있을 때 제외한다.
// - Naga: 공개 목록(api.naga.ac/v1/models)에서 채팅+서빙 중+전 가격 0인 행만 추린다
//   (ModelService.isFreeNagaModel과 공유).
// - xKiro: 공개 목록(api.xkiro.com/v1/models)에서 access_tier='free'인 채팅 모델만
//   추린다(ModelService.isFreeXkiroModel과 공유).
// - Hugging Face: ZeroGPU Space 기반 음악(ACE-Music V1 Flash)·영상(LTX-2.3 Distilled 22B) 생성 전용 제공사라
//   모델 목록을 네트워크 조회 없이 고정 목록으로 반환한다.

import {
  HUGGINGFACE_MUSIC_DEFAULT_SECONDS,
  HUGGINGFACE_MUSIC_MAX_SECONDS,
  HUGGINGFACE_MUSIC_MODEL_ID,
} from '../music/HuggingFaceMusic.ts';
import {
  HUGGINGFACE_VIDEO_DEFAULT_SECONDS,
  HUGGINGFACE_VIDEO_MAX_SECONDS,
  HUGGINGFACE_VIDEO_MIN_SECONDS,
  HUGGINGFACE_VIDEO_MODEL_ID,
} from '../video/HuggingFaceVideo.ts';
import { GEMINI_FREE_MODEL_ID_SET, GEMINI_SEED_BY_ID } from './GeminiModels.ts';
import type { IntelligenceBenchmark } from './IntelligenceIndex.ts';
import {
  isFreeKiloModel,
  isFreeNagaModel,
  isFreeOrcaRouterModel,
  isFreeSandbaseModel,
  isFreeTokenharborModel,
  isFreeVaayaModel,
  isFreeXkiroModel,
  modelService,
  vaayaSpecialOutput,
} from './ModelService.ts';

export type CatalogProvider =
  | 'openrouter'
  | 'kilo'
  | 'opencode'
  | 'gemini'
  | 'cline'
  | 'orcarouter'
  | 'vaaya'
  | 'sandbase'
  | 'tokenharbor'
  | 'moonmath'
  | 'naga'
  | 'xkiro'
  | 'huggingface';

export interface CatalogModel {
  id: string;
  name: string;
  inputModalities: string[];
  outputModalities: string[];
  contextLengthFormatted: string | null;
  speedTokensPerSecond: number | null;
  /** Artificial Analysis Intelligence Index (없으면 null). */
  intelligenceIndex?: number | null;
  codingIndex?: number | null;
  agenticIndex?: number | null;
  supportsTools: boolean;
  supportsReasoning: boolean;
  supportedEfforts?: string[];
  defaultEffort?: string | null;
  isImageGenerationModel?: boolean;
  isSpeechGenerationModel?: boolean;
  isTranscriptionModel?: boolean;
  /** 텍스트 설명으로 음악을 생성하는 전용 모델 여부 */
  isMusicGenerationModel?: boolean;
  /** 텍스트·이미지로 영상을 생성하는 전용 모델 여부 */
  isVideoGenerationModel?: boolean;
}

interface CatalogOptions {
  keyHash?: string;
  forceRefresh?: boolean;
  resolveKey?: (provider: CatalogProvider, keyHash?: string) => Promise<string | null>;
}

const CACHE_TTL_MS = 2 * 60 * 1000;
const ZEN_MODELS_URL = 'https://opencode.ai/zen/v1/models';
const KILO_MODELS_URL = 'https://api.kilo.ai/api/gateway/models';
const GEMINI_MODELS_URL = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000';
const CLINE_MODELS_URL = 'https://api.cline.bot/api/v1/models';
const ORCAROUTER_MODELS_URL = 'https://www.orcarouter.ai/api/v1/models';
const VAAYA_MODELS_URL = 'https://vaaya.ai/api/llm/v1/models';
const SANDBASE_MODELS_URL = 'https://api.sandbase.ai/v1/models?type=llm';
const TOKENHARBOR_MODELS_URL = 'https://tokenharbor.ai/v1/models';
const MOONMATH_MODELS_URL = 'https://zro.moonmath.ai/v1/models';
const NAGA_MODELS_URL = 'https://api.naga.ac/v1/models';
const XKIRO_MODELS_URL = 'https://api.xkiro.com/v1/models';

// 실제 Cline 키(younginpiniti)로 chat/completions를 호출해 검증된 무료 모델만 노출한다.
// - nvidia/nemotron-3.5-lightning: 호출 성공
// - z-ai/glm-5.3:free: 모델은 실재하나 RPM 초과(공유 무료 쿼터 제한) 응답
// 공개 목록에 있어도 404(model not found/not supported)를 반환해 제외한 것들:
// openrouter/free(가상 라우터), reflection/beam-1.0-501b-a23b,
// google/gemma-4-26b-a4b-it:free, google/gemma-4-31b-it:free.
// 새 모델은 실제 키 호출로 검증한 뒤에만 여기에 추가한다.
const CLINE_CALLABLE_FREE_MODELS: ReadonlyArray<{ id: string; name: string }> = [
  { id: 'nvidia/nemotron-3.5-lightning', name: 'Nemotron 3.5 Lightning Free' },
  { id: 'z-ai/glm-5.3:free', name: 'z-ai/glm-5.3:free' },
];

function formatContext(length: number): string | null {
  if (!length || length <= 0) return null;
  if (length >= 1_000_000) return `${Math.round(length / 1_000_000)}M tokens`;
  if (length >= 1_000) return `${Math.round(length / 1_000)}K tokens`;
  return `${length} tokens`;
}

/** 'image/png' 같은 MIME 표기를 UI 모달리티 카테고리로 정규화한다. */
function normalizeModality(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (value.startsWith('image')) return 'image';
  if (value.startsWith('audio')) return 'audio';
  if (value.startsWith('video')) return 'video';
  if (value.includes('file')) return 'file';
  return value;
}

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

/**
 * tools 배열이 필수인 도구 전용 모델(scaledown/toolcall:free 등)은 텍스트만 내보내는 모델이 아니다.
 * UI 테스트 채팅은 tools를 보내지 않으므로 선택해도 400만 반환한다.
 * 자동 선택 후보에서 제외하는 ModelService.isGuardrailModel과 같은 판정을 쓴다.
 */
function isToolcallOnlyModel(id: string, name: string): boolean {
  const haystack = `${id} ${name}`.toLowerCase();
  return (
    haystack.includes('toolcall') ||
    haystack.includes('tool-call') ||
    haystack.includes('tool call')
  );
}

/**
 * UI 테스트가 실제로 호출할 수 있는 출력의 모델만 남긴다.
 * text는 채팅, image/speech/transcription은 게이트웨이 테스트의 전용 경로가 있다.
 * decisions/embeddings/rerank 등은 전용 엔드포인트가 필요해 채팅으로 보내면 400을 반환한다.
 */
const UI_TESTABLE_OUTPUTS = new Set(['text', 'image', 'speech', 'transcription', 'music', 'video']);

function isUiTestableModel(model: CatalogModel): boolean {
  if (isToolcallOnlyModel(model.id, model.name)) return false;
  const outputs = model.outputModalities?.length ? model.outputModalities : ['text'];
  return outputs.some((output) => UI_TESTABLE_OUTPUTS.has(output));
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

export class ProviderModelCatalog {
  private readonly cache = new Map<string, { at: number; models: CatalogModel[] }>();

  constructor(
    private readonly fetchImpl?: typeof fetch,
    private readonly resolveBenchmark: (
      modelId: string,
      modelName: string
    ) => IntelligenceBenchmark | null = (modelId, modelName) =>
      modelService.getIntelligenceBenchmark(modelId, modelName)
  ) {}

  private doFetch(url: string, init?: RequestInit): Promise<Response> {
    return (this.fetchImpl ?? globalThis.fetch)(url, init);
  }

  /** 순수 모델명 코어로 찾은 AA 지표를 CatalogModel 필드로 변환한다. */
  private benchmarkFields(modelId: string, modelName: string) {
    const hit = this.resolveBenchmark(modelId, modelName);
    return {
      intelligenceIndex: hit?.intelligenceIndex ?? null,
      codingIndex: hit?.codingIndex ?? null,
      agenticIndex: hit?.agenticIndex ?? null,
    };
  }

  async listModels(
    provider: CatalogProvider,
    options: CatalogOptions = {}
  ): Promise<CatalogModel[]> {
    const cacheKey = `${provider}:${options.keyHash ?? ''}`;
    const now = Date.now();
    const hit = this.cache.get(cacheKey);
    if (!options.forceRefresh && hit && now - hit.at < CACHE_TTL_MS) {
      return hit.models;
    }

    let models: CatalogModel[] = [];
    if (provider === 'openrouter') {
      models = await this.listOpenRouter(options.forceRefresh);
    } else if (provider === 'kilo') {
      models = await this.listKilo();
    } else if (provider === 'gemini') {
      const apiKey = options.resolveKey
        ? await options.resolveKey('gemini', options.keyHash)
        : null;
      models = await this.listGemini(apiKey);
    } else if (provider === 'cline') {
      const apiKey = options.resolveKey ? await options.resolveKey('cline', options.keyHash) : null;
      models = await this.listCline(apiKey);
    } else if (provider === 'orcarouter') {
      const apiKey = options.resolveKey
        ? await options.resolveKey('orcarouter', options.keyHash)
        : null;
      models = await this.listOrcaRouter(apiKey);
    } else if (provider === 'vaaya') {
      const apiKey = options.resolveKey ? await options.resolveKey('vaaya', options.keyHash) : null;
      models = await this.listVaaya(apiKey);
    } else if (provider === 'sandbase') {
      const apiKey = options.resolveKey
        ? await options.resolveKey('sandbase', options.keyHash)
        : null;
      models = await this.listSandbase(apiKey);
    } else if (provider === 'tokenharbor') {
      const apiKey = options.resolveKey
        ? await options.resolveKey('tokenharbor', options.keyHash)
        : null;
      models = await this.listTokenharbor(apiKey);
    } else if (provider === 'moonmath') {
      const apiKey = options.resolveKey
        ? await options.resolveKey('moonmath', options.keyHash)
        : null;
      models = await this.listMoonmath(apiKey);
    } else if (provider === 'naga') {
      const apiKey = options.resolveKey ? await options.resolveKey('naga', options.keyHash) : null;
      models = await this.listNaga(apiKey);
    } else if (provider === 'xkiro') {
      const apiKey = options.resolveKey ? await options.resolveKey('xkiro', options.keyHash) : null;
      models = await this.listXkiro(apiKey);
    } else if (provider === 'huggingface') {
      models = this.listHuggingFaceModels();
    } else {
      const apiKey = options.resolveKey
        ? await options.resolveKey('opencode', options.keyHash)
        : null;
      models = await this.listZen(apiKey);
    }

    const chatModels = models.filter((model) => isUiTestableModel(model));
    if (chatModels.length > 0) {
      this.cache.set(cacheKey, { at: now, models: chatModels });
    }
    return chatModels;
  }

  private async listOpenRouter(forceRefresh?: boolean): Promise<CatalogModel[]> {
    // 텍스트 출력뿐 아니라 speech/transcription/image 전용 출력 모델도 테스트 목록에 띄운다.
    const all = await modelService.getFreeModels({ forceRefresh, includeAllOutputs: true });
    return all
      .filter(
        (model) =>
          !model.id.startsWith('opencode/') &&
          !model.id.startsWith('gemini-') &&
          // OrcaRouter 무료 모델은 OpenRouter 테스트 목록이 아니라 OrcaRouter 목록에 속한다.
          !modelService.isOrcaRouterFreeModel(model.id) &&
          // Kilo 전용 무료 모델도 Kilo 목록 소속이라 OpenRouter 목록에서는 제외한다.
          !modelService.isKiloFreeModel(model.id) &&
          // Vaaya 전용 무료 모델도 Vaaya 목록 소속이라 OpenRouter 목록에서는 제외한다.
          !modelService.isVaayaFreeModel(model.id) &&
          // SandBase 언어 모델도 SandBase 목록 소속이라 OpenRouter 목록에서는 제외한다.
          !modelService.isSandbaseModel(model.id) &&
          // TokenHarbor/MoonMath/Naga/xKiro 전용 모델도 각 목록 소속이라 제외한다.
          !modelService.isTokenharborModel(model.id) &&
          !modelService.isMoonmathModel(model.id) &&
          !modelService.isNagaModel(model.id) &&
          !modelService.isXkiroModel(model.id)
      )
      .map((model) => ({
        id: model.id,
        name: model.name,
        inputModalities: model.inputModalities?.length ? model.inputModalities : ['text'],
        outputModalities: model.outputModalities?.length ? model.outputModalities : ['text'],
        contextLengthFormatted: model.contextLengthFormatted ?? null,
        speedTokensPerSecond: model.speedTokensPerSecond ?? null,
        intelligenceIndex: model.intelligenceIndex ?? null,
        codingIndex: model.codingIndex ?? null,
        agenticIndex: model.agenticIndex ?? null,
        supportsTools: model.supportsTools ?? false,
        supportsReasoning: model.supportsReasoning ?? false,
        supportedEfforts: model.supportedEfforts,
        defaultEffort: model.defaultEffort,
        isImageGenerationModel: model.isImageGenerationModel,
        isSpeechGenerationModel: model.isSpeechGenerationModel,
        isTranscriptionModel: model.isTranscriptionModel,
      }));
  }

  private async listKilo(): Promise<CatalogModel[]> {
    try {
      const res = await this.doFetch(KILO_MODELS_URL);
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const models: CatalogModel[] = [];
      const catalogIds: string[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        // 카탈로그의 isFree 플래그가 권위 있는 기준이다. pricing.prompt/completion이 0이라도
        // isFree=false인 변형은 호출 시 크레딧 잔액을 요구해 402를 반환한다.
        // 판정은 ModelService.isFreeKiloModel과 공유한다 (/v1/models 병합과 동일 기준).
        if (!isFreeKiloModel(m)) continue;
        catalogIds.push(id);
        const arch = asRecord(m.architecture);
        const outputs = dedupe(asStringArray(arch.output_modalities).map(normalizeModality));
        if (!outputs.includes('text')) continue;
        const topProvider = asRecord(m.top_provider);
        const contextLength =
          typeof topProvider.context_length === 'number' ? topProvider.context_length : 0;
        const supported = asStringArray(m.supported_parameters);
        const reasoning = asRecord(m.reasoning);
        const efforts = asStringArray(reasoning.supported_efforts);
        const name = typeof m.name === 'string' && m.name ? m.name : id;
        models.push({
          id,
          name,
          inputModalities: dedupe(
            (asStringArray(arch.input_modalities).length
              ? asStringArray(arch.input_modalities)
              : ['text']
            ).map(normalizeModality)
          ),
          outputModalities: outputs,
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
          supportsReasoning: efforts.length > 0 || supported.includes('reasoning'),
          supportedEfforts: efforts.length ? efforts : undefined,
          defaultEffort:
            typeof reasoning.default_effort === 'string' ? reasoning.default_effort : undefined,
        });
      }
      // 공개 카탈로그(/v1/models) 쪽 출처 구분·가드와 id 집합을 공유한다.
      if (catalogIds.length > 0) {
        modelService.noteKiloFreeModels(catalogIds);
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listOrcaRouter(apiKey: string | null): Promise<CatalogModel[]> {
    try {
      // 공개 목록이라 키 없이도 조회되지만, 선택한 키를 실으면 계정 기준 목록을 받을 수 있다.
      const res = await this.doFetch(ORCAROUTER_MODELS_URL, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        const pricing = asRecord(m.pricing);
        // Kilo와 같은 기준: 무료(pricing 0) 모델만 노출한다. 유료 모델은 테스트
        // 클릭만으로 과금될 수 있어 목록에서 제외한다. 판정 세부(건당 요금, -1
        // 센티널)는 ModelService.isFreeOrcaRouterModel에 위임해 공유한다.
        const isFree = isFreeOrcaRouterModel(id, pricing);
        if (!isFree) continue;
        const arch = asRecord(m.architecture);
        const inputs = dedupe(
          (asStringArray(arch.input_modalities).length
            ? asStringArray(arch.input_modalities)
            : ['text']
          ).map(normalizeModality)
        );
        const outputs = dedupe(asStringArray(arch.output_modalities).map(normalizeModality));
        const supported = asStringArray(m.supported_parameters);
        const topProvider = asRecord(m.top_provider);
        const contextLength =
          typeof m.context_length === 'number'
            ? m.context_length
            : typeof topProvider.context_length === 'number'
              ? topProvider.context_length
              : 0;
        const name = typeof m.name === 'string' && m.name ? m.name : id;
        models.push({
          id,
          name,
          inputModalities: inputs,
          outputModalities: outputs.length > 0 ? outputs : ['text'],
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
          supportsReasoning:
            supported.includes('reasoning') || supported.includes('reasoning_effort'),
        });
      }
      // 공개 카탈로그(/v1/models) 쪽 출처 구분·가드와 id 집합을 공유한다.
      if (models.length > 0) {
        modelService.noteOrcaRouterFreeModels(models.map((model) => model.id));
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listVaaya(apiKey: string | null): Promise<CatalogModel[]> {
    try {
      // 공개 목록이라 키 없이도 조회되지만, 선택한 키를 실으면 계정 기준 목록을 받을 수 있다.
      const res = await this.doFetch(VAAYA_MODELS_URL, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        // Vaaya 목록은 id만 내려주므로 무료 판정은 ModelService.isFreeVaayaModel과 공유한다
        // (vaaya/free와 :free 접미사만 무료, 유료 티어·유료 모델은 테스트 과금 방지로 제외).
        const pricing = 'pricing' in m ? asRecord(m.pricing) : undefined;
        if (!isFreeVaayaModel(id, pricing)) continue;
        const arch = asRecord(m.architecture);
        const special = vaayaSpecialOutput(id);
        const inputs = dedupe(
          (asStringArray(arch.input_modalities).length
            ? asStringArray(arch.input_modalities)
            : (special?.inputModalities ?? ['text'])
          ).map(normalizeModality)
        );
        const outputs = dedupe(
          (asStringArray(arch.output_modalities).length
            ? asStringArray(arch.output_modalities)
            : (special?.outputModalities ?? ['text'])
          ).map(normalizeModality)
        );
        const supported = asStringArray(m.supported_parameters);
        const topProvider = asRecord(m.top_provider);
        const contextLength =
          typeof m.context_length === 'number'
            ? m.context_length
            : typeof topProvider.context_length === 'number'
              ? topProvider.context_length
              : 0;
        const name =
          typeof m.name === 'string' && m.name ? m.name : id === 'vaaya/free' ? 'Vaaya Free' : id;
        models.push({
          id,
          name,
          inputModalities: inputs,
          outputModalities: outputs.length > 0 ? outputs : ['text'],
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
          supportsReasoning:
            supported.includes('reasoning') || supported.includes('reasoning_effort'),
          isSpeechGenerationModel: outputs.includes('speech') || undefined,
          isTranscriptionModel: outputs.includes('transcription') || undefined,
        });
      }
      // 공개 카탈로그(/v1/models) 쪽 출처 구분·가드와 id 집합을 공유한다.
      if (models.length > 0) {
        modelService.noteVaayaFreeModels(models.map((model) => model.id));
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listSandbase(apiKey: string | null): Promise<CatalogModel[]> {
    // 목록 조회 자체에 인증이 필요하므로 키가 없으면 빈 목록이다 (공개 조회 불가).
    if (!apiKey) return [];
    try {
      const res = await this.doFetch(SANDBASE_MODELS_URL, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] } | unknown[];
      const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        // 무료 판정은 ModelService.isFreeSandbaseModel과 공유한다 (:free 접미사만 노출).
        const pricing = 'pricing' in m ? asRecord(m.pricing) : undefined;
        if (!isFreeSandbaseModel(id, pricing)) continue;
        const arch = asRecord(m.architecture);
        const inputs = dedupe(
          (asStringArray(arch.input_modalities).length
            ? asStringArray(arch.input_modalities)
            : ['text']
          ).map(normalizeModality)
        );
        const outputs = dedupe(asStringArray(arch.output_modalities).map(normalizeModality));
        // architecture가 실려 왔는데 텍스트 출력이 아니면 언어 모델이 아니다.
        if (outputs.length > 0 && !outputs.includes('text')) continue;
        const supported = asStringArray(m.supported_parameters);
        const topProvider = asRecord(m.top_provider);
        const contextLength =
          typeof m.context_length === 'number'
            ? m.context_length
            : typeof topProvider.context_length === 'number'
              ? topProvider.context_length
              : 0;
        const name = typeof m.name === 'string' && m.name ? m.name : id;
        models.push({
          id,
          name,
          inputModalities: inputs,
          outputModalities: outputs.length > 0 ? outputs : ['text'],
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
          supportsReasoning:
            supported.includes('reasoning') || supported.includes('reasoning_effort'),
        });
      }
      // 공개 카탈로그(/v1/models) 쪽 출처 구분·가드와 id 집합을 공유한다.
      if (models.length > 0) {
        modelService.noteSandbaseModels(models.map((model) => model.id));
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listTokenharbor(apiKey: string | null): Promise<CatalogModel[]> {
    // 목록 조회에 인증이 필요하므로 키가 없으면 빈 목록이다.
    if (!apiKey) return [];
    try {
      const res = await this.doFetch(TOKENHARBOR_MODELS_URL, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] } | unknown[];
      const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        // 무료 판정은 ModelService.isFreeTokenharborModel과 공유한다.
        if (!isFreeTokenharborModel(m)) continue;
        const id = typeof m.id === 'string' ? m.id : typeof m.surface === 'string' ? m.surface : '';
        if (!id) continue;
        const arch = asRecord(m.architecture);
        const inputs = dedupe(
          (asStringArray(arch.input_modalities).length
            ? asStringArray(arch.input_modalities)
            : asStringArray(m.inputModalities).length
              ? asStringArray(m.inputModalities)
              : ['text']
          ).map(normalizeModality)
        );
        const outputs = dedupe(
          (asStringArray(arch.output_modalities).length
            ? asStringArray(arch.output_modalities)
            : asStringArray(m.outputModalities)
          ).map(normalizeModality)
        );
        if (outputs.length > 0 && !outputs.includes('text')) continue;
        const supported = asStringArray(m.supported_parameters);
        const topProvider = asRecord(m.top_provider);
        const contextLength =
          typeof m.contextWindow === 'number'
            ? m.contextWindow
            : typeof m.context_length === 'number'
              ? m.context_length
              : typeof topProvider.context_length === 'number'
                ? topProvider.context_length
                : 0;
        const name =
          typeof m.label === 'string' && m.label
            ? m.label
            : typeof m.name === 'string' && m.name
              ? m.name
              : id;
        models.push({
          id,
          name,
          inputModalities: inputs,
          outputModalities: outputs.length > 0 ? outputs : ['text'],
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
          supportsReasoning:
            supported.includes('reasoning') || supported.includes('reasoning_effort'),
        });
      }
      if (models.length > 0) {
        modelService.noteTokenharborModels(models.map((model) => model.id));
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listMoonmath(apiKey: string | null): Promise<CatalogModel[]> {
    // 목록 조회에 인증이 필요하므로 키가 없으면 빈 목록이다.
    if (!apiKey) return [];
    try {
      const res = await this.doFetch(MOONMATH_MODELS_URL, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] } | unknown[];
      const rows = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      const records = rows.map((raw) => asRecord(raw));
      const allIds = new Set<string>();
      for (const m of records) {
        if (typeof m.id === 'string' && m.id) allIds.add(m.id);
      }
      const models: CatalogModel[] = [];
      for (const m of records) {
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        // zro/ 접두 별칭은 원본 id가 함께 있을 때 제외한다.
        if (id.startsWith('zro/') && allIds.has(id.slice('zro/'.length))) continue;
        const arch = asRecord(m.architecture);
        const outputs = dedupe(asStringArray(arch.output_modalities).map(normalizeModality));
        if (outputs.length > 0 && !outputs.includes('text')) continue;
        const supported = asStringArray(m.supported_parameters);
        const topProvider = asRecord(m.top_provider);
        const limit = asRecord(m.limit);
        const contextLength =
          typeof m.context_length === 'number'
            ? m.context_length
            : typeof limit.context === 'number'
              ? limit.context
              : typeof topProvider.context_length === 'number'
                ? topProvider.context_length
                : 0;
        const name = typeof m.name === 'string' && m.name ? m.name : id;
        models.push({
          id,
          name,
          inputModalities: dedupe(
            (asStringArray(arch.input_modalities).length
              ? asStringArray(arch.input_modalities)
              : ['text']
            ).map(normalizeModality)
          ),
          outputModalities: outputs.length > 0 ? outputs : ['text'],
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: supported.includes('tools') || supported.includes('tool_choice'),
          supportsReasoning:
            supported.includes('reasoning') || supported.includes('reasoning_effort'),
        });
      }
      if (models.length > 0) {
        modelService.noteMoonmathModels(models.map((model) => model.id));
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listNaga(apiKey: string | null): Promise<CatalogModel[]> {
    try {
      // 공개 목록이라 키 없이도 조회되지만, 선택한 키를 실으면 계정 기준 목록을 받을 수 있다.
      const res = await this.doFetch(NAGA_MODELS_URL, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        // 무료 채팅 판정은 ModelService.isFreeNagaModel과 공유한다.
        if (!isFreeNagaModel(m)) continue;
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        const arch = asRecord(m.architecture);
        const inputs = dedupe(
          (asStringArray(arch.input_modalities).length
            ? asStringArray(arch.input_modalities)
            : ['text']
          ).map(normalizeModality)
        );
        const outputs = dedupe(asStringArray(arch.output_modalities).map(normalizeModality));
        if (outputs.length > 0 && !outputs.includes('text')) continue;
        const operations = Array.isArray(m.operations) ? m.operations : [];
        const chatOp = operations
          .map((op) => asRecord(op))
          .find((op) => op.operation === 'chat' || op.kind === 'chat');
        const chatParams = asRecord(chatOp?.parameters);
        const paramKeys = Object.keys(chatParams);
        const contextLength =
          typeof asRecord(chatOp?.limits).context_window === 'number'
            ? (asRecord(chatOp?.limits).context_window as number)
            : typeof m.context_length === 'number'
              ? m.context_length
              : 0;
        const name =
          typeof m.display_name === 'string' && m.display_name
            ? m.display_name
            : typeof m.name === 'string' && m.name
              ? m.name
              : id;
        models.push({
          id,
          name,
          inputModalities: inputs,
          outputModalities: outputs.length > 0 ? outputs : ['text'],
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: paramKeys.includes('tools') || paramKeys.includes('tool_choice'),
          supportsReasoning:
            paramKeys.includes('reasoning') || paramKeys.includes('reasoning_effort'),
        });
      }
      if (models.length > 0) {
        modelService.noteNagaModels(models.map((model) => model.id));
      }
      return models;
    } catch {
      return [];
    }
  }

  /**
   * Hugging Face는 ZeroGPU Space(ACE-Music V1 Flash 음악 · Lightricks LTX-2.3 Distilled 영상)를
   * 연동하므로 모델 목록을 네트워크 조회 없이 고정 목록으로 반환한다.
   */
  private listHuggingFaceModels(): CatalogModel[] {
    return [
      {
        id: HUGGINGFACE_MUSIC_MODEL_ID,
        name: 'ACE-Music V1 Flash (음악 생성)',
        inputModalities: ['text'],
        outputModalities: ['music'],
        contextLengthFormatted: `최대 ${HUGGINGFACE_MUSIC_MAX_SECONDS}초 · 기본 ${HUGGINGFACE_MUSIC_DEFAULT_SECONDS}초`,
        speedTokensPerSecond: null,
        supportsTools: false,
        supportsReasoning: false,
        isMusicGenerationModel: true,
      },
      {
        id: HUGGINGFACE_VIDEO_MODEL_ID,
        name: 'LTX-2.3 Distilled 22B (영상·오디오 생성 · 1× 저차감)',
        inputModalities: ['text', 'image'],
        outputModalities: ['video'],
        contextLengthFormatted: `${HUGGINGFACE_VIDEO_MIN_SECONDS}~${HUGGINGFACE_VIDEO_MAX_SECONDS}초(기본 ${HUGGINGFACE_VIDEO_DEFAULT_SECONDS}초) · 768×512 저차감 · 오디오 포함`,
        speedTokensPerSecond: null,
        supportsTools: false,
        supportsReasoning: false,
        isVideoGenerationModel: true,
      },
    ];
  }

  private async listXkiro(apiKey: string | null): Promise<CatalogModel[]> {
    try {
      // 공개 목록이라 키 없이도 조회되지만, 선택한 키를 실으면 계정 기준 목록을 받을 수 있다.
      const res = await this.doFetch(XKIRO_MODELS_URL, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        // 무료 판정은 ModelService.isFreeXkiroModel과 공유한다 (access_tier='free').
        if (!isFreeXkiroModel(m)) continue;
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        const capabilities = asRecord(m.capabilities);
        const reasoningEfforts = asRecord(m.reasoning_efforts);
        const efforts = asStringArray(reasoningEfforts.levels);
        const name =
          typeof m.display_name === 'string' && m.display_name
            ? m.display_name
            : typeof m.name === 'string' && m.name
              ? m.name
              : id;
        models.push({
          id,
          name,
          inputModalities: capabilities.vision === true ? ['text', 'image'] : ['text'],
          outputModalities: ['text'],
          contextLengthFormatted: formatContext(
            typeof m.context_length === 'number' ? m.context_length : 0
          ),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: capabilities.tools === true,
          supportsReasoning: capabilities.reasoning === true,
          supportedEfforts: efforts.length ? efforts : undefined,
          defaultEffort:
            typeof reasoningEfforts.default === 'string' ? reasoningEfforts.default : undefined,
        });
      }
      if (models.length > 0) {
        modelService.noteXkiroModels(models.map((model) => model.id));
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listGemini(apiKey: string | null): Promise<CatalogModel[]> {
    if (!apiKey) return [];
    try {
      const res = await this.doFetch(GEMINI_MODELS_URL, {
        headers: { 'x-goog-api-key': apiKey },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { models?: unknown[] };
      const rows = Array.isArray(json.models) ? json.models : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        const fullName = typeof m.name === 'string' ? m.name : '';
        const id = fullName.replace(/^models\//, '');
        // 무료 쿼터가 있는 텍스트 모델만 노출한다. models.list 전체를 그대로 보여주면
        // 유료 전용(무료 쿼터 0) 모델과 이미지/TTS/Live API 모델이 섞여 선택해도 실패한다.
        if (!GEMINI_FREE_MODEL_ID_SET.has(id)) continue;
        const seed = GEMINI_SEED_BY_ID.get(id);
        const methods = asStringArray(m.supportedGenerationMethods);
        // 음성 전용 모델은 models.list의 지원 메서드 표기가 모델마다 달라 텍스트 판정을 강제하지 않는다.
        if (
          seed?.kind !== 'speech' &&
          seed?.kind !== 'transcription' &&
          !methods.includes('generateContent')
        )
          continue;
        const contextLength = typeof m.inputTokenLimit === 'number' ? m.inputTokenLimit : 0;
        const isSpeech = seed?.kind === 'speech';
        const isTranscription = seed?.kind === 'transcription';
        const name = typeof m.displayName === 'string' && m.displayName ? m.displayName : id;
        models.push({
          id,
          name,
          inputModalities: isTranscription
            ? ['audio']
            : isSpeech
              ? ['text']
              : ['text', 'image', 'audio'],
          outputModalities: isSpeech ? ['speech'] : isTranscription ? ['transcription'] : ['text'],
          contextLengthFormatted: formatContext(contextLength),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: !isSpeech && !isTranscription,
          supportsReasoning: !isSpeech && !isTranscription,
          isSpeechGenerationModel: isSpeech || undefined,
          isTranscriptionModel: isTranscription || undefined,
        });
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listCline(apiKey: string | null): Promise<CatalogModel[]> {
    try {
      // 공개 목록이라 키 없이도 조회되지만, 선택한 키를 실으면 계정 기준 목록을 받을 수 있다.
      const res = await this.doFetch(CLINE_MODELS_URL, {
        headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const liveIds = new Set<string>();
      for (const raw of rows) {
        const id = asRecord(raw).id;
        if (typeof id === 'string' && id) liveIds.add(id);
      }
      const base = {
        // 공개 목록에 모달리티/추론 메타가 없어 텍스트 채팅으로만 노출한다.
        // supportsReasoning=false로 두면 UI가 reasoning_effort를 보내지 않는다.
        inputModalities: ['text'],
        outputModalities: ['text'],
        contextLengthFormatted: null,
        speedTokensPerSecond: null,
        supportsTools: false,
        supportsReasoning: false,
      };
      const models: CatalogModel[] = [];
      // 공개 목록은 OpenRouter 미러라 :free 접미사로 추리면 404 모델이 대거 섞인다.
      // 실제 호출 검증된 allowlist만, 공개 목록에 실재할 때 노출한다.
      for (const model of CLINE_CALLABLE_FREE_MODELS) {
        if (!liveIds.has(model.id)) continue;
        models.push({
          id: model.id,
          name: model.name,
          ...base,
          ...this.benchmarkFields(model.id, model.name),
        });
      }
      return models;
    } catch {
      return [];
    }
  }

  private async listZen(apiKey: string | null): Promise<CatalogModel[]> {
    if (!apiKey || apiKey === 'public') return [];
    try {
      const res = await this.doFetch(ZEN_MODELS_URL, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { data?: unknown[] };
      const rows = Array.isArray(json.data) ? json.data : [];
      const models: CatalogModel[] = [];
      for (const raw of rows) {
        const m = asRecord(raw);
        const id = typeof m.id === 'string' ? m.id : '';
        if (!id) continue;
        if (m.type !== 'chat') continue;
        const modalities = asRecord(m.modalities);
        const outputs = dedupe(asStringArray(modalities.output).map(normalizeModality));
        if (!outputs.includes('text')) continue;
        const cost = asRecord(asRecord(m.cost).text);
        const inputPrice = asRecord(cost.input).price;
        const outputPrice = asRecord(cost.output).price;
        if (!(inputPrice === 0 && outputPrice === 0)) continue;
        const capabilities = asRecord(m.capabilities);
        const reasoning = asRecord(capabilities.reasoning);
        const efforts = asStringArray(reasoning.effort);
        const limit = asRecord(m.limit);
        const name = typeof m.name === 'string' && m.name ? m.name : id;
        models.push({
          id,
          name,
          inputModalities: dedupe(
            (asStringArray(modalities.input).length
              ? asStringArray(modalities.input)
              : ['text']
            ).map(normalizeModality)
          ),
          outputModalities: outputs,
          contextLengthFormatted: formatContext(
            typeof limit.context === 'number' ? limit.context : 0
          ),
          speedTokensPerSecond: null,
          ...this.benchmarkFields(id, name),
          supportsTools: asRecord(capabilities.tools).supported === true,
          supportsReasoning: reasoning.supported === true || efforts.length > 0,
          supportedEfforts: efforts.length ? efforts : undefined,
        });
      }
      return models;
    } catch {
      return [];
    }
  }
}

export const providerModelCatalog = new ProviderModelCatalog();
