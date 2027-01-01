import { createHmac, timingSafeEqual } from "node:crypto";
import {
  authenticateServerRequest,
  getServerSupabaseClient,
} from "./supabaseServer";

const AUTH_TOKEN_PREFIX = "v1";
const AUTH_TOKEN_ISSUER = "seedtick-auth";
const AUTH_TOKEN_VERSION = 1;

function decodeBase64Url(value: string): Buffer | null {
  if (!value || !/^[A-Za-z0-9_-]+$/u.test(value)) return null;
  const base64 = value.replace(/-/gu, "+").replace(/_/gu, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

/** `seedtick-auth` v1 서명 토큰을 검증해 유효하면 subject(`sub`)를 반환한다. */
export function verifySeedtickAuthToken(
  token: string,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): { valid: true; sub: string } | { valid: false } {
  const cleanSecret = secret.trim();
  if (!cleanSecret || !token) return { valid: false };

  const parts = token.trim().split(".");
  if (parts.length !== 3 || parts[0] !== AUTH_TOKEN_PREFIX || !parts[1] || !parts[2]) {
    return { valid: false };
  }

  const providedSig = decodeBase64Url(parts[2]);
  if (!providedSig) return { valid: false };
  const expectedSig = createHmac("sha256", cleanSecret)
    .update(`${AUTH_TOKEN_PREFIX}.${parts[1]}`)
    .digest();
  if (
    providedSig.length !== expectedSig.length ||
    !timingSafeEqual(providedSig, expectedSig)
  ) {
    return { valid: false };
  }

  const payloadBytes = decodeBase64Url(parts[1]);
  if (!payloadBytes) return { valid: false };

  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadBytes.toString("utf8"));
  } catch {
    return { valid: false };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { valid: false };
  }
  const record = parsed as Record<string, unknown>;
  if (
    record.iss !== AUTH_TOKEN_ISSUER ||
    record.ver !== AUTH_TOKEN_VERSION ||
    typeof record.sub !== "string" ||
    !record.sub.trim() ||
    typeof record.iat !== "number" ||
    !Number.isFinite(record.iat) ||
    typeof record.exp !== "number" ||
    !Number.isFinite(record.exp)
  ) {
    return { valid: false };
  }
  if (record.exp <= nowSeconds) return { valid: false };
  return { valid: true, sub: record.sub.trim() };
}

/**
 * 관리자 전용 API 공용 가드.
 * 1) 중앙 `seedtick-auth` v1 Bearer 토큰(`AUTH_TOKEN_SECRET`)을 우선 허용
 * 2) 기존 Supabase 사용자 세션 + `user_profiles.is_admin === true`도 하위 호환 유지
 * - 토큰 없음/무효 → 401
 * - user_profiles.is_admin != true → 403 (DB가 단일 진실)
 * - service_role 미설정 → 500 (fail-closed)
 */
export async function requireAdmin(req: Request): Promise<
  | { ok: true; userId: string; email?: string }
  | { ok: false; status: 401 | 403 | 500; message: string }
> {
  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const authTokenSecret = process.env.AUTH_TOKEN_SECRET?.trim() ?? "";
  if (authTokenSecret && bearer.startsWith(`${AUTH_TOKEN_PREFIX}.`)) {
    const verified = verifySeedtickAuthToken(bearer, authTokenSecret);
    if (verified.valid) {
      return {
        ok: true,
        userId: `seedtick-auth:${verified.sub}`,
        email: verified.sub,
      };
    }
    return {
      ok: false,
      status: 401,
      message: "Seedtick Auth 로그인이 만료되었거나 유효하지 않습니다.",
    };
  }

  const { user, error: authError } = await authenticateServerRequest(req);
  if (!user) {
    return { ok: false, status: 401, message: authError || "로그인이 필요합니다." };
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("[admin guard] SUPABASE_SERVICE_ROLE_KEY 미설정");
    return {
      ok: false,
      status: 500,
      message: "서버 관리자 조회 설정이 되어 있지 않습니다.",
    };
  }
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return { ok: false, status: 500, message: "서버 DB 연결 설정이 없습니다." };
  }

  try {
    const { data, error } = await supabase
      .from("user_profiles")
      .select("is_admin")
      .eq("id", user.id)
      .maybeSingle();

    if (error) {
      console.error("[admin guard] is_admin 조회 실패:", error.message);
      return { ok: false, status: 500, message: "관리자 확인 중 오류가 발생했습니다." };
    }
    if (!data || (data as { is_admin?: boolean }).is_admin !== true) {
      return { ok: false, status: 403, message: "관리자 권한이 필요합니다." };
    }
    return { ok: true, userId: user.id, email: user.email };
  } catch (err) {
    console.error("[admin guard] 예외:", err);
    return { ok: false, status: 500, message: "관리자 확인 중 오류가 발생했습니다." };
  }
}
