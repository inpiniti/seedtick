// supabaseConfig.ts - Vite 환경변수로 주입된 Supabase 접속 정보를 검증한다.

export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

const PLACEHOLDER_PREFIX = '[SENSITIVE]';

function isPlaceholder(value: string): boolean {
  return value.startsWith(PLACEHOLDER_PREFIX);
}

/**
 * Supabase 연결 설정을 해석한다.
 *
 * Vercel에서 민감(Sensitive) 환경변수로 지정된 값은 `vercel pull` 시
 * `[SENSITIVE]` placeholder로 내려오므로, 형식이 잘못된 값은 미설정으로 취급해
 * 앱이 모듈 초기화 단계에서 예외로 죽지 않고 데모 모드로 폴백하게 한다.
 */
export function parseSupabaseConfig(
  rawUrl: string | undefined,
  rawAnonKey: string | undefined
): SupabaseConfig | null {
  const url = (rawUrl ?? '').trim();
  const anonKey = (rawAnonKey ?? '').trim();
  if (!url || !anonKey) return null;
  if (isPlaceholder(url) || isPlaceholder(anonKey)) return null;

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  return { url, anonKey };
}
