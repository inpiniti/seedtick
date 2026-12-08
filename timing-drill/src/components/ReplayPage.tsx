import { useEffect, useMemo, useRef, useState } from "react";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { MARKET_LABELS, marketBadgeClass } from "../markets";
import { buildResultMarkers } from "../markers";
import { actionLabel, labelAt, lessonOf, signedPct, type ReplayRecord } from "../replay";
import { CandleChart } from "./CandleChart";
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
  const markers = useMemo(() => (selected ? buildResultMarkers(selected.result) : []), [selected]);
  const lesson = useMemo(() => (selected ? lessonOf(selected) : null), [selected]);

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
    <section className="replay-page" ref={pageRef} aria-label="내 플레이 기록">
      <header className="replay-head">
        <div className="replay-head-copy">
          <h1>내 플레이 기록</h1>
          <p>
            결정한 종목과 매수·매도 시점을 결과 화면처럼 다시 볼 수 있어요. 기록은 서버로 보내지 않고 이 브라우저에만 남아요.
          </p>
        </div>
        <div className="replay-head-actions">
          <ThemeToggle />
          <button
            type="button"
            className="action-button secondary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onBack}
          >
            게임으로 돌아가기
          </button>
        </div>
      </header>

      {records.length === 0 || !selected || !result || !identity ? (
        <div className="replay-empty">
          <span className="replay-empty-icon" aria-hidden="true">📼</span>
          <h2>아직 저장된 라운드가 없어요</h2>
          <p>라운드를 하나 끝내면 여기에 기록이 쌓여요. 서버로 올리지 않고 이 기기에만 보관해요.</p>
          <button
            type="button"
            className="action-button primary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onBack}
          >
            게임 시작하기
          </button>
        </div>
      ) : (
        <>
          <div className="replay-list" aria-label="저장된 라운드">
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
                      {MARKET_LABELS[item.market]}
                    </span>
                  </span>
                  <span className="replay-item-name">{item.name}</span>
                  <span className="replay-item-meta">
                    {item.decision_time} · {actionLabel(record.result.action)}
                  </span>
                  <span className={`replay-item-return ${pnlClass(record.result.pnl_pct)}`}>
                    {signedPct(record.result.pnl_pct)}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="replay-detail">
            <div className="replay-detail-head">
              <div className="replay-detail-title">
                <span className={`market-badge ${marketBadgeClass(identity.market)}`}>
                  {MARKET_LABELS[identity.market]}
                </span>
                <strong>{identity.symbol}</strong>
                <span>{identity.name}</span>
              </div>
              <span className="replay-decided">{identity.decision_time}에 선택</span>
            </div>

            <div className="replay-chart-card">
              <CandleChart
                bars={bars}
                markers={markers}
                entryPrice={result.entry_price}
                exitPrice={result.exit_price}
                exitTitle={isSell ? "매도가" : "패스가"}
                revealed
                revealView={revealView}
                onRevealView={setRevealView}
                resetKey={`record:${selected.roundId}`}
                labelByTime={labelByTime}
                hoverTooltip
                hoverBasePrice={result.exit_price}
                hoverBaseLabel={isSell ? "매도가" : "패스가"}
                paused={false}
                canPause={false}
                pauseBusy={false}
                onTogglePause={() => {}}
              />
            </div>

            <div className="replay-facts">
              <div className="replay-fact">
                <small>매수일</small>
                <strong>{result.entry_time !== null ? labelAt(selected, result.entry_time) : "매수 없음"}</strong>
              </div>
              <div className="replay-fact">
                <small>{isSell ? "매도일" : "패스한 날"}</small>
                <strong>{labelAt(selected, result.exit_time)}</strong>
              </div>
              <div className="replay-fact">
                <small>보유 기간</small>
                <strong>{result.holding_bars.toLocaleString("ko-KR")}거래일</strong>
              </div>
              <div className="replay-fact">
                <small>이번 턴 수익률</small>
                <strong className={pnlClass(result.pnl_pct)}>{signedPct(result.pnl_pct)}</strong>
              </div>
            </div>

            {lesson && (
              <div className={`replay-lesson ${lesson.tone}`} aria-live="polite">
                <span className="replay-lesson-label">돌아보기</span>
                <strong>{lesson.title}</strong>
                <p>{lesson.detail}</p>
                <div className="replay-lesson-range">
                  <span>이후 최고 <b className="up">{signedPct(lesson.bestPct)}</b></span>
                  <span>이후 최저 <b className="down">{signedPct(lesson.worstPct)}</b></span>
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
