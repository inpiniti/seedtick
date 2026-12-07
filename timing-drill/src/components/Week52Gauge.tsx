interface Week52GaugeProps {
  low: number | null | undefined;
  high: number | null | undefined;
  current: number | null | undefined;
}

function formatPrice(value: number): string {
  return value.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
}

/** 결정 전에도 보여주는 52주 가격 위치. 날짜·종목 정보는 담지 않는다. */
export function Week52Gauge({ low, high, current }: Week52GaugeProps) {
  if (low == null || high == null || current == null) return null;

  const position =
    high > low
      ? Math.min(100, Math.max(0, ((current - low) / (high - low)) * 100))
      : 50;
  const percent = Math.round(position);
  // 52주 신고가(95%↑)·신저가(5%↓) 극단 구간에서는 히트존 펄스로 주목도를 높인다.
  const zoneClass = position >= 95 ? "hot-high" : position <= 5 ? "hot-low" : "";

  return (
    <section className={`week52 ${zoneClass}`.trim()} aria-label="52주 가격 위치">
      <div className="week52-head">
        <span className="week52-title">52주 가격 위치</span>
        <strong className="week52-position">{percent}%</strong>
      </div>
      <div
        className="week52-track"
        role="meter"
        aria-label="52주 가격 위치"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`52주 최저 ${formatPrice(low)}, 최고 ${formatPrice(high)} 중 ${percent}%`}
      >
        <div className="week52-fill" style={{ width: `${position}%` }} />
        <span className="week52-marker" style={{ left: `${position}%` }} />
      </div>
      <div className="week52-labels">
        <span className="week52-col">
          <span className="week52-label">최저</span>
          <strong>{formatPrice(low)}</strong>
        </span>
        <span className="week52-col center">
          <span className="week52-label">현재</span>
          <strong>{formatPrice(current)}</strong>
        </span>
        <span className="week52-col right">
          <span className="week52-label">최고</span>
          <strong>{formatPrice(high)}</strong>
        </span>
      </div>
    </section>
  );
}
