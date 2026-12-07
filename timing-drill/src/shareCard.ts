import type { DispositionInsight, EquityPoint } from "./analytics";
import type { ChallengeYears, Tier, TimingMode } from "./types";

export interface ShareCardData {
  years: ChallengeYears;
  mode: TimingMode;
  nickname: string;
  tier: Tier;
  isWin: boolean;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  equityCurve: EquityPoint[];
  mddPct: number;
  tradesCount: number;
  winRatePct: number;
  percentile: number | null;
  disposition: DispositionInsight;
  siteUrl: string;
}

/**
 * 카드 하단에 표시할 서비스 주소.
 * 배포 후에는 이 상수를 실제 서비스 URL로 바꾸면 된다. 지금은 접속 도메인(로컬호스트)을 쓴다.
 */
export const SHARE_SITE_URL = typeof window === "undefined" ? "" : window.location.origin;

const WIDTH = 1080;
const HEIGHT = 1350;
const FONT = 'Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", sans-serif';

const MODE_LABELS: Record<TimingMode, string> = {
  "1s": "1초",
  "3s": "3초",
  "5s": "5초",
  manual: "수동",
};

function signed(value: number, suffix = "%"): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

function money(value: number): string {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  fill: string,
): void {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function text(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  size: number,
  color: string,
  weight = 400,
  align: CanvasTextAlign = "left",
): void {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(value, x, y);
}

function wrap(ctx: CanvasRenderingContext2D, value: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const char of value) {
    const next = line + char;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = char;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawCurve(
  ctx: CanvasRenderingContext2D,
  data: ShareCardData,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const points = data.equityCurve;
  const baseline = points[0]?.capital ?? 0;
  const benchmarkCapital = baseline * (1 + data.benchmarkReturnPct / 100);
  const values = [...points.map((point) => point.capital), baseline, benchmarkCapital];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const xOf = (index: number) => x + (points.length <= 1 ? 0 : (index / (points.length - 1)) * width);
  const yOf = (value: number) => y + height - ((value - min) / span) * height;

  // 시드 기준선과 S&P 500 목표선을 먼저 깐다.
  ctx.setLineDash([7, 7]);
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#b0b8c1";
  ctx.beginPath();
  ctx.moveTo(x, yOf(baseline));
  ctx.lineTo(x + width, yOf(baseline));
  ctx.stroke();
  ctx.strokeStyle = "#9bbcf7";
  ctx.beginPath();
  ctx.moveTo(x, yOf(benchmarkCapital));
  ctx.lineTo(x + width, yOf(benchmarkCapital));
  ctx.stroke();
  ctx.setLineDash([]);

  if (points.length === 0) return;
  const gradient = ctx.createLinearGradient(0, y, 0, y + height);
  gradient.addColorStop(0, "rgba(49, 130, 246, 0.28)");
  gradient.addColorStop(1, "rgba(49, 130, 246, 0.02)");
  ctx.beginPath();
  ctx.moveTo(xOf(0), yOf(points[0].capital));
  points.forEach((point, index) => ctx.lineTo(xOf(index), yOf(point.capital)));
  ctx.lineTo(xOf(points.length - 1), y + height);
  ctx.lineTo(xOf(0), y + height);
  ctx.closePath();
  ctx.fillStyle = gradient;
  ctx.fill();

  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(xOf(index), yOf(point.capital));
    else ctx.lineTo(xOf(index), yOf(point.capital));
  });
  ctx.strokeStyle = "#3182f6";
  ctx.lineWidth = 5;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();

  const last = points[points.length - 1];
  ctx.beginPath();
  ctx.arc(xOf(points.length - 1), yOf(last.capital), 8, 0, Math.PI * 2);
  ctx.fillStyle = "#3182f6";
  ctx.fill();

  text(ctx, money(last.capital), x + width, y + 24, 22, "#3182f6", 800, "right");
  text(ctx, money(baseline), x, y + 24, 20, "#8b95a1", 600);
}

function draw(ctx: CanvasRenderingContext2D, data: ShareCardData): void {
  ctx.fillStyle = "#f2f4f6";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  roundRect(ctx, 48, 48, 984, 1254, 28, "#ffffff");
  roundRect(ctx, 96, 48, 888, 8, 4, "#3182f6");

  // 헤더
  text(ctx, "타이밍 드릴", 96, 140, 42, "#191f28", 800);
  text(ctx, `${data.years}년 챌린지 · ${MODE_LABELS[data.mode]}`, 984, 138, 24, "#6b7684", 600, "right");
  text(ctx, data.nickname || "아무개", 984, 176, 22, "#8b95a1", 500, "right");

  // 히어로
  roundRect(ctx, 96, 200, 230, 56, 28, "#e8f2ff");
  text(ctx, data.tier, 211, 238, 28, "#3182f6", 800, "center");
  text(ctx, data.isWin ? "승리" : "패배", 96, 342, 72, data.isWin ? "#f04452" : "#03b26c", 800);
  const returnColor = data.totalReturnPct > 0 ? "#f04452" : data.totalReturnPct < 0 ? "#03b26c" : "#191f28";
  text(ctx, signed(data.totalReturnPct), 96, 432, 84, returnColor, 800);
  text(ctx, `S&P 500 대비 ${signed(data.alphaPct)}`, 984, 432, 28, "#6b7684", 700, "right");

  // 자산 곡선
  roundRect(ctx, 96, 480, 888, 320, 20, "#f7f9fc");
  drawCurve(ctx, data, 130, 530, 820, 220);

  // 핵심 지표 3칸
  const stats = [
    { label: "순위", value: data.percentile === null ? "—" : `상위 ${data.percentile}%` },
    { label: "총 거래", value: `${data.tradesCount}회 · 승률 ${data.winRatePct}%` },
    { label: "최대 낙폭 (MDD)", value: `-${data.mddPct.toFixed(1)}%` },
  ];
  stats.forEach((stat, index) => {
    const x = 96 + index * 304;
    text(ctx, stat.label, x, 862, 22, "#8b95a1", 600);
    text(ctx, stat.value, x, 902, 27, "#191f28", 800);
    if (index > 0) {
      ctx.fillStyle = "#e5e8eb";
      ctx.fillRect(x - 20, 838, 1, 70);
    }
  });

  // 성향 · 처분 효과
  roundRect(ctx, 96, 950, 888, 196, 20, "#f7f9fc");
  text(ctx, "매매 성향", 124, 996, 22, "#6b7684", 700);
  const tag = data.disposition.tag.replace(/^#/, "");
  ctx.font = `700 24px ${FONT}`;
  const tagWidth = ctx.measureText(`#${tag}`).width + 32;
  roundRect(ctx, 984 - tagWidth - 28, 968, tagWidth, 40, 20, "#e8f2ff");
  text(ctx, `#${tag}`, 984 - tagWidth - 12, 996, 24, "#3182f6", 700);

  ctx.font = `600 26px ${FONT}`;
  wrap(ctx, data.disposition.message, 824).slice(0, 2).forEach((line, index) => {
    text(ctx, line, 124, 1046 + index * 36, 26, "#191f28", 600);
  });
  text(
    ctx,
    `익절 평균 ${Math.round(data.disposition.avgWinHold)}일 · 손절 평균 ${Math.round(data.disposition.avgLossHold)}일`,
    124,
    1126,
    22,
    "#6b7684",
    600,
  );

  // 푸터
  text(ctx, data.siteUrl || "타이밍 드릴", 96, 1240, 22, "#8b95a1", 500);
  text(ctx, "나도 도전해 보세요", 984, 1240, 24, "#3182f6", 700, "right");
}

/** 외부 라이브러리 없이 1080×1350 PNG 카드를 만든다. */
export async function buildShareCard(data: ShareCardData): Promise<Blob> {
  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이미지를 만들 수 없어요.");
  draw(ctx, data);
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("이미지를 저장하지 못했어요."));
    }, "image/png");
  });
}
