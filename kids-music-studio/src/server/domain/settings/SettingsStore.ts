// 화면(설정 모달)에서 입력한 게이트웨이 설정을 로컬 data/settings.json에 저장한다.
// 우선순위: 화면에서 저장한 값 > .env 값. 시크릿은 서버 파일에만 저장되고 git에는 올라가지 않는다(data/는 gitignore).

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerEnv } from '../../config/env.ts';

export interface StoredSettings {
  gatewayUrl?: string;
  gatewaySecret?: string;
}

export interface EffectiveGatewayConfig {
  baseUrl: string;
  secret: string;
  /** 시크릿 출처: 화면 저장 / 환경변수 / 없음 */
  secretSource: 'settings' | 'env' | 'none';
  /** URL 출처 */
  urlSource: 'settings' | 'env';
}

export interface PublicSettings {
  gatewayUrl: string;
  urlSource: 'settings' | 'env';
  secretConfigured: boolean;
  secretSource: 'settings' | 'env' | 'none';
  /** 마스킹된 시크릿(끝 4자리만) — 전체 값은 절대 내려보내지 않는다 */
  secretMasked: string;
}

export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 4) return '••••';
  return `••••••••${secret.slice(-4)}`;
}

export class SettingsStore {
  private readonly filePath: string;

  constructor(dataDir: string) {
    this.filePath = join(dataDir, 'settings.json');
    mkdirSync(dataDir, { recursive: true });
  }

  load(): StoredSettings {
    if (!existsSync(this.filePath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const record = parsed as Record<string, unknown>;
      const settings: StoredSettings = {};
      if (typeof record.gatewayUrl === 'string' && record.gatewayUrl.trim()) {
        settings.gatewayUrl = record.gatewayUrl.trim();
      }
      if (typeof record.gatewaySecret === 'string' && record.gatewaySecret.trim()) {
        settings.gatewaySecret = record.gatewaySecret.trim();
      }
      return settings;
    } catch {
      return {};
    }
  }

  private save(settings: StoredSettings): void {
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
    renameSync(tmp, this.filePath);
  }

  update(patch: { gatewayUrl?: string | null; gatewaySecret?: string | null }): StoredSettings {
    const next: StoredSettings = { ...this.load() };
    if (patch.gatewayUrl === null) {
      delete next.gatewayUrl;
    } else if (typeof patch.gatewayUrl === 'string') {
      const trimmed = patch.gatewayUrl.trim();
      if (trimmed) next.gatewayUrl = trimmed.replace(/\/+$/, '');
    }
    if (patch.gatewaySecret === null) {
      delete next.gatewaySecret;
    } else if (typeof patch.gatewaySecret === 'string') {
      const trimmed = patch.gatewaySecret.trim();
      if (trimmed) next.gatewaySecret = trimmed;
    }
    this.save(next);
    return next;
  }

  /** .env 값과 화면 저장 값을 합쳐 실제로 사용할 게이트웨이 설정을 돌려준다. */
  resolve(env: ServerEnv): EffectiveGatewayConfig {
    const stored = this.load();
    const secret = stored.gatewaySecret || env.gatewaySecret;
    const secretSource: EffectiveGatewayConfig['secretSource'] = stored.gatewaySecret
      ? 'settings'
      : env.gatewaySecret
        ? 'env'
        : 'none';
    const baseUrl = (stored.gatewayUrl || env.gatewayUrl).replace(/\/+$/, '');
    const urlSource: EffectiveGatewayConfig['urlSource'] = stored.gatewayUrl ? 'settings' : 'env';
    return { baseUrl, secret, secretSource, urlSource };
  }

  toPublic(env: ServerEnv): PublicSettings {
    const effective = this.resolve(env);
    return {
      gatewayUrl: effective.baseUrl,
      urlSource: effective.urlSource,
      secretConfigured: Boolean(effective.secret),
      secretSource: effective.secretSource,
      secretMasked: maskSecret(effective.secret),
    };
  }
}
