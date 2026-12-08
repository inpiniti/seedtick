import type { ChallengeYears, TimingMode } from "../types";
import { formatSignedPct, formatYears, t, useLocale } from "../i18n";

interface LobbyChartPreviewProps {
  years: ChallengeYears;
  benchmarkReturnPct: number;
  modeLabel: string;
}

interface SampleCandle {
  open: number;
  close: number;
  high: number;
  low: number;
}

const SAMPLE_CANDLES: readonly SampleCandle[] = [
  { open: 68, close: 64, high: 71, low: 62 },
  { open: 64, close: 67, high: 69, low: 62 },
  { open: 67, close: 63, high: 68, low: 60 },
  { open: 63, close: 59, high: 65, low: 57 },
  { open: 59, close: 61, high: 63, low: 56 },
  { open: 61, close: 55, high: 62, low: 52 },
  { open: 55, close: 52, high: 57, low: 50 },
  { open: 52, close: 56, high: 58, low: 51 },
  { open: 56, close: 60, high: 62, low: 55 },
  { open: 60, close: 58, high: 63, low: 56 },
  { open: 58, close: 65, high: 67, low: 57 },
  { open: 65, close: 69, high: 72, low: 64 },
  { open: 69, close: 66, high: 71, low: 64 },
  { open: 66, close: 73, high: 76, low: 65 },
  { open: 73, close: 78, high: 81, low: 72 },
  { open: 78, close: 75, high: 80, low: 73 },
  { open: 75, close: 82, high: 85, low: 74 },
  { open: 82, close: 87, high: 90, low: 80 },
];

/** 로비 좌측에서 서비스 본질(블라인드 차트 훈련)을 한눈에 보여주는 정적 SVG 차트 프리뷰. */
export function LobbyChartPreview({
  years,
  benchmarkReturnPct,
  modeLabel,
}: LobbyChartPreviewProps) {
  useLocale();
  const width = 440;
  const height = 120;
  const padX = 14;
  const padY = 14;
  const minPrice = 46;
  const maxPrice = 94;
  const stepX = (width - padX * 2) / SAMPLE_CANDLES.length;
  const yOf = (price: number) =>
    padY + (1 - (price - minPrice) / (maxPrice - minPrice)) * (height - padY * 2);

  const maPoints = SAMPLE_CANDLES.map((bar, index) => {
    const x = padX + index * stepX + stepX * 0.5;
    const avg = (bar.open + bar.close) / 2;
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${yOf(avg - 2).toFixed(1)}`;
  }).join(" ");

  const entryX = padX + 7 * stepX + stepX * 0.5;
  const entryY = yOf(52);

  return (
    <div className="lobby-preview" aria-hidden="true">
      <div className="lobby-preview-head">
        <span className="lobby-preview-symbol">
          <strong translate="no">???</strong>
          <span className="market-badge hidden">{t("preview.undisclosed")}</span>
        </span>
        <span className="lobby-preview-meta" translate="no">
          {t("preview.meta", {
            years: formatYears(years),
            pct: formatSignedPct(benchmarkReturnPct, 0),
            mode: modeLabel,
          })}
        </span>
      </div>

      <svg className="lobby-preview-svg" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        <line x1={padX} y1={yOf(52)} x2={width - padX} y2={yOf(52)} stroke="var(--line)" strokeDasharray="3 3" />
        <line x1={padX} y1={yOf(72)} x2={width - padX} y2={yOf(72)} stroke="var(--line)" strokeDasharray="3 3" />
        <path d={maPoints} fill="none" stroke="var(--muted)" strokeWidth="1.2" opacity="0.65" />
        {SAMPLE_CANDLES.map((bar, index) => {
          const x = padX + index * stepX + stepX * 0.5;
          const up = bar.close >= bar.open;
          const color = up ? "var(--up)" : "var(--down)";
          const top = yOf(Math.max(bar.open, bar.close));
          const bottom = yOf(Math.min(bar.open, bar.close));
          const bodyH = Math.max(2, bottom - top);
          return (
            <g key={index}>
              <line x1={x} y1={yOf(bar.high)} x2={x} y2={yOf(bar.low)} stroke={color} strokeWidth="1.2" />
              <rect x={x - 4.5} y={top} width={9} height={bodyH} rx={1} fill={color} />
            </g>
          );
        })}
        <circle cx={entryX} cy={entryY + 12} r="3" fill="var(--up)" />
        <text
          x={entryX + 7}
          y={entryY + 15}
          fill="var(--up-text)"
          fontSize="10"
          fontWeight="700"
        >
          {t("preview.buy")}
        </text>
      </svg>

      <div className="lobby-preview-foot">
        <span className="lobby-preview-legend">
          <span>
            <i style={{ backgroundColor: "var(--up)" }} />
            {t("preview.upBuy")}
          </span>
          <span>
            <i style={{ backgroundColor: "var(--down)" }} />
            {t("preview.downSell")}
          </span>
        </span>
        <span>{t("preview.reveal")}</span>
      </div>
    </div>
  );
}
