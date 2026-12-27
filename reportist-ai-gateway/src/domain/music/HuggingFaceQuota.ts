// HuggingFaceQuota.ts - Hugging Face ZeroGPU 쿼터 조회 클라이언트 및 TTL 캐시
//
// 공식 Hugging Face Hub 엔드포인트(`huggingface_hub`의 `get_zero_gpu_quota()`와 동일):
//   GET https://huggingface.co/api/spaces/zero-gpu/quota
//   Authorization: Bearer <HF_TOKEN>
//   → { base: number, current: number, resetsAt: string | null, overquotaUsed: number }
//
// 단위: GPU-초 (무료 계정 기본 300초=5분, PRO 2400초=40분 등).
// ACE-Music Space는 @spaces.GPU(size="xlarge")를 쓰므로 실행 시간의 2배 속도로 차감된다.

export const HUGGINGFACE_ZEROGPU_QUOTA_URL = 'https://huggingface.co/api/spaces/zero-gpu/quota';
export const DEFAULT_ZEROGPU_QUOTA_TTL_MS = 30_000;
const DEFAULT_FAILURE_TTL_MS = 5_000;
const DEFAULT_QUOTA_TIMEOUT_MS = 5_000;
/** 무료 계정의 기본 일일 할당량(5분 = 300초). 이 이하이며 유료 초과 사용이 없으면 초과 크레딧이 불가하다. */
const FREE_TIER_MAX_BASE_SECONDS = 300;

export interface HuggingFaceZeroGpuQuota {
  /** 일일 기본 할당량 (GPU-초) */
  base: number;
  /** 현재 남은 기본 쿼터 (GPU-초) */
  remaining: number;
  /** 오늘 사용한 기본 쿼터 (GPU-초) */
  used: number;
  /** 쿼터 초기화 시각 (ISO 8601, 아직 미사용 시 null) */
  resetsAt: string | null;
  /** 기본 할당량 초과 후 크레딧으로 쓴 GPU-초 */
  overquotaUsed: number;
  /** 조회 시각 (ISO 8601) */
  fetchedAt: string;
}

export type HuggingFaceQuotaResult =
  | { ok: true; quota: HuggingFaceZeroGpuQuota }
  | { ok: false; status: number; error: string };

export interface FetchHuggingFaceQuotaOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  endpoint?: string;
}

export interface CachedQuotaOptions extends FetchHuggingFaceQuotaOptions {
  forceRefresh?: boolean;
  ttlMs?: number;
  failureTtlMs?: number;
}

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function readFiniteNonNegative(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

/**
 * Hugging Face `/api/spaces/zero-gpu/quota` JSON 응답을 정규화한다.
 * 공식 필드(`base`, `current`, `resetsAt`, `overquotaUsed`)와 스네이크케이스 별칭을 모두 수용한다.
 */
export function parseZeroGpuQuotaPayload(
  raw: unknown,
  fetchedAt: string = new Date().toISOString()
): HuggingFaceZeroGpuQuota | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const base = readFiniteNonNegative(record.base);
  const rawRemaining =
    readFiniteNonNegative(record.current) ?? readFiniteNonNegative(record.remaining);
  if (base === null || rawRemaining === null) return null;

  const remaining = roundTenth(Math.max(0, rawRemaining));
  const used = roundTenth(Math.max(0, base - remaining));
  const rawReset = record.resetsAt ?? record.resets_at;
  const resetsAt = typeof rawReset === 'string' && rawReset.trim() ? rawReset.trim() : null;
  const rawOver =
    readFiniteNonNegative(record.overquotaUsed) ?? readFiniteNonNegative(record.overquota_used);
  const overquotaUsed = rawOver !== null ? roundTenth(rawOver) : 0;

  return {
    base: roundTenth(base),
    remaining,
    used,
    resetsAt,
    overquotaUsed,
    fetchedAt,
  };
}

/**
 * 음악 생성 직전·직후의 ZeroGPU 쿼터를 비교해 이번 호출에서 실제 소모된 GPU-초를 계산한다.
 * 호출 도중 일일 쿼터가 초기화된 경우(리셋 시각 변경 또는 잔여량 증가)는 잘못된 숫자를 피하기 위해 undefined를 반환한다.
 */
export function computeZeroGpuUsageDelta(
  before: HuggingFaceZeroGpuQuota | null | undefined,
  after: HuggingFaceZeroGpuQuota | null | undefined
): number | undefined {
  if (!before || !after) return undefined;
  if (before.resetsAt && after.resetsAt && before.resetsAt !== after.resetsAt) {
    return undefined;
  }
  if (after.remaining > before.remaining) {
    return undefined;
  }
  const baseDelta = Math.max(0, before.remaining - after.remaining);
  const overDelta = Math.max(0, after.overquotaUsed - before.overquotaUsed);
  return roundTenth(baseDelta + overDelta);
}

/**
 * ACE-Music Space(`app.py`의 `gpu_seconds`)가 요청 시 예약하는 ZeroGPU 시간(초)을 추정한다.
 * 실제 차감은 실행 시간 × 2(xlarge) 기준이지만, 대략적인 예상치 표시에 쓴다.
 */
export function estimateAceMusicReservedGpuSeconds(
  musicSeconds: number,
  withScore = false
): number {
  const safeSeconds = Number.isFinite(musicSeconds) && musicSeconds > 0 ? musicSeconds : 60;
  return Math.min(300, Math.floor(25 + 0.3 * safeSeconds + (withScore ? 40 : 0)));
}

/** 무료 계정의 기본 ZeroGPU 쿼터가 완전히 소진됐는지 판정한다(PRO 등은 유료 크레딧으로 추가 실행 가능). */
export function isFreeTierZeroGpuExhausted(quota: HuggingFaceZeroGpuQuota): boolean {
  return (
    quota.remaining <= 0 && quota.base <= FREE_TIER_MAX_BASE_SECONDS && quota.overquotaUsed === 0
  );
}

/** 요청 로그 상세(detail)에 남길 음악 생성 + GPU 소모량 요약 문구를 만든다. */
export function formatMusicLogDetail(input: {
  requestedSeconds: number;
  actualSeconds?: number;
  gpuUsedSeconds?: number;
  gpuRemainingSeconds?: number;
  gpuBaseSeconds?: number;
  seed?: number;
}): string {
  const parts: string[] = [];
  if (
    typeof input.actualSeconds === 'number' &&
    Number.isFinite(input.actualSeconds) &&
    input.actualSeconds !== input.requestedSeconds
  ) {
    parts.push(`요청 ${input.requestedSeconds}초`, `실제 ${input.actualSeconds}초`);
  } else {
    parts.push(`길이 ${input.actualSeconds ?? input.requestedSeconds}초`);
  }
  if (typeof input.gpuUsedSeconds === 'number' && Number.isFinite(input.gpuUsedSeconds)) {
    parts.push(`GPU ${input.gpuUsedSeconds}초 사용`);
  }
  if (typeof input.gpuRemainingSeconds === 'number' && Number.isFinite(input.gpuRemainingSeconds)) {
    if (typeof input.gpuBaseSeconds === 'number' && Number.isFinite(input.gpuBaseSeconds)) {
      parts.push(`남은 ${input.gpuRemainingSeconds}/${input.gpuBaseSeconds}초`);
    } else {
      parts.push(`남은 ${input.gpuRemainingSeconds}초`);
    }
  }
  if (typeof input.seed === 'number' && Number.isFinite(input.seed)) {
    parts.push(`seed ${input.seed}`);
  }
  return parts.join(' · ');
}

/** 요청 로그 상세(detail)에 남길 영상 생성 + GPU 소모량 요약 문구를 만든다. */
export function formatVideoLogDetail(input: {
  seconds: number;
  width: number;
  height: number;
  mode: 't2v' | 'i2v' | 'loop' | 'flf';
  gpuUsedSeconds?: number;
  gpuRemainingSeconds?: number;
  gpuBaseSeconds?: number;
  seed?: number;
}): string {
  const parts: string[] = [
    `길이 ${input.seconds}초`,
    `${input.width}×${input.height}`,
    input.mode.toUpperCase(),
  ];
  if (typeof input.gpuUsedSeconds === 'number' && Number.isFinite(input.gpuUsedSeconds)) {
    parts.push(`GPU ${input.gpuUsedSeconds}초 사용`);
  }
  if (typeof input.gpuRemainingSeconds === 'number' && Number.isFinite(input.gpuRemainingSeconds)) {
    if (typeof input.gpuBaseSeconds === 'number' && Number.isFinite(input.gpuBaseSeconds)) {
      parts.push(`남은 ${input.gpuRemainingSeconds}/${input.gpuBaseSeconds}초`);
    } else {
      parts.push(`남은 ${input.gpuRemainingSeconds}초`);
    }
  }
  if (typeof input.seed === 'number' && Number.isFinite(input.seed)) {
    parts.push(`seed ${input.seed}`);
  }
  return parts.join(' · ');
}

/** Hugging Face 키 1개의 실시간 ZeroGPU 쿼터를 조회한다. 예외를 던지지 않고 결과 객체를 반환한다. */
export async function fetchHuggingFaceZeroGpuQuota(
  apiKey: string,
  options: FetchHuggingFaceQuotaOptions = {}
): Promise<HuggingFaceQuotaResult> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { ok: false, status: 400, error: 'Hugging Face API 키가 비어 있어요.' };
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const endpoint = options.endpoint ?? HUGGINGFACE_ZEROGPU_QUOTA_URL;
  const timeoutMs = options.timeoutMs ?? DEFAULT_QUOTA_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${trimmed}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text.slice(0, 200);
      try {
        const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
        if (typeof parsed.error === 'string' && parsed.error.trim()) msg = parsed.error.trim();
        else if (typeof parsed.message === 'string' && parsed.message.trim()) {
          msg = parsed.message.trim();
        }
      } catch {
        // 원문 일부를 그대로 쓴다.
      }
      return {
        ok: false,
        status: res.status,
        error:
          res.status === 401 || res.status === 403
            ? `인증에 실패했어요 (HTTP ${res.status}): ${msg || '토큰 권한을 확인해 주세요.'}`
            : `쿼터 조회 실패 (HTTP ${res.status})${msg ? `: ${msg}` : ''}`,
      };
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return {
        ok: false,
        status: 502,
        error: `예상하지 못한 쿼터 응답이에요: ${text.slice(0, 120)}`,
      };
    }

    const quota = parseZeroGpuQuotaPayload(json);
    if (!quota) {
      return {
        ok: false,
        status: 502,
        error: `쿼터 필드를 해석하지 못했어요: ${text.slice(0, 120)}`,
      };
    }
    return { ok: true, quota };
  } catch (error) {
    const isAbort = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 408 : 0,
      error: isAbort
        ? `쿼터 조회 시간이 초과됐어요 (${timeoutMs}ms)`
        : error instanceof Error
          ? error.message
          : 'Network error',
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

interface CacheEntry {
  result: HuggingFaceQuotaResult;
  expiresAt: number;
  fetchedAtMs: number;
}

/** 키별 ZeroGPU 쿼터 조회 결과를 짧은 TTL로 캐시하고 동시 요청을 합친다. */
export class HuggingFaceQuotaCache {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<HuggingFaceQuotaResult>>();

  async get(apiKey: string, options: CachedQuotaOptions = {}): Promise<HuggingFaceQuotaResult> {
    const trimmed = apiKey.trim();
    if (!trimmed) {
      return { ok: false, status: 400, error: 'Hugging Face API 키가 비어 있어요.' };
    }
    const now = Date.now();
    const forceRefresh = options.forceRefresh === true;
    const ttlMs = options.ttlMs ?? DEFAULT_ZEROGPU_QUOTA_TTL_MS;
    const failureTtlMs = options.failureTtlMs ?? DEFAULT_FAILURE_TTL_MS;

    if (!forceRefresh) {
      const cached = this.cache.get(trimmed);
      if (cached && now < cached.expiresAt) {
        return cached.result;
      }
      if (!options.fetchImpl) {
        const pending = this.inFlight.get(trimmed);
        if (pending) return pending;
      }
    }

    const run = fetchHuggingFaceZeroGpuQuota(trimmed, options).then((result) => {
      const doneAt = Date.now();
      this.cache.set(trimmed, {
        result,
        fetchedAtMs: doneAt,
        expiresAt: doneAt + (result.ok ? ttlMs : failureTtlMs),
      });
      return result;
    });

    if (!forceRefresh && !options.fetchImpl) {
      this.inFlight.set(trimmed, run);
      run.finally(() => {
        if (this.inFlight.get(trimmed) === run) {
          this.inFlight.delete(trimmed);
        }
      });
    }
    return run;
  }

  /** 캐시된 성공 쿼터의 경과 시간(ms)을 돌려준다. 없으면 null. */
  getCachedAgeMs(apiKey: string): number | null {
    const entry = this.cache.get(apiKey.trim());
    if (!entry || !entry.result.ok) return null;
    return Math.max(0, Date.now() - entry.fetchedAtMs);
  }

  peek(apiKey: string): HuggingFaceZeroGpuQuota | null {
    const entry = this.cache.get(apiKey.trim());
    if (!entry || !entry.result.ok) return null;
    return entry.result.quota;
  }

  invalidate(apiKey: string): void {
    this.cache.delete(apiKey.trim());
  }

  clear(): void {
    this.cache.clear();
    this.inFlight.clear();
  }
}

export const huggingFaceQuotaCache = new HuggingFaceQuotaCache();
