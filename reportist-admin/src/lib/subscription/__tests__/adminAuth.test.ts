import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { requireAdmin, verifySeedtickAuthToken } from "../admin";

const TEST_SECRET = "shared-seedtick-auth-secret";
const originalSecret = process.env.AUTH_TOKEN_SECRET;

function toBase64Url(input: string | Buffer): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf.toString("base64").replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

function signToken(sub: string, secret = TEST_SECRET, expOffsetSec = 3600): string {
  const now = Math.floor(Date.now() / 1000);
  const payloadPart = toBase64Url(
    JSON.stringify({
      iss: "seedtick-auth",
      sub,
      iat: now - 10,
      exp: now + expOffsetSec,
      ver: 1,
    })
  );
  const sig = toBase64Url(
    createHmac("sha256", secret).update(`v1.${payloadPart}`).digest()
  );
  return `v1.${payloadPart}.${sig}`;
}

afterEach(() => {
  if (originalSecret === undefined) {
    delete process.env.AUTH_TOKEN_SECRET;
  } else {
    process.env.AUTH_TOKEN_SECRET = originalSecret;
  }
});

describe("reportist-admin requireAdmin (Seedtick Auth 통합)", () => {
  it("유효한 seedtick-auth v1 토큰을 Supabase 없이도 관리자로 통과시킨다", async () => {
    process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
    const token = signToken("owner");
    const req = new Request("https://www.reportist.kr/api/admin/status", {
      headers: { Authorization: `Bearer ${token}` },
    });

    const result = await requireAdmin(req);
    expect(result).toEqual({
      ok: true,
      userId: "seedtick-auth:owner",
      email: "owner",
    });
  });

  it("만료되거나 서명이 틀린 seedtick-auth v1 토큰은 401로 거부한다", async () => {
    process.env.AUTH_TOKEN_SECRET = TEST_SECRET;

    const expiredReq = new Request("https://www.reportist.kr/api/admin/status", {
      headers: { Authorization: `Bearer ${signToken("owner", TEST_SECRET, -10)}` },
    });
    const expiredRes = await requireAdmin(expiredReq);
    expect(expiredRes.ok).toBe(false);
    if (!expiredRes.ok) expect(expiredRes.status).toBe(401);

    const badSigReq = new Request("https://www.reportist.kr/api/admin/status", {
      headers: { Authorization: `Bearer ${signToken("owner", "other-secret", 3600)}` },
    });
    const badSigRes = await requireAdmin(badSigReq);
    expect(badSigRes.ok).toBe(false);
    if (!badSigRes.ok) expect(badSigRes.status).toBe(401);
  });

  it("verifySeedtickAuthToken은 형식 오류 토큰을 거부한다", () => {
    expect(verifySeedtickAuthToken("not-a-token", TEST_SECRET)).toEqual({ valid: false });
    expect(verifySeedtickAuthToken(signToken("owner"), "")).toEqual({ valid: false });
  });
});
