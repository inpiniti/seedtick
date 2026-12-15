// KeyRotator.ts - 핵심 도메인 로직: FIFO 순환 큐 기반 키 로테이션 및 동시성(In-Flight) 관리

import type { ApiKeyPool, LLMProvider } from '../types.ts';

export class KeyRotator {
  /** 중단된 요청의 release 누수를 막기 위한 키 사용 리스 TTL. */
  private static readonly LEASE_TTL_MS = 30_000;
  private readonly initialPools: Map<LLMProvider, string[]>;
  private readonly queues: Map<LLMProvider, string[]>;
  private readonly activeCounts = new Map<string, number>();
  private readonly leases = new Map<string, number[]>();

  constructor(keyPools: ApiKeyPool[]) {
    this.initialPools = new Map(keyPools.map((p) => [p.provider, [...p.keys]]));
    this.queues = new Map(keyPools.map((p) => [p.provider, [...p.keys]]));
  }

  private buildKey(provider: LLMProvider, apiKey: string): string {
    return `${provider}:${apiKey}`;
  }

  /** TTL이 만료된 리스를 정리해 active 카운트를 실제 사용 중인 요청 수로 되돌린다. */
  private pruneLeases(key: string): void {
    const list = this.leases.get(key);
    if (!list || list.length === 0) return;
    const now = Date.now();
    const alive = list.filter((ts) => now - ts < KeyRotator.LEASE_TTL_MS);
    if (alive.length === list.length) return;
    if (alive.length === 0) {
      this.leases.delete(key);
      this.activeCounts.delete(key);
    } else {
      this.leases.set(key, alive);
      this.activeCounts.set(key, alive.length);
    }
  }

  /**
   * 해당 키의 사용 시작을 기록 (동시 요청 카운트 증가 및 큐 순환)
   */
  acquireKey(provider: LLMProvider, apiKey: string): void {
    const key = this.buildKey(provider, apiKey);
    this.pruneLeases(key);
    const list = this.leases.get(key) ?? [];
    list.push(Date.now());
    this.leases.set(key, list);
    this.activeCounts.set(key, list.length);

    // 사용 시작 시점에도 큐의 맨 뒤로 이동시켜 다음 요청이 다음 유휴 키를 우선 선택하도록 순환
    this.moveToBack(provider, apiKey);
  }

  /**
   * 해당 키의 사용 완료를 기록 (다 쓰면 큐의 맨 마지막에 집어넣음)
   */
  releaseKey(provider: LLMProvider, apiKey: string): void {
    const key = this.buildKey(provider, apiKey);
    this.pruneLeases(key);
    const list = this.leases.get(key) ?? [];
    if (list.length > 0) list.pop();
    if (list.length === 0) {
      this.leases.delete(key);
      this.activeCounts.delete(key);
    } else {
      this.leases.set(key, list);
      this.activeCounts.set(key, list.length);
    }

    // 다 썼을 때도 큐의 맨 마지막으로 재배치 (FIFO 순환 큐)
    this.moveToBack(provider, apiKey);
  }

  private moveToBack(provider: LLMProvider, apiKey: string): void {
    const queue = this.queues.get(provider);
    if (!queue || queue.length <= 1) return;
    const idx = queue.indexOf(apiKey);
    if (idx !== -1) {
      queue.splice(idx, 1);
      queue.push(apiKey);
    }
  }

  /**
   * 해당 키의 현재 활성(처리 중) 요청 수 반환
   */
  getActiveCount(provider: LLMProvider, apiKey: string): number {
    const key = this.buildKey(provider, apiKey);
    this.pruneLeases(key);
    return this.activeCounts.get(key) ?? 0;
  }

  /**
   * 제공사의 키 목록을 FIFO 순환 큐 상태 및 동시성에 따라 정렬하여 반환:
   * 1순위: 현재 사용 중이지 않은(active === 0) 키 (큐 앞쪽 키 우선)
   * 2순위: 사용 중인 키 중 활성 요청 수가 적은 순
   * 3순위: 동률 시 큐의 현재 순서 우선 (순환 순서 보장)
   */
  getKeysForProvider(provider: LLMProvider): string[] {
    const queue = this.queues.get(provider) ?? [];
    if (queue.length === 0) return [];

    const keyWithMeta = queue.map((key, queueIndex) => ({
      key,
      queueIndex,
      active: this.getActiveCount(provider, key),
    }));

    keyWithMeta.sort((a, b) => {
      // 1. 미사용 키(active == 0) 최우선
      if (a.active === 0 && b.active > 0) return -1;
      if (a.active > 0 && b.active === 0) return 1;

      // 2. 둘 다 사용 중이면 active가 적은 순
      if (a.active !== b.active) {
        return a.active - b.active;
      }

      // 3. active가 같으면 현재 큐에서의 순서 (앞쪽 큐 우선)
      return a.queueIndex - b.queueIndex;
    });

    return keyWithMeta.map((item) => item.key);
  }

  hasKeys(provider: LLMProvider): boolean {
    const keys = this.queues.get(provider);
    return keys !== undefined && keys.length > 0;
  }

  /**
   * Supabase에서 키 목록이 바뀌었을 때 큐를 교체한다.
   * 살아남은 키의 기존 순환 순서는 유지하고, 새로 들어온 키는 뒤에 붙인다.
   */
  setKeys(provider: LLMProvider, keys: string[]): void {
    const previous = this.queues.get(provider) ?? [];
    const survivors = previous.filter((key) => keys.includes(key));
    const added = keys.filter((key) => !previous.includes(key));
    this.initialPools.set(provider, [...keys]);
    this.queues.set(provider, [...survivors, ...added]);

    const removed = previous.filter((key) => !keys.includes(key));
    for (const apiKey of removed) {
      const leaseKey = this.buildKey(provider, apiKey);
      this.leases.delete(leaseKey);
      this.activeCounts.delete(leaseKey);
    }
  }

  getAllProviders(): LLMProvider[] {
    return Array.from(this.queues.keys());
  }

  /**
   * 디버그 및 모니터링용 키 상태 조회 (등록된 고정 인덱스 순서 유지)
   */
  getKeyStates(
    provider: LLMProvider
  ): Array<{ index: number; apiKeyHash: string; active: number }> {
    const originalKeys = this.initialPools.get(provider) ?? [];
    return originalKeys.map((key, index) => ({
      index: index + 1,
      apiKeyHash: key.slice(-8),
      active: this.getActiveCount(provider, key),
    }));
  }
}
