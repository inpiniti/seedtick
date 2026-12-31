// loginIdentifier.ts - 로그인 식별자(이메일/아이디 별칭) 해석 순수 로직

export function isEmailIdentifier(identifier: string): boolean {
  return identifier.trim().includes('@');
}

function isValidAliasEntry(id: string, email: string): boolean {
  if (!id || !email) return false;
  if (id.includes('@')) return false;
  if (/\s/.test(id) || /\s/.test(email)) return false;
  const atIndex = email.indexOf('@');
  return atIndex > 0 && atIndex < email.length - 1;
}

/**
 * `BOARD_LOGIN_ALIASES` 문자열을 아이디→이메일 매핑으로 해석한다.
 *
 * 형식: `아이디:이메일` 항목을 쉼표 또는 줄바꿈으로 구분한다.
 * 공백·형식이 잘못된 항목은 조용히 무시한다.
 */
export function parseLoginAliases(raw: string | undefined | null): Record<string, string> {
  const aliases: Record<string, string> = {};
  if (!raw) return aliases;
  for (const entry of raw.split(/[\r\n,]+/)) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const separator = trimmed.indexOf(':');
    if (separator <= 0) continue;
    const id = trimmed.slice(0, separator).trim().toLowerCase();
    const email = trimmed.slice(separator + 1).trim().toLowerCase();
    if (!isValidAliasEntry(id, email)) continue;
    aliases[id] = email;
  }
  return aliases;
}

/** identifier가 이메일(``@`` 포함)이면 그대로, 아이디면 별칭 매핑에서 이메일을 찾는다. */
export function resolveLoginIdentifier(
  identifier: string,
  aliases: Record<string, string>
): string | null {
  const trimmed = identifier.trim();
  if (!trimmed) return null;
  if (isEmailIdentifier(trimmed)) return trimmed;
  return aliases[trimmed.toLowerCase()] ?? null;
}

/** 원본 별칭 문자열에서 identifier에 해당하는 이메일을 해석한다. */
export function resolveLoginEmail(
  identifier: string,
  rawAliases?: string | null
): string | null {
  return resolveLoginIdentifier(identifier, parseLoginAliases(rawAliases));
}
