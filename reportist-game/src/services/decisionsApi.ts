// services/decisionsApi.ts - Gateway Decisions API 호출 및 Seedtick Auth 연동

import type { DecisionModelId, DecisionsApiResponse } from '../types/game.ts';

export const DEFAULT_GATEWAY_URL = 'https://younginpiniti-ai-gateway.hf.space';
export const DEFAULT_AUTH_SERVICE_URL = 'https://auth-lilac-sigma.vercel.app';
export const DEFAULT_GATEWAY_SECRET =
  (import.meta.env.VITE_GATEWAY_SECRET as string | undefined)?.trim() || '';

export const AUTH_SERVICE_URL = (
  (import.meta.env.VITE_AUTH_SERVICE_URL as string | undefined)?.trim() || DEFAULT_AUTH_SERVICE_URL
).replace(/\/+$/, '');

const STORAGE_KEY_GATEWAY_CONFIG = 'reportist_game_gateway_config';
const STORAGE_KEY_AUTH_TOKEN = 'reportist_game_auth_token';
const OAUTH_STATE_STORAGE_KEY = 'reportist_game_oauth_state';

export interface GatewayConfig {
  baseUrl: string;
  gatewaySecret: string;
}

export interface AuthTokenInfo {
  sub: string;
  exp: number;
}

function decodeBase64UrlUtf8(segment: string): string {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function parseAuthToken(token: string | null | undefined): AuthTokenInfo | null {
  if (!token) return null;
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) return null;
  try {
    const parsed: unknown = JSON.parse(decodeBase64UrlUtf8(parts[1]));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.iss !== 'seedtick-auth' || record.ver !== 1) return null;
    if (typeof record.sub !== 'string' || !record.sub.trim()) return null;
    if (typeof record.exp !== 'number' || !Number.isFinite(record.exp)) return null;
    if (record.exp <= Math.floor(Date.now() / 1000)) return null;
    return { sub: record.sub.trim(), exp: record.exp };
  } catch {
    return null;
  }
}

export function getAuthToken(): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = localStorage.getItem(STORAGE_KEY_AUTH_TOKEN);
    if (!raw) return null;
    if (!parseAuthToken(raw)) {
      localStorage.removeItem(STORAGE_KEY_AUTH_TOKEN);
      return null;
    }
    return raw;
  } catch {
    return null;
  }
}

export function getAuthTokenInfo(): AuthTokenInfo | null {
  return parseAuthToken(getAuthToken());
}

export function saveAuthToken(token: string): boolean {
  if (!parseAuthToken(token)) return false;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(STORAGE_KEY_AUTH_TOKEN, token.trim());
      return true;
    }
  } catch {
    // 저장소 제한 환경은 무시
  }
  return false;
}

export function clearAuthToken(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.removeItem(STORAGE_KEY_AUTH_TOKEN);
    }
  } catch {
    // 저장소 제한 환경은 무시
  }
}

export function currentOAuthRedirectUri(): string {
  const url = new URL(window.location.href);
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  url.hash = '';
  return url.toString();
}

export function buildAuthRedirectUrl(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const state = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  try {
    sessionStorage.setItem(OAUTH_STATE_STORAGE_KEY, state);
  } catch {
    // 저장소 제한 환경은 무시
  }
  return `${AUTH_SERVICE_URL}/login?redirect_uri=${encodeURIComponent(currentOAuthRedirectUri())}&state=${encodeURIComponent(state)}`;
}

export async function consumeOAuthCallbackIfPresent(): Promise<void> {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  const code = url.searchParams.get('code')?.trim() ?? '';
  const state = url.searchParams.get('state')?.trim() ?? '';
  if (!code) return;

  const redirectUri = currentOAuthRedirectUri();
  url.searchParams.delete('code');
  url.searchParams.delete('state');
  try {
    window.history.replaceState(null, '', url.toString());
  } catch {
    // 무시
  }

  let expectedState: string | null = null;
  try {
    expectedState = sessionStorage.getItem(OAUTH_STATE_STORAGE_KEY);
    sessionStorage.removeItem(OAUTH_STATE_STORAGE_KEY);
  } catch {
    expectedState = null;
  }
  if (expectedState && state !== expectedState) return;

  try {
    const res = await fetch(`${AUTH_SERVICE_URL}/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, redirectUri }),
    });
    const data = (await res.json().catch(() => null)) as { token?: unknown } | null;
    if (res.ok && typeof data?.token === 'string') {
      saveAuthToken(data.token);
    }
  } catch {
    // 네트워크 실패 시 설정 모달에서 다시 로그인할 수 있다.
  }
}

export function loadGatewayConfig(): GatewayConfig {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = localStorage.getItem(STORAGE_KEY_GATEWAY_CONFIG);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<GatewayConfig>;
        return {
          baseUrl: parsed.baseUrl?.trim() || DEFAULT_GATEWAY_URL,
          gatewaySecret: parsed.gatewaySecret?.trim() || DEFAULT_GATEWAY_SECRET,
        };
      }
    }
  } catch (e) {
    console.error('Failed to load gateway config:', e);
  }
  return {
    baseUrl: DEFAULT_GATEWAY_URL,
    gatewaySecret: DEFAULT_GATEWAY_SECRET,
  };
}

export function saveGatewayConfig(config: GatewayConfig): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      localStorage.setItem(STORAGE_KEY_GATEWAY_CONFIG, JSON.stringify(config));
    }
  } catch (e) {
    console.error('Failed to save gateway config:', e);
  }
}

export interface DecisionQueryState {
  obstacleId?: number;
  dinoY: number;
  speed: number;
  distance: number;
  obstacleType: string;
  obstacleWidth: number;
  obstacleHeight: number;
  obstacleY?: number;
}

export interface DecisionQueryResult {
  choice: 'JUMP' | 'RUN';
  confidence: number;
  probabilities: {
    JUMP: number;
    RUN: number;
  };
  collisionThreat: number; // 0 ~ 100
  clearanceRate: number; // 0 ~ 100
  latencyMs: number;
  model: string;
}

/**
 * OpenRouter Inception Mercury Decide 규격으로 다차원 의사결정 요청
 */
export async function queryDecision(
  modelId: DecisionModelId,
  state: DecisionQueryState,
  config?: GatewayConfig
): Promise<DecisionQueryResult> {
  const cfg = config || loadGatewayConfig();
  const bearer = getAuthToken() || cfg.gatewaySecret;
  const startTime = performance.now();

  const isBird = state.obstacleType === 'pterodactyl';
  const isHighBird = isBird && (state.obstacleY ?? 175) < 160;

  let obstacleDesc = '';
  if (isHighBird) {
    obstacleDesc = `high-flying pterodactyl (bird flying overhead at height ${state.obstacleHeight}px). Dinosaur can safely run under it.`;
  } else if (isBird) {
    obstacleDesc = `low-flying pterodactyl (bird flying close to ground). Dinosaur must jump over it.`;
  } else {
    obstacleDesc = `ground obstacle (${state.obstacleType}, width ${state.obstacleWidth}px, height ${state.obstacleHeight}px) directly on the running path.`;
  }

  const stateDescription =
    `Chrome Dinosaur Game: Dinosaur is running on ground at speed ${state.speed.toFixed(1)} px/frame. ` +
    `Upcoming obstacle is ${obstacleDesc} approaching at distance ${state.distance.toFixed(0)}px ahead.`;

  const payload = {
    model: modelId,
    state: stateDescription,
    questions: {
      action: {
        type: 'choice',
        instructions:
          'Determine the required evasive maneuver to safely overcome this upcoming obstacle.',
        criteria: {
          JUMP: 'The obstacle is a ground obstacle or low-flying obstacle that must be jumped over to avoid collision.',
          RUN: 'The obstacle is flying high overhead and dinosaur can safely stay running on the ground without jumping.',
        },
      },
      collision_risk: {
        type: 'choice',
        instructions: `Evaluate collision threat level given obstacle distance of ${state.distance.toFixed(0)}px.`,
        criteria: {
          HIGH: 'Collision threat is immediate or imminent.',
          MODERATE: 'Obstacle approaching within intermediate caution zone.',
          LOW: 'Obstacle is distant with minimal immediate hazard.',
        },
      },
      clearance_rate: {
        type: 'choice',
        instructions: 'Predict clearance confidence for safely evading this obstacle.',
        criteria: {
          HIGH_CONFIDENCE: 'High margin of clearance with standard maneuver.',
          UNCERTAIN: 'Tight maneuver window requiring precise execution.',
        },
      },
    },
  };

  const endpoint = `${cfg.baseUrl.replace(/\/+$/, '')}/v1/decisions`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'HTTP-Referer': 'https://game.reportist.kr',
    'X-Title': 'Reportist Game',
  };
  if (bearer) {
    headers.Authorization = `Bearer ${bearer}`;
  }

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    const latencyMs = Math.round(performance.now() - startTime);

    if (!response.ok) {
      const errText = await response.text();
      console.warn(`[DecisionsAPI] HTTP ${response.status}: ${errText}`);
      throw new Error(`Gateway returned HTTP ${response.status}`);
    }

    const data = (await response.json()) as DecisionsApiResponse;

    if (data.error) {
      throw new Error(data.error.message);
    }

    // 1. 행동 결정
    const action = data.answers?.action;
    const choice = action?.choice === 'JUMP' ? 'JUMP' : 'RUN';
    const probs = action?.probabilities || {
      JUMP: choice === 'JUMP' ? 0.95 : 0.05,
      RUN: choice === 'RUN' ? 0.95 : 0.05,
    };
    const confidence =
      action?.confidence !== undefined && action.confidence > 0
        ? action.confidence
        : Math.abs((probs.JUMP ?? 0.5) - (probs.RUN ?? 0.5));

    // 2. 충돌 위협도 (0 ~ 100)
    const riskProbs = data.answers?.collision_risk?.probabilities || {};
    const pHigh = riskProbs.HIGH ?? (state.distance < 200 ? 0.7 : 0.1);
    const pMod = riskProbs.MODERATE ?? (state.distance < 350 ? 0.6 : 0.2);
    const threatScore = Math.round(pHigh * 100 + pMod * 50);
    const collisionThreat = Math.max(15, Math.min(98, threatScore));

    // 3. 통과 신뢰율 (0 ~ 100)
    const clearProbs = data.answers?.clearance_rate?.probabilities || {};
    const pClear = clearProbs.HIGH_CONFIDENCE ?? 0.85;
    const clearanceRate = Math.round(pClear * 100);

    return {
      choice,
      confidence,
      probabilities: {
        JUMP: probs.JUMP ?? (choice === 'JUMP' ? 0.95 : 0.05),
        RUN: probs.RUN ?? (choice === 'RUN' ? 0.95 : 0.05),
      },
      collisionThreat,
      clearanceRate,
      latencyMs,
      model: data.model || modelId,
    };
  } catch (err: unknown) {
    const latencyMs = Math.round(performance.now() - startTime);
    console.error('[DecisionsAPI] Decision query failed:', err);

    // 폴백 로직: 네트워크 에러 시 안전하게 휴리스틱 반응
    const isClose = state.distance < 160 && state.distance > 20;
    const distRatio = Math.max(0, Math.min(1, 1 - state.distance / 500));
    return {
      choice: isClose ? 'JUMP' : 'RUN',
      confidence: 0.65 + Math.random() * 0.2,
      probabilities: {
        JUMP: isClose ? 0.82 : 0.18,
        RUN: isClose ? 0.18 : 0.82,
      },
      collisionThreat: Math.round(distRatio * 75 + 15),
      clearanceRate: Math.round(75 + Math.random() * 15),
      latencyMs,
      model: `${modelId} (Local Reflex)`,
    };
  }
}
