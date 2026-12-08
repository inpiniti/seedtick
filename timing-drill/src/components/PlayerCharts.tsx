import { useId } from "react";
import { formatDate, formatInteger, formatSignedPct, formatYears, t, tierLabel, useLocale } from "../i18n";
import type { PlayerRecordPoint, PlayerTrendPoint, Tier } from "../types";

/** 외부 차트 라이브러리 없이 CSS 토큰을 그대로 쓰는 경량 SVG 차트 모음. */

function nice(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function TrendChart({ points }: { points: PlayerTrendPoint[] }) {
  useLocale();
  const gradientId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (points.length < 2) {
    return <p className="ps-chart-empty">{t("charts.trendEmpty")}</p>;
  }
  const width = 320;
  const height = 132;
  const padX = 12;
  const padY = 16;
  const values = points.flatMap((point) => [nice(point.excess_cagr_pct), nice(point.rolling_avg_pct)]);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const span = max - min || 1;
  const x = (index: number) => padX + (index / (points.length - 1)) * (width - padX * 2);
  const y = (value: number) => padY + (1 - (nice(value) - min) / span) * (height - padY * 2);
  const path = (valuesFor: (point: PlayerTrendPoint) => number) =>
    points.map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)},${y(valuesFor(point)).toFixed(1)}`).join(" ");
  const area = `${path((point) => point.excess_cagr_pct)} L${x(points.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;

  return (
    <svg
      className="ps-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={t("charts.trendAria", { count: formatInteger(points.length) })}
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.34" />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1={padX} x2={width - padX} y1={y(0)} y2={y(0)} className="ps-axis" />
      <path d={area} fill={`url(#${gradientId})`} />
      <path d={path((point) => point.rolling_avg_pct)} className="ps-line-avg" />
      <path d={path((point) => point.excess_cagr_pct)} className="ps-line" />
      {points.map((point, index) => (
        <circle key={`${point.created_at}-${index}`} cx={x(index)} cy={y(point.excess_cagr_pct)} r="2.6" className="ps-dot">
          <title>
            {t("charts.trendPoint", {
              date: formatDate(point.created_at),
              years: formatYears(point.years),
              ret: formatSignedPct(point.excess_cagr_pct, 1),
            })}
          </title>
        </circle>
      ))}
    </svg>
  );
}

export interface BarItem {
  label: string;
  value: number;
  caption?: string;
  negative?: boolean;
}

export function BarCompareChart({ items, suffix = "%" }: { items: BarItem[]; suffix?: string }) {
  useLocale();
  if (items.length === 0) {
    return <p className="ps-chart-empty">{t("charts.barsEmpty")}</p>;
  }
  const max = Math.max(1, ...items.map((item) => Math.abs(nice(item.value))));
  return (
    <div className="ps-bars" role="list">
      {items.map((item) => (
        <div className="ps-bar-row" role="listitem" key={item.label}>
          <span className="ps-bar-label">{item.label}</span>
          <span className="ps-bar-track">
            <span
              className={`ps-bar-fill ${item.negative ? "negative" : ""}`}
              style={{ width: `${Math.max(2, (Math.abs(nice(item.value)) / max) * 100)}%` }}
            />
          </span>
          <span className="ps-bar-value">
            {formatSignedPct(item.value, 1).replace("%", suffix)}
            {item.caption && <small>{item.caption}</small>}
          </span>
        </div>
      ))}
    </div>
  );
}

export function ScatterChart({ points }: { points: PlayerRecordPoint[] }) {
  useLocale();
  if (points.length === 0) {
    return <p className="ps-chart-empty">{t("charts.scatterEmpty")}</p>;
  }
  const width = 320;
  const height = 150;
  const pad = 14;
  const xs = points.map((point) => nice(point.participation_pct));
  const ys = points.map((point) => nice(point.excess_cagr_pct));
  const xMax = Math.max(10, ...xs);
  const yMin = Math.min(0, ...ys);
  const yMax = Math.max(0, ...ys);
  const ySpan = yMax - yMin || 1;
  const xOf = (value: number) => pad + (nice(value) / xMax) * (width - pad * 2);
  const yOf = (value: number) => pad + (1 - (nice(value) - yMin) / ySpan) * (height - pad * 2);
  return (
    <svg
      className="ps-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={t("charts.scatterAria")}
      preserveAspectRatio="none"
    >
      <line x1={pad} x2={width - pad} y1={yOf(0)} y2={yOf(0)} className="ps-axis" />
      {points.map((point) => (
        <circle
          key={point.game_id}
          cx={xOf(point.participation_pct)}
          cy={yOf(point.excess_cagr_pct)}
          r={point.is_win ? 4 : 3}
          className={point.is_win ? "ps-scatter-win" : "ps-scatter-loss"}
        >
          <title>
            {t("charts.scatterPoint", {
              pct: formatInteger(point.participation_pct),
              ret: formatSignedPct(point.excess_cagr_pct, 1),
              years: formatYears(point.years),
            })}
          </title>
        </circle>
      ))}
    </svg>
  );
}

export function TierDistribution({ tiers }: { tiers: Record<string, number> }) {
  useLocale();
  const entries = Object.entries(tiers).filter(([, count]) => count > 0);
  if (entries.length === 0) return null;
  return (
    <div className="ps-tier-list">
      {entries.map(([tier, count]) => (
        <span className="ps-tier-chip" key={tier}>
          {tierLabel(tier as Tier)} <strong>{formatInteger(count)}</strong>
        </span>
      ))}
    </div>
  );
}
