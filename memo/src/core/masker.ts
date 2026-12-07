// Pre-LLM 로컬 마스커 — 비밀값은 호출 전에 @secret_N으로 치환하고 볼트에만 보관
// 설계 근거: docs/architecture.md 7절, docs/data-model.md 4절. gateway.ts는 이 모듈을 import하지 않는다.

import type { SecretVault } from './schemas.ts';

const DELIMITED = /\|\|([^|\n]{1,200})\|\|/g;
const SENSITIVE_FLAG = /--sensitive(?:[=:\s]+)([^\s,;|]+)/gi;
const API_KEY =
  /\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|AKIA[A-Z0-9]{8,}|github_pat_[A-Za-z0-9_]{10,})\b/g;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const ASSIGNMENT =
  /(\b(?:password|passwd|pwd|pw|token|api[_-]?key|secret)\s*[:=]\s*)("[^"\n]+"|'[^'\n]+'|[^\s,;|]+)/gi;

export interface MaskResult {
  maskedText: string;
  /** '@'를 뺀 별칭 목록 (raw.jsonl secretRefs) */
  secretRefs: string[];
  vault: SecretVault;
  detected: number;
}

class MaskState {
  readonly byValue = new Map<string, string>();

  constructor(
    readonly vault: SecretVault,
    readonly now: string
  ) {
    for (const entry of Object.values(vault.secrets)) this.byValue.set(entry.value, entry.ref);
  }

  refFor(value: string, label: string, before: string): string {
    const existing = this.byValue.get(value);
    if (existing) return existing;
    const ref = `@secret_${String(this.vault.nextSecretSeq).padStart(3, '0')}`;
    this.vault.nextSecretSeq += 1;
    const hint = before.trim().split(/\s+/).at(-1);
    this.vault.secrets[ref.slice(1)] = {
      ref,
      label: hint && hint.length <= 20 ? `${hint} 값` : label,
      value,
      createdAt: this.now,
    };
    this.byValue.set(value, ref);
    return ref;
  }
}

interface PatternOptions {
  groupIndex: number;
  prefixGroup?: number;
  label: string;
}

function applyPattern(
  text: string,
  regex: RegExp,
  state: MaskState,
  options: PatternOptions
): string {
  return text.replace(regex, (match: string, ...args: unknown[]) => {
    const offset = Number(args.at(-2));
    const groups = args.slice(0, -2) as string[];
    const raw = groups[options.groupIndex] ?? match;
    const value = raw.replace(/^["']|["']$/g, '');
    if (!value) return match;
    const before = text.slice(Math.max(0, offset - 24), offset);
    const ref = state.refFor(value, options.label, before);
    const prefix = options.prefixGroup === undefined ? '' : (groups[options.prefixGroup] ?? '');
    return `${prefix}${ref}`;
  });
}

/** 원문을 마스킹하고 볼트를 갱신한다(순수 함수 — 파일 쓰기는 호출자가 수행). */
export function maskSecrets(
  text: string,
  vault: SecretVault,
  now = new Date().toISOString()
): MaskResult {
  const state = new MaskState(structuredClone(vault), now);
  let masked = applyPattern(text, DELIMITED, state, { groupIndex: 0, label: '지정 비밀값' });
  masked = applyPattern(masked, SENSITIVE_FLAG, state, { groupIndex: 0, label: '지정 비밀값' });
  masked = applyPattern(masked, API_KEY, state, { groupIndex: 0, label: 'API 키' });
  masked = applyPattern(masked, JWT, state, { groupIndex: 0, label: 'JWT 토큰' });
  masked = applyPattern(masked, ASSIGNMENT, state, {
    groupIndex: 1,
    prefixGroup: 0,
    label: '비밀번호/토큰',
  });

  const secretRefs = [
    ...new Set(Object.values(state.vault.secrets).map((entry) => entry.ref.slice(1))),
  ].filter((ref) => masked.includes(`@${ref}`));
  return { maskedText: masked, secretRefs, vault: state.vault, detected: secretRefs.length };
}

export function lookupSecret(vault: SecretVault, ref: string): string | null {
  const bare = ref.startsWith('@') ? ref.slice(1) : ref;
  return vault.secrets[bare]?.value ?? null;
}

/** LLM 출력에 원문 비밀값이나 고신뢰 패턴이 섞였는지 검사한다. */
export function containsPlaintextSecret(text: string, vault: SecretVault): boolean {
  for (const entry of Object.values(vault.secrets)) {
    // 짧은 값은 일반 단어와 충돌하므로 최소 6자만 검사한다.
    if (entry.value.length >= 6 && text.includes(entry.value)) return true;
  }
  API_KEY.lastIndex = 0;
  JWT.lastIndex = 0;
  return API_KEY.test(text) || JWT.test(text);
}

/** LLM 출력에 고신뢰 비밀 패턴이 새로 등장했는지 확인한다(볼트 값과 별도). */
export function containsSecretPattern(text: string): boolean {
  API_KEY.lastIndex = 0;
  JWT.lastIndex = 0;
  return API_KEY.test(text) || JWT.test(text);
}

/** 원문에 있던 @secret_N이 출력에서 사라지거나 변조되지 않았는지 확인한다. */
export function missingSecretRefs(inputRefs: string[], outputText: string): string[] {
  return inputRefs.filter((ref) => !outputText.includes(`@${ref}`));
}

export function secretRefList(text: string): string[] {
  return [...new Set([...text.matchAll(/@secret_\d+/g)].map((match) => match[0].slice(1)))];
}
