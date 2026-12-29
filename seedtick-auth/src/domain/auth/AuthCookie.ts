// AuthCookie.ts - seedtick_auth 세션 쿠키 파싱/생성 헬퍼
export const AUTH_COOKIE_NAME = 'seedtick_auth';

export function parseCookieValue(
  cookieHeader: string | null | undefined,
  name: string
): string | undefined {
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(';')) {
    const separator = part.indexOf('=');
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;
    const raw = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return undefined;
}

export function parseAuthCookieToken(cookieHeader: string | null | undefined): string | undefined {
  const token = parseCookieValue(cookieHeader, AUTH_COOKIE_NAME)?.trim();
  return token || undefined;
}

export function buildAuthCookieHeader(token: string, maxAgeSeconds: number): string {
  return `${AUTH_COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;
}

export function buildClearedAuthCookieHeader(): string {
  return `${AUTH_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
}
