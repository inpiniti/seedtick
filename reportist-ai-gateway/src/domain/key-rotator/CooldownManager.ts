// CooldownManager.ts - 인메모리 쿨다운 관리

// 가드레일 거부는 같은 모델/키 조합이 반복되므로, 서로 다른 키가 짧은 시간 안에
// 연달아 거부되면 해당 모델 자체의 정책 문제로 보고 모델 단위로 올려서 차단한다.
const GUARDRAIL_HIT_WINDOW_MS = 60 * 60_000;

export class CooldownManager {
  private readonly map = new Map<string, { expiresAt: number | null; reason: string }>();
  // provider:model → (키 해시 → { 최근 거부 시각, 윈도우 내 거부 횟수 })
  private readonly guardrailHits = new Map<string, Map<string, { at: number; count: number }>>();
  // provider:model → 모델 단위 차단(회로 차단기) 만료 시각. 가드레일/공유 운명 실패 모두 이 맵을 쓴다.
  private readonly modelBlockedUntil = new Map<string, number>();
  // "provider|scope|category" → (키 해시 → { 최근 실패 시각, 윈도우 내 실패 횟수 })
  // scope는 모델 ID 또는 제공사 전체를 뜻하는 '*'. 서로 다른 키가 같은 카테고리로
  // 연달아 실패하면 키별 문제가 아니라 제공사/브리지 공유 운명(workspace·IP·계정 한도)일
  // 가능성이 높으므로, 남은 키 전부를 태우지 않고 모델 회로를 열어 잠시 멈춘다.
  private readonly sharedFailureHits = new Map<
    string,
    Map<string, { at: number; count: number }>
  >();

  private buildKey(provider: string, modelId: string, apiKeyHash: string): string {
    return `${provider}:${modelId}:${apiKeyHash}`;
  }

  /** 인증 실패(401/403) 시 사용 — 모델과 무관하게 해당 제공사의 키 전체를 막는 와일드카드 키. */
  private buildProviderKey(provider: string, apiKeyHash: string): string {
    return `${provider}:*:${apiKeyHash}`;
  }

  private getApiKeyHash(apiKey: string): string {
    return apiKey.slice(-8);
  }

  private isActive(key: string): boolean {
    const state = this.map.get(key);
    if (!state) return false;
    if (state.expiresAt === null) return true;
    if (Date.now() > state.expiresAt) {
      this.map.delete(key);
      return false;
    }
    return true;
  }

  isCoolingDown(provider: string, modelId: string, apiKey: string): boolean {
    const hash = this.getApiKeyHash(apiKey);
    return (
      this.isActive(this.buildKey(provider, modelId, hash)) ||
      this.isActive(this.buildProviderKey(provider, hash))
    );
  }

  setCooldown(
    provider: string,
    modelId: string,
    apiKey: string,
    durationMs: number,
    reason: string
  ): void {
    const key = this.buildKey(provider, modelId, this.getApiKeyHash(apiKey));
    if (reason === 'unknown') {
      // 미확인 오류는 자동 복구하지 않고 고정 차단해 원인 파악이 가능하게 유지
      this.map.set(key, { expiresAt: null, reason });
      return;
    }
    this.map.set(key, { expiresAt: Date.now() + durationMs, reason });
  }

  /** 401/403 — 모델이 바뀌어도 같은 키를 다시 시도하지 않도록 제공사 전체에 적용한다. */
  setProviderKeyCooldown(
    provider: string,
    apiKey: string,
    durationMs: number,
    reason: string
  ): void {
    const key = this.buildProviderKey(provider, this.getApiKeyHash(apiKey));
    if (reason === 'unknown') {
      this.map.set(key, { expiresAt: null, reason });
      return;
    }
    this.map.set(key, { expiresAt: Date.now() + durationMs, reason });
  }

  setModelCooldownAllKeys(
    provider: string,
    modelId: string,
    allKeys: string[],
    durationMs: number,
    reason: string
  ): void {
    for (const key of allKeys) {
      this.setCooldown(provider, modelId, key, durationMs, reason);
    }
  }

  /**
   * 가드레일 거부를 기록하고 윈도우 내 통계를 반환한다.
   * - distinctKeys: 같은 모델에서 거부된 서로 다른 키 수 (모델 단위 차단 판단용)
   * - keyRejections: 같은 키가 반복 거부된 횟수 (키 단위 장기 차단 판단용)
   */
  recordGuardrailRejection(
    provider: string,
    modelId: string,
    apiKey: string
  ): { distinctKeys: number; keyRejections: number } {
    const modelKey = `${provider}:${modelId}`;
    const hash = this.getApiKeyHash(apiKey);
    const now = Date.now();
    let hits = this.guardrailHits.get(modelKey);
    if (!hits) {
      hits = new Map();
      this.guardrailHits.set(modelKey, hits);
    }
    for (const [keyHash, state] of hits) {
      if (now - state.at > GUARDRAIL_HIT_WINDOW_MS) hits.delete(keyHash);
    }
    const keyRejections = (hits.get(hash)?.count ?? 0) + 1;
    hits.set(hash, { at: now, count: keyRejections });
    return { distinctKeys: hits.size, keyRejections };
  }

  /** 모델 단위 차단(회로 차단기) — 모든 키가 해당 모델을 건너뛰도록 표시한다. */
  blockModel(provider: string, modelId: string, durationMs: number): void {
    this.modelBlockedUntil.set(`${provider}:${modelId}`, Date.now() + durationMs);
  }

  /** 모델 단위 가드레일 차단 — 하위 호환 별칭. */
  blockModelForGuardrail(provider: string, modelId: string, durationMs: number): void {
    this.blockModel(provider, modelId, durationMs);
  }

  isModelBlocked(provider: string, modelId: string): boolean {
    const key = `${provider}:${modelId}`;
    const until = this.modelBlockedUntil.get(key);
    if (until === undefined) return false;
    if (Date.now() > until) {
      this.modelBlockedUntil.delete(key);
      return false;
    }
    return true;
  }

  /** 모델 단위 가드레일 차단 여부 — 하위 호환 별칭. */
  isModelGuardrailBlocked(provider: string, modelId: string): boolean {
    return this.isModelBlocked(provider, modelId);
  }

  /**
   * 공유 운명 실패를 기록하고 윈도우 내 통계를 반환한다.
   * - distinctKeys: 같은 scope에서 실패한 서로 다른 키 수 (회로 차단 판단용)
   * - keyFailures: 같은 키가 윈도우 안에 반복 실패한 횟수
   */
  recordSharedFailure(
    provider: string,
    scope: string,
    category: string,
    apiKey: string,
    windowMs: number
  ): { distinctKeys: number; keyFailures: number } {
    const scopeKey = `${provider}|${scope}|${category}`;
    const hash = this.getApiKeyHash(apiKey);
    const now = Date.now();
    let hits = this.sharedFailureHits.get(scopeKey);
    if (!hits) {
      hits = new Map();
      this.sharedFailureHits.set(scopeKey, hits);
    }
    for (const [keyHash, state] of hits) {
      if (now - state.at > windowMs) hits.delete(keyHash);
    }
    const keyFailures = (hits.get(hash)?.count ?? 0) + 1;
    hits.set(hash, { at: now, count: keyFailures });
    return { distinctKeys: hits.size, keyFailures };
  }

  /**
   * 성공 시 해당 모델의 회로 차단과 실패 추적을 모두 풀어 다음 요청이
   * 정상 키를 다시 검증(half-open)하게 한다. 제공사 전체 auth 스코프('*')의
   * 추적도 함께 지우는데, 서로 다른 키가 성공했다는 것은 브리지가 살아 있다는 뜻이기 때문이다.
   */
  clearModelBlock(provider: string, modelId: string): void {
    this.modelBlockedUntil.delete(`${provider}:${modelId}`);
    for (const scopeKey of [...this.sharedFailureHits.keys()]) {
      if (scopeKey.startsWith(`${provider}|${modelId}|`) || scopeKey.startsWith(`${provider}|*|`)) {
        this.sharedFailureHits.delete(scopeKey);
      }
    }
  }

  /** 성공한 키 자체의 쿨다운(모델 스코프 + 제공사 와일드카드)을 즉시 해제한다. */
  clearKeyCooldown(provider: string, modelId: string, apiKey: string): void {
    const hash = this.getApiKeyHash(apiKey);
    this.map.delete(this.buildKey(provider, modelId, hash));
    this.map.delete(this.buildProviderKey(provider, hash));
  }

  clear(): void {
    this.map.clear();
    this.guardrailHits.clear();
    this.modelBlockedUntil.clear();
    this.sharedFailureHits.clear();
  }

  // 디버그용
  getMap(): Map<string, { expiresAt: number | null; reason: string }> {
    const now = Date.now();
    for (const [key, state] of this.map.entries()) {
      if (state.expiresAt !== null && state.expiresAt <= now) {
        this.map.delete(key);
      }
    }
    return this.map;
  }
}
