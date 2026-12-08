/**
 * 로그인 없이 같은 브라우저의 기록을 구분하기 위한 익명 기기 ID.
 * 원본 UUID는 localStorage에 두고 서버에는 SHA-256 해시만 보낸다.
 */
const STORAGE_KEY = "timing-drill:v1:client-id";
let cached: Promise<string> | null = null;

function readOrCreateId(): string {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored) return stored;
    const created = window.crypto.randomUUID();
    window.localStorage.setItem(STORAGE_KEY, created);
    return created;
  } catch {
    // 저장소가 막힌 환경에서는 세션 동안만 유지되는 임시 ID를 쓴다.
    return window.crypto.randomUUID();
  }
}

function fallbackHash(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x1000193;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second + code, 0x85ebca6b) >>> 0;
  }
  return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

async function hashId(raw: string): Promise<string> {
  if (!window.crypto?.subtle) return fallbackHash(raw);
  try {
    const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return fallbackHash(raw);
  }
}

/** 해시된 기기 ID. 한 세션 안에서 한 번만 계산한다. */
export function getClientId(): Promise<string> {
  if (!cached) cached = hashId(readOrCreateId());
  return cached;
}
