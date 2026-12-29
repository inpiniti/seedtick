import { NextResponse } from "next/server";
import { getServerSupabaseClient } from "@/lib/subscription/supabaseServer";
import { requireAdmin } from "@/lib/subscription/admin";
import { getOutcomesOverview, buildEmptyOverview } from "@/lib/server/outcomesData";

const API_GATEWAY_URL =
  process.env.NEXT_PUBLIC_API_GATEWAY_URL?.replace(/\/$/, "") || "http://localhost:7860";

/**
 * 성과 추적 데이터 (공개 정보).
 * 집계 로직은 /outcomes 페이지(SSR)와 반드시 같은 함수를 사용한다.
 */
export async function GET(req: Request) {
  const supabase = getServerSupabaseClient();
  if (!supabase) {
    return NextResponse.json(
      { success: false, message: "서버 DB 연결 설정이 없습니다." },
      { status: 500 }
    );
  }

  const { searchParams } = new URL(req.url);
  const horizonParam = searchParams.get("horizon");
  const horizonFilter =
    horizonParam && horizonParam !== "all" ? Number(horizonParam) : null;
  const limitParam = Number(searchParams.get("limit") || "100");

  const { overview, tableMissing } = await getOutcomesOverview(
    horizonFilter,
    limitParam
  );

  if (tableMissing) {
    return NextResponse.json({
      success: true,
      data: buildEmptyOverview(),
      message: "성과 추적 테이블이 아직 준비되지 않았어요.",
    });
  }

  return NextResponse.json({ success: true, data: overview });
}

/** 성과 추적 배치 수동 실행 (관리자 전용) */
export async function POST(req: Request) {
  const gate = await requireAdmin(req);
  if (!gate.ok) {
    return NextResponse.json(
      { success: false, message: gate.message },
      { status: gate.status }
    );
  }

  const startedAt = Date.now();
  try {
    // 엔진 계약: POST /api/scheduler/outcomes?limit=&dry_run= (관리자 JWT 필요)
    // 클라이언트 호출부 호환을 위해 body의 limit/dry_run을 쿼리로 옮기고, as_of는 엔진에 없어 무시해요.
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const query = new URLSearchParams();
    if (body?.limit !== undefined && body?.limit !== null) {
      query.set("limit", String(body.limit));
    }
    if (body?.dry_run !== undefined && body?.dry_run !== null) {
      query.set("dry_run", String(body.dry_run));
    }
    const queryString = query.toString();
    const targetUrl = `${API_GATEWAY_URL}/api/scheduler/outcomes${queryString ? `?${queryString}` : ""}`;

    const authorization = req.headers.get("authorization");
    const res = await fetch(targetUrl, {
      method: "POST",
      headers: authorization ? { Authorization: authorization } : {},
      cache: "no-store",
    });

    const json = await res.json().catch(() => null);

    if (!res.ok) {
      const detail = typeof json?.detail === "string" ? json.detail : json?.message;
      return NextResponse.json(
        {
          success: false,
          message: detail || `분석 엔진 서버 오류 (${res.status})`,
        },
        { status: res.status }
      );
    }

    if (!json || typeof json !== "object") {
      return NextResponse.json(
        { success: false, message: "분석 엔진 응답을 해석하지 못했어요." },
        { status: 502 }
      );
    }

    const evaluated = Number(json.reports_evaluated ?? json.outcomes_saved ?? 0);
    const reportOutcomes = Number(json.report_outcomes ?? 0);
    const opinionOutcomes = Number(json.opinion_outcomes ?? 0);
    const durationSec = Math.round((Date.now() - startedAt) / 100) / 10;

    return NextResponse.json({
      success: true,
      message: `보고서 ${evaluated}건을 평가하고 성과 기록 ${reportOutcomes}건·의견 기록 ${opinionOutcomes}건을 반영했어요.`,
      evaluated,
      duration_sec: durationSec,
    });
  } catch (err) {
    return NextResponse.json(
      {
        success: false,
        message: err instanceof Error ? err.message : "배치 실행 중 오류가 발생했어요.",
      },
      { status: 500 }
    );
  }
}
