// IntelligenceIndex.ts - Artificial Analysis 지능 지표 매칭
//
// 성능(intelligenceIndex) 원천은 Artificial Analysis다. 게이트웨이는 AA 사이트를
// 스크레이핑하지 않고, OpenRouter 카탈로그가 제공하는
// benchmarks.artificial_analysis 피드(AA 지표)를 전 행(유료 포함)에서 인덱싱한다.
// 무료 변형 행(:free / -free)에는 지표가 비어 있는 경우가 많아, 유료 쌍둥이 행이나
// 다른 제공사 표기(OpenCode/Gemini 직통 등)의 같은 모델에서 순수 모델명 기준으로 찾는다.

export interface IntelligenceBenchmark {
  intelligenceIndex: number;
  codingIndex: number | null;
  agenticIndex: number | null;
}

export interface BenchmarkSourceEntry {
  id: string;
  name: string;
  intelligenceIndex?: number | null;
  codingIndex?: number | null;
  agenticIndex?: number | null;
}

function normalizeCore(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .replace(/-+$/, '')
    .replace(/-{2,}/g, '-');
}

function stripFreeSuffix(core: string): string {
  return core.endsWith('-free') ? core.slice(0, -'-free'.length) : core;
}

/**
 * 모델 ID에서 순수 모델명 코어만 추출한다.
 * 예: 'upstage/solar-mini-4-5-free' -> 'solar-mini-4-5',
 *     'nvidia/nemotron-3.5-lightning:free' -> 'nemotron-3-5-lightning',
 *     'opencode/muse-ember-1.1-free' -> 'muse-ember-1-1'.
 */
export function modelIdCore(id: string): string {
  const trimmed = id.trim();
  const lastSegment = trimmed.includes('/') ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : trimmed;
  const withoutVariant = lastSegment.split(':')[0] ?? '';
  return stripFreeSuffix(normalizeCore(withoutVariant));
}

/**
 * 표시명에서 순수 모델명 코어를 추출한다.
 * 예: 'Upstage: Solar Mini 4.5 (free)' -> 'solar-mini-4-5',
 *     'Z.ai: GLM 5.3 (free)' -> 'glm-5-3',
 *     'Muse Ember 1.1 Free' -> 'muse-ember-1-1'.
 */
export function modelNameCore(name: string): string {
  let text = name.trim();
  const colon = text.indexOf(':');
  if (colon > 0) text = text.slice(colon + 1);
  text = text.replace(/\([^)]*\)/g, ' ').replace(/\bfree\b/gi, ' ');
  return stripFreeSuffix(normalizeCore(text));
}

/** OpenRouter 행의 benchmarks.artificial_analysis 객체를 지표로 변환한다. 없으면 null. */
export function benchmarkFromPayload(benchmarks: unknown): IntelligenceBenchmark | null {
  if (typeof benchmarks !== 'object' || benchmarks === null || Array.isArray(benchmarks))
    return null;
  const aa = (benchmarks as Record<string, unknown>).artificial_analysis;
  if (typeof aa !== 'object' || aa === null || Array.isArray(aa)) return null;
  const record = aa as Record<string, unknown>;
  const intelligence = record.intelligence_index;
  if (typeof intelligence !== 'number' || !Number.isFinite(intelligence)) return null;
  const num = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;
  return {
    intelligenceIndex: intelligence,
    codingIndex: num(record.coding_index),
    agenticIndex: num(record.agentic_index),
  };
}

/**
 * 지표가 있는 엔트리들을 ID 코어와 이름 코어 양쪽 키로 인덱싱한다.
 * 같은 키가 겹치면 먼저 넣은 엔트리를 유지한다 (OpenRouter 행 순서 기준).
 */
export function buildIntelligenceIndex(
  entries: Iterable<BenchmarkSourceEntry>
): Map<string, IntelligenceBenchmark> {
  const index = new Map<string, IntelligenceBenchmark>();
  for (const entry of entries) {
    if (typeof entry.intelligenceIndex !== 'number' || !Number.isFinite(entry.intelligenceIndex)) {
      continue;
    }
    const benchmark: IntelligenceBenchmark = {
      intelligenceIndex: entry.intelligenceIndex,
      codingIndex: entry.codingIndex ?? null,
      agenticIndex: entry.agenticIndex ?? null,
    };
    for (const key of [modelIdCore(entry.id), modelNameCore(entry.name)]) {
      if (key && !index.has(key)) index.set(key, benchmark);
    }
  }
  return index;
}

/** ID 코어 → 이름 코어 순으로 지표를 찾는다. 정확한 코어 일치만 인정한다. */
export function lookupIntelligence(
  index: Map<string, IntelligenceBenchmark>,
  modelId: string,
  modelName: string
): IntelligenceBenchmark | null {
  for (const key of [modelIdCore(modelId), modelNameCore(modelName)]) {
    if (!key) continue;
    const hit = index.get(key);
    if (hit) return hit;
  }
  return null;
}
