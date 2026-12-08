import { formatPrice as fmtPrice, t, useLocale } from "../i18n";

interface Week52GaugeProps {
  low: number | null | undefined;
  high: number | null | undefined;
  current: number | null | undefined;
}

/** 결정 전에도 보여주는 52주 가격 위치. 날짜·종목 정보는 담지 않는다. */
export function Week52Gauge({ low, high, current }: Week52GaugeProps) {
  useLocale();
  if (low == null || high == null || current == null) return null;

  const position =
    high > low
      ? Math.min(100, Math.max(0, ((current - low) / (high - low)) * 100))
      : 50;
  const percent = Math.round(position);
  // 52주 신고가(95%↑)·신저가(5%↓) 극단 구간에서는 히트존 펄스로 주목도를 높인다.
  const zoneClass = position >= 95 ? "hot-high" : position <= 5 ? "hot-low" : "";

  return (
    <section className={`week52 ${zoneClass}`.trim()} aria-label={t("week52.title")}>
      <div className="week52-head">
        <span className="week52-title">{t("week52.title")}</span>
        <strong className="week52-position">{percent}%</strong>
      </div>
      <div
        className="week52-track"
        role="meter"
        aria-label={t("week52.title")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={t("week52.ariaText", {
          low: fmtPrice(low),
          high: fmtPrice(high),
          pct: percent,
        })}
      >
        <div className="week52-fill" style={{ width: `${position}%` }} />
        <span className="week52-marker" style={{ left: `${position}%` }} />
      </div>
      <div className="week52-labels">
        <span className="week52-col">
          <span className="week52-label">{t("week52.low")}</span>
          <strong>{fmtPrice(low)}</strong>
        </span>
        <span className="week52-col center">
          <span className="week52-label">{t("week52.current")}</span>
          <strong>{fmtPrice(current)}</strong>
        </span>
        <span className="week52-col right">
          <span className="week52-label">{t("week52.high")}</span>
          <strong>{fmtPrice(high)}</strong>
        </span>
      </div>
    </section>
  );
}
