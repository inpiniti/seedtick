import { useEffect, useMemo, useRef, useState } from "react";
import {
  actionLabel,
  formatSignedPct,
  formatTradingDays,
  marketLabel,
  t,
  useLocale,
} from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { marketBadgeClass } from "../markets";
import { buildResultMarkers } from "../markers";
import { labelAt, type ReplayRecord } from "../replay";
import { CandleChart } from "./CandleChart";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeToggle } from "./ThemeToggle";

interface ReplayPageProps {
  records: ReplayRecord[];
  onBack: () => void;
}

function pnlClass(value: number): string {
  return value > 0 ? "up" : value < 0 ? "down" : "";
}

/**
 * 서버에 저장하지 않고 브라우저에 쌓은 라운드를 결과 화면처럼 다시 보여준다.
 * 시간을 흘려보내지 않고 전체 차트와 매수·매도 지점을 바로 보여주는 것이 목적이다.
 */
export function ReplayPage({ records, onBack }: ReplayPageProps) {
  const locale = useLocale();
  const [selectedId, setSelectedId] = useState<string | null>(records[0]?.roundId ?? null);
  const [revealView, setRevealView] = useState<"full" | "trade">("full");
  const pageRef = useRef<HTMLElement | null>(null);

  const selected = useMemo(
    () => records.find((record) => record.roundId === selectedId) ?? null,
    [records, selectedId],
  );

  // 새 기록이 추가되거나 저장소가 바뀌어도 선택이 유효한 라운드를 가리키게 한다.
  useEffect(() => {
    if (records.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!records.some((record) => record.roundId === selectedId)) {
      setSelectedId(records[0].roundId);
    }
  }, [records, selectedId]);

  const bars = selected?.result.reveal_bars ?? [];
  const labelByTime = useMemo(() => new Map(bars.map((bar) => [bar.time, bar.label])), [bars]);
  const markers = useMemo(
    () => (selected ? buildResultMarkers(selected.result) : []),
    [selected, locale],
  );

  useGSAP(
    () => {
      const page = pageRef.current;
      if (!page || prefersReducedMotion()) return;
      gsap.fromTo(
        page.querySelectorAll(".replay-head > *, .replay-list, .replay-detail"),
        { y: 14, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.44,
          stagger: 0.06,
          ease: EASE.slide,
          clearProps: "transform,opacity",
        },
      );
    },
    { scope: pageRef },
  );

  const result = selected?.result ?? null;
  const identity = result?.identity ?? null;
  const isSell = result ? result.action === "SELL" || result.action === "AUTO_SELL" : false;

  return (
    <section className="replay-page" ref={pageRef} aria-label={t("replay.aria")}>
      <header className="replay-head">
        <div className="replay-head-copy">
          <h1>{t("replay.title")}</h1>
          <p>{t("replay.desc")}</p>
        </div>
        <div className="replay-head-actions">
          <LanguageToggle />
          <ThemeToggle />
          <button
            type="button"
            className="action-button secondary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onBack}
          >
            {t("replay.back")}
          </button>
        </div>
      </header>

      {records.length === 0 || !selected || !result || !identity ? (
        <div className="replay-empty">
          <span className="replay-empty-icon" aria-hidden="true">📼</span>
          <h2>{t("replay.emptyTitle")}</h2>
          <p>{t("replay.emptyBody")}</p>
          <button
            type="button"
            className="action-button primary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onBack}
          >
            {t("replay.start")}
          </button>
        </div>
      ) : (
        <>
          <div className="replay-list" aria-label={t("replay.listAria")}>
            {records.map((record) => {
              const item = record.result.identity;
              if (!item) return null;
              return (
                <button
                  key={record.roundId}
                  type="button"
                  className={`replay-item ${record.roundId === selectedId ? "selected" : ""}`}
                  aria-pressed={record.roundId === selectedId}
                  onClick={() => {
                    setSelectedId(record.roundId);
                    setRevealView("full");
                  }}
                >
                  <span className="replay-item-top">
                    <strong>{item.symbol}</strong>
                    <span className={`market-badge ${marketBadgeClass(item.market)}`}>
                      {marketLabel(item.market)}
                    </span>
                  </span>
                  <span className="replay-item-name">{item.name}</span>
                  <span className="replay-item-meta">
                    {item.decision_time} · {actionLabel(record.result.action)}
                  </span>
                  <span className={`replay-item-return ${pnlClass(record.result.pnl_pct)}`}>
                    {formatSignedPct(record.result.pnl_pct)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="replay-detail">
            <div className="replay-detail-head">
              <div className="replay-detail-title">
                <span className={`market-badge ${marketBadgeClass(identity.market)}`}>
                  {marketLabel(identity.market)}
                </span>
                <strong>{identity.symbol}</strong>
                <span>{identity.name}</span>
              </div>
              <span className="replay-decided">
                {t("replay.decidedAt", { date: identity.decision_time })}
              </span>
            </div>

            <div className="replay-chart-card">
              <CandleChart
                bars={bars}
                markers={markers}
                entryPrice={result.entry_price}
                exitPrice={result.exit_price}
                exitTitle={isSell ? t("arena.exitSell") : t("arena.exitPass")}
                revealed
                revealView={revealView}
                onRevealView={setRevealView}
                resetKey={`record:${selected.roundId}`}
                labelByTime={labelByTime}
                hoverTooltip
                hoverBasePrice={result.exit_price}
                hoverBaseLabel={isSell ? t("arena.exitSell") : t("arena.exitPass")}
                paused={false}
                canPause={false}
                pauseBusy={false}
                onTogglePause={() => {}}
              />
            </div>

            <div className="replay-facts">
              <div className="replay-fact">
                <small>{t("replay.buyDate")}</small>
                <strong>
                  {result.entry_time !== null
                    ? labelAt(selected, result.entry_time)
                    : t("replay.noBuy")}
                </strong>
              </div>
              <div className="replay-fact">
                <small>{isSell ? t("replay.sellDate") : t("replay.passDate")}</small>
                <strong>{labelAt(selected, result.exit_time)}</strong>
              </div>
              <div className="replay-fact">
                <small>{t("replay.holding")}</small>
                <strong>{formatTradingDays(result.holding_bars)}</strong>
              </div>
              <div className="replay-fact">
                <small>{t("replay.turnReturn")}</small>
                <strong className={pnlClass(result.pnl_pct)}>{formatSignedPct(result.pnl_pct)}</strong>
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
