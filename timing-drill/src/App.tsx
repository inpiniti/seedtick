import { useCallback, useEffect, useRef, useState } from "react";
import type { SeriesMarker, Time, UTCTimestamp } from "lightweight-charts";
import { createRound, decide, viewRound } from "./api";
import { CandleChart } from "./components/CandleChart";
import { DailyContextChart } from "./components/DailyContextChart";
import { DecisionBar } from "./components/DecisionBar";
import { RevealPanel } from "./components/RevealPanel";
import { MA_LINES } from "./ma";
import type { Bar, DecisionResult, Interval, RoundCreated, UserAction, ViewResponse } from "./types";

type Phase = "idle" | "loading" | "playing" | "long" | "revealed";

const INTERVAL_OPTIONS: { value: Interval; label: string; description: string }[] = [
  { value: "1m", label: "1분봉", description: "최근 7일에서 뽑아요" },
  { value: "5m", label: "5분봉", description: "최근 60일에서 뽑아요" },
  { value: "1d", label: "일봉", description: "최대 10년 전까지 뽑아요" },
];

function buildResultMarkers(result: DecisionResult): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  if (result.entry_time) {
    markers.push({
      time: result.entry_time as UTCTimestamp,
      position: "belowBar",
      shape: "arrowUp",
      color: "#3182f6",
      text: "매수",
      size: 2,
    });
  }
  if (result.exit_time) {
    const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
    markers.push({
      time: result.exit_time as UTCTimestamp,
      position: "aboveBar",
      shape: "arrowDown",
      color: isSell ? "#f04452" : "#8b95a1",
      text: isSell ? "매도" : "패스",
      size: 2,
    });
  }
  return markers;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "잠시 연결이 어려워요. 다시 시도해 주세요.";
}

function labelAt(bars: Bar[], time: number | null): string | null {
  if (time === null) return null;
  return bars.find((bar) => bar.time === time)?.label ?? null;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [round, setRound] = useState<RoundCreated | null>(null);
  const [view, setView] = useState<ViewResponse | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [markers, setMarkers] = useState<SeriesMarker<Time>[]>([]);
  const [revealView, setRevealView] = useState<"full" | "trade">("full");
  const [interval, setInterval] = useState<Interval>("5m");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 결정 요청 전에 시작된 view 응답이 새 상태를 덮어쓰지 않도록 구분한다.
  const decisionSeqRef = useRef(0);

  const startRound = useCallback(async () => {
    setPhase("loading");
    setError(null);
    setRound(null);
    setView(null);
    setBars([]);
    setMarkers([]);
    setRevealView("full");
    try {
      const created = await createRound(interval);
      setRound(created);
      setBars(created.context_bars);
      setPhase("playing");
    } catch (err) {
      setError(messageOf(err));
      setPhase("idle");
    }
  }, [interval]);

  useEffect(() => {
    if (phase !== "playing" && phase !== "long") return;
    const roundId = round?.round_id;
    if (!roundId) return;

    let cancelled = false;
    let inFlight = false;
    const timer = window.setInterval(() => {
      if (inFlight || cancelled) return;
      inFlight = true;
      const seq = decisionSeqRef.current;
      void viewRound(roundId)
        .then((res) => {
          if (cancelled || decisionSeqRef.current !== seq) return;
          if (res.new_bars.length > 0) {
            setBars((previous) => [...previous, ...res.new_bars]);
          }
          if (res.result) setMarkers(buildResultMarkers(res.result));
          setView(res);
          setPhase(res.status);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(messageOf(err));
        })
        .finally(() => {
          inFlight = false;
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [phase, round?.round_id]);

  const result = view?.result ?? null;
  const entryLabel = result ? labelAt(result.reveal_bars, result.entry_time) : null;
  const exitLabel = result ? labelAt(result.reveal_bars, result.exit_time) : null;

  useEffect(() => {
    if (!result || result.reveal_bars.length === 0) return;
    // 결정 후에만 실제 날짜·시간 축으로 바꿔 다시 그린다.
    setBars(result.reveal_bars);
  }, [result]);

  const handleDecide = async (action: UserAction) => {
    if (!round || busy) return;
    const seq = ++decisionSeqRef.current;
    setBusy(true);
    setError(null);
    try {
      const res = await decide(round.round_id, action);
      if (res.new_bars.length > 0) {
        setBars((previous) => [...previous, ...res.new_bars]);
      }
      if (action === "BUY" && res.status === "long") {
        const entryBar = res.new_bars[res.new_bars.length - 1] ?? bars[bars.length - 1];
        if (entryBar) {
          setMarkers((previous) => [
            ...previous,
            {
              time: entryBar.time as UTCTimestamp,
              position: "belowBar",
              shape: "arrowUp",
              color: "#3182f6",
              text: "매수",
              size: 2,
            },
          ]);
        }
      }
      if (res.result) setMarkers(buildResultMarkers(res.result));
      if (decisionSeqRef.current !== seq) return;
      setView(res);
      // 매수는 "long"을 유지해야 봉이 계속 흐르고 매도 버튼이 활성화된다.
      setPhase(res.status);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const currentPrice = view?.current_price ?? round?.decision_price ?? 0;
  const currentTime = view?.current_time ?? "지금";
  const remainingBars = view?.remaining_bars ?? round?.replay_bars ?? 0;
  const holding = phase === "long";
  const revealed = phase === "revealed";
  const docked = phase === "playing" || holding;

  const identity = revealed ? result?.identity ?? null : null;
  const shownSymbol = identity?.symbol ?? "???";
  const shownName = identity?.name ?? "종목과 날짜는 결정 후 공개해요";
  const marketLabel = identity ? (identity.market === "KR" ? "한국" : "미국") : "비공개";
  const labelByTime = new Map(bars.map((bar) => [bar.time, bar.label]));

  return (
    <main className={`app${docked ? " with-dock" : ""}`}>
      <header className="page-header">
        <div>
          <p className="eyebrow">MOD practice · 모의 연습</p>
          <h1>타이밍 드릴</h1>
        </div>
        <p className="page-intro">
          랜덤 종목, 랜덤 시점. 미래는 보이지 않아요. 1봉이 1초로 흐를 때 언제 사고 언제 팔지 연습해 보세요.
        </p>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="text-button" onClick={() => void startRound()}>
            다시 시도하기
          </button>
        </div>
      )}

      {phase === "idle" && (
        <section className="start-card">
          <h2>한 판 시작할까요?</h2>
          <p>봉 간격을 고르면 랜덤 종목과 시점을 골라요. 매수·매도·패스 버튼만 있고, 실제 주문은 나가지 않아요.</p>
          <div className="interval-picker" role="radiogroup" aria-label="봉 간격">
            {INTERVAL_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={interval === option.value}
                className={`interval-option${interval === option.value ? " active" : ""}`}
                onClick={() => setInterval(option.value)}
              >
                <strong>{option.label}</strong>
                <span>{option.description}</span>
              </button>
            ))}
          </div>
          <button type="button" className="action-button primary start-button" onClick={() => void startRound()}>
            연습 시작하기
          </button>
        </section>
      )}

      {phase === "loading" && (
        <section className="skeleton-card" aria-label="라운드를 준비하고 있어요">
          <div className="skeleton-line short" />
          <div className="skeleton-chart" />
          <p className="loading-note">랜덤 종목과 시점을 고르고 있어요…</p>
        </section>
      )}

      {round && phase !== "idle" && phase !== "loading" && (
        <>
          <section className="round-head">
            <div className="round-title">
              <strong className="symbol">{shownSymbol}</strong>
              <span className="stock-name">{shownName}</span>
              <span className={`market-badge ${identity?.market.toLowerCase() ?? "hidden"}`}>
                {marketLabel}
              </span>
            </div>
            <div className="round-stats">
              <span className="stat">
                <span className="stat-label">{revealed ? "선택 시점" : "경과 봉"}</span>
                <strong>{identity?.decision_time ?? currentTime}</strong>
              </span>
              <span className="stat">
                <span className="stat-label">현재가</span>
                <strong>{currentPrice.toLocaleString("ko-KR")}</strong>
              </span>
              <span className="stat">
                <span className="stat-label">남은 봉</span>
                <strong>{remainingBars.toLocaleString("ko-KR")}</strong>
              </span>
              <span className={`stat status-${phase}`}>
                <span className="stat-label">상태</span>
                <strong>{holding ? "보유 중" : revealed ? "해답 공개" : "관망 중"}</strong>
              </span>
            </div>
          </section>

          {round.interval !== "1d" && (
            <section className="daily-card">
              <div className="card-head">
                <h2>결정 시점까지의 큰 흐름</h2>
                <span className="card-caption">미래 일봉은 해답 후에 공개돼요</span>
              </div>
              <DailyContextChart dailyBars={round.daily_bars} resetKey={round.round_id} />
            </section>
          )}

          <section className="chart-card">
            <div className="card-head">
              <h2>{round.interval_label} · 1봉 = 1초</h2>
              <span className="card-caption">
                {revealed
                  ? "해답 공개 — 이후 흐름을 끝까지 확인해 보세요"
                  : "종목·날짜·미래 캔들은 결정 후 공개해요"}
              </span>
            </div>
            {revealed && (
              <div className="view-toggle" role="group" aria-label="차트 보기">
                <button
                  type="button"
                  className={revealView === "full" ? "active" : ""}
                  aria-pressed={revealView === "full"}
                  onClick={() => setRevealView("full")}
                >
                  전체 흐름
                </button>
                <button
                  type="button"
                  className={revealView === "trade" ? "active" : ""}
                  aria-pressed={revealView === "trade"}
                  onClick={() => setRevealView("trade")}
                >
                  매수·매도 확대
                </button>
              </div>
            )}
            <div className="ma-legend" aria-label="이동평균선">
              <span className="ma-legend-title">이평선</span>
              {MA_LINES.map((line) => (
                <span key={line.period} className="ma-legend-item">
                  <i style={{ backgroundColor: line.color }} />
                  {line.period}
                </span>
              ))}
            </div>
            <CandleChart
              bars={bars}
              markers={markers}
              entryPrice={view?.entry_price ?? result?.entry_price ?? null}
              revealed={revealed}
              revealView={revealView}
              resetKey={`${round.round_id}:${revealed ? "revealed" : "play"}`}
              labelByTime={labelByTime}
            />
          </section>

          <div aria-live="polite">
            {revealed && result ? (
              <RevealPanel
                result={result}
                entryLabel={entryLabel}
                exitLabel={exitLabel}
                onNext={() => void startRound()}
              />
            ) : (
              <DecisionBar
                status={holding ? "long" : "playing"}
                busy={busy}
                onDecide={(action) => void handleDecide(action)}
              />
            )}
          </div>
        </>
      )}

      <footer>시드 1천만원 · 모의 연습 · 저장되는 기록 없음</footer>
    </main>
  );
}
