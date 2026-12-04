// toss/authManager.ts - 토스증권 OAuth2 단일 토큰 관리자 (20h 선제 갱신 + 401 단일 락)

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const PROACTIVE_REFRESH_MS = 20 * 60 * 60 * 1000;

export interface TokenCacheData {
  accessToken: string;
  expiresInSec: number;
  issuedAtMs: number;
  accountSeq?: string;
}

export interface AuthManagerOptions {
  clientId: string;
  clientSecret: string;
  initialToken?: string;
  accountSeq?: string;
  restUrl?: string;
  cacheFilePath?: string | null;
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
}

export class TossAuthManager {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly restUrl: string;
  private readonly cacheFilePath: string | null;
  private readonly fetchImpl: typeof fetch;
  private readonly nowMs: () => number;

  private accessToken: string;
  private accountSeq: string;
  private issuedAtMs: number;
  private expiresInSec: number;
  private refreshPromise: Promise<string> | null = null;

  constructor(options: AuthManagerOptions) {
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.restUrl = (options.restUrl ?? 'https://openapi.tossinvest.com').replace(/\/+$/, '');
    this.cacheFilePath =
      options.cacheFilePath === undefined ? 'data/.toss_token_cache.json' : options.cacheFilePath;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.accessToken = options.initialToken ?? '';
    this.accountSeq = options.accountSeq || '1';
    this.issuedAtMs = this.accessToken ? this.nowMs() : 0;
    this.expiresInSec = 86400;

    if (!this.accessToken && this.cacheFilePath) {
      this.loadFromCache();
    }
  }

  private loadFromCache(): void {
    if (!this.cacheFilePath) return;
    try {
      const raw = readFileSync(this.cacheFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<TokenCacheData>;
      if (typeof parsed.accessToken === 'string' && parsed.accessToken) {
        this.accessToken = parsed.accessToken;
        this.issuedAtMs = typeof parsed.issuedAtMs === 'number' ? parsed.issuedAtMs : 0;
        this.expiresInSec = typeof parsed.expiresInSec === 'number' ? parsed.expiresInSec : 86400;
        if (typeof parsed.accountSeq === 'string' && parsed.accountSeq) {
          this.accountSeq = parsed.accountSeq;
        }
      }
    } catch {
      // 캐시 파일이 아직 없거나 손상된 경우 무시하고 신규 발급으로 진행
    }
  }

  private saveToCache(): void {
    if (!this.cacheFilePath || !this.accessToken) return;
    try {
      mkdirSync(dirname(this.cacheFilePath), { recursive: true });
      const payload: TokenCacheData = {
        accessToken: this.accessToken,
        expiresInSec: this.expiresInSec,
        issuedAtMs: this.issuedAtMs,
        accountSeq: this.accountSeq,
      };
      writeFileSync(this.cacheFilePath, JSON.stringify(payload, null, 2), 'utf-8');
    } catch (error) {
      console.warn('[TossAuth] 토큰 캐시 저장 실패:', error);
    }
  }

  getAccountSeq(): string {
    return this.accountSeq;
  }

  getTokenExpiryRemainingSec(): number | null {
    if (!this.accessToken || this.issuedAtMs <= 0) return null;
    const elapsedSec = (this.nowMs() - this.issuedAtMs) / 1000;
    return Math.max(0, Math.round(this.expiresInSec - elapsedSec));
  }

  hasCredentials(): boolean {
    return Boolean(this.clientId && this.clientSecret);
  }

  isTokenExpiringSoon(): boolean {
    if (!this.accessToken) return true;
    if (this.issuedAtMs <= 0) return false;
    return this.nowMs() - this.issuedAtMs >= PROACTIVE_REFRESH_MS;
  }

  async getAccessToken(): Promise<string> {
    if (this.accessToken && !this.isTokenExpiringSoon()) {
      return this.accessToken;
    }
    if (this.hasCredentials()) {
      return this.refreshAccessToken();
    }
    if (this.accessToken) {
      return this.accessToken;
    }
    throw new Error(
      'TOSS_CLIENT_ID / TOSS_CLIENT_SECRET 또는 TOSS_ACCESS_TOKEN 설정이 필요합니다.'
    );
  }

  async refreshAccessToken(): Promise<string> {
    if (this.refreshPromise) {
      return this.refreshPromise;
    }
    this.refreshPromise = this.issueTokenInternal().finally(() => {
      this.refreshPromise = null;
    });
    return this.refreshPromise;
  }

  private async issueTokenInternal(): Promise<string> {
    if (!this.hasCredentials()) {
      throw new Error('토스 OAuth 클라이언트 자격증명이 비어 있어 토큰을 재발급할 수 없습니다.');
    }

    const body = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: this.clientId,
      client_secret: this.clientSecret,
    });

    const response = await this.fetchImpl(`${this.restUrl}/oauth2/token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`토스 OAuth 토큰 발급 실패 (HTTP ${response.status}): ${text}`);
    }

    const payload = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
    };
    const token = payload.access_token?.trim() ?? '';
    if (!token) {
      throw new Error('토스 OAuth 응답에 access_token이 없습니다.');
    }

    this.accessToken = token;
    this.issuedAtMs = this.nowMs();
    this.expiresInSec =
      typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 86400;
    this.saveToCache();
    console.info(`[TossAuth] 토스 액세스 토큰 발급 완료 (expires_in=${this.expiresInSec}s)`);
    return token;
  }
}
