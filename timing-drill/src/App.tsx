import { useCallback, useEffect, useRef, useState } from "react";
import type { SeriesMarker, Time, UTCTimestamp } from "lightweight-charts";
import { advanceRound, createRound, decide, fetchBenchmark, viewRound } from "./api";
import { CandleChart } from "./components/CandleChart";
import { DecisionBar } from "./components/DecisionBar";
import { RevealPanel } from "./components/RevealPanel";
import { MA_LINES } from "./ma";
import { usePersistedState } from "./usePersistedState";
import type {
  Bar,
  BenchmarkInfo,
  DecisionResult,
  Market,
  RoundCreated,
  TimingMode,
  UserAction,
  ViewResponse,
} from "./types";

type Phase = "idle" | "loading" | "playing" | "long" | "revealed";

const MODES: { value: TimingMode; label: string; caption: string }[] = [
  { value: "1s", label: "1초", caption: "빠르게 감 잡기" },
  { value: "3s", label: "3초", caption: "여유 있게 보기" },
  { value: "5s", label: "5초", caption: "천천히 분석하기" },
  { value: "manual", label: "수동", caption: "봉을 직접 넘겨요" },
];

function speedLabel(mode: TimingMode): string {
  return mode === "manual" ? "수동 진행" : `1봉 = ${mode.replace("s", "")}초`;
}

const MARKET_LABELS: Record<Market, string> = {
  US: "미국", KR: "한국", JP: "일본", CN: "중국", HK: "홍콩", TW: "대만",
  IN: "인도", SG: "싱가포르", AU: "호주", DE: "독일", GB: "영국", FR: "프랑스",
  CH: "스위스", NL: "네덜란드", IT: "이탈리아", ES: "스페인", SE: "스웨덴",
  CA: "캐나다", BR: "브라질", MX: "멕시코", ZA: "남아프리카", ID: "인도네시아",
  TR: "튀르키예", NZ: "뉴질랜드",
};

const ASIAN_MARKETS: Market[] = ["JP", "CN", "HK", "TW", "IN", "SG", "ID", "TR"];
const EUROPEAN_MARKETS: Market[] = ["DE", "GB", "FR", "CH", "NL", "IT", "ES", "SE"];
const OCEANIAN_MARKETS: Market[] = ["AU", "NZ"];
const AMERICAS_MARKETS: Market[] = ["CA", "BR", "MX"];

function marketBadgeClass(market: Market | undefined): string {
  if (!market) return "hidden";
  if (market === "KR") return "kr";
  if (market === "US") return "us";
  if (ASIAN_MARKETS.includes(market)) return "asia";
  if (EUROPEAN_MARKETS.includes(market)) return "europe";
  if (OCEANIAN_MARKETS.includes(market)) return "oceania";
  if (AMERICAS_MARKETS.includes(market)) return "americas";
  if (market === "ZA") return "africa";
  return "global";
}

function buildResultMarkers(result: DecisionResult): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  if (result.entry_time && result.entry_price !== null) {
    markers.push({
      time: result.entry_time as UTCTimestamp,
      position: "atPriceBottom",
      shape: "arrowUp",
      color: "#3182f6",
      text: "매수",
      size: 2,
      price: result.entry_price,
    });
  }
  if (result.exit_time) {
    markers.push({
      time: result.exit_time as UTCTimestamp,
      position: "atPriceTop",
      shape: "arrowDown",
      color: isSell ? "#f04452" : "#8b95a1",
      text: isSell ? "매도" : "패스",
      size: 2,
      price: result.exit_price,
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

const INITIAL_CAPITAL_KRW = 10_000_000;
const TRADING_DAYS_PER_YEAR = 250;
/** 10년 챌린지 종료 시점. 거래일 2,500일 ≈ 10년. */
const GAME_TOTAL_DAYS = TRADING_DAYS_PER_YEAR * 10;
/** 벤치마크 조회 실패 시 쓰는 S&P 500 10년 가격 상승 추정치. */
const FALLBACK_BENCHMARK: BenchmarkInfo = {
  symbol: "SPY",
  name: "S&P 500 (추정)",
  years: 10,
  return_pct: 200,
  start_date: "",
  end_date: "",
};
/** 새 봉 조회가 여러 번 연달아 실패했을 때만 알려준다. 폴링은 계속 재시도한다. */
const POLL_ERROR = "새 봉을 불러오지 못했어요. 다시 연결할게요.";

function signedPct(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

export default function App() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [round, setRound] = useState<RoundCreated | null>(null);
  const [view, setView] = useState<ViewResponse | null>(null);
  const [bars, setBars] = useState<Bar[]>([]);
  const [markers, setMarkers] = useState<SeriesMarker<Time>[]>([]);
  const [revealView, setRevealView] = useState<"full" | "trade">("full");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 게임 시작 전에 고른 봉 진행 방식. 다음 라운드와 새로고침 후에도 유지한다.
  const [selectedMode, setSelectedMode] = usePersistedState<TimingMode>(
    "timing-drill:v1:mode",
    "1s",
    (value): value is TimingMode =>
      value === "1s" || value === "3s" || value === "5s" || value === "manual",
  );
  // 자산과 진행 일수는 라운드가 바뀌거나 새로고침해도 유지한다.
  const [capitalKrw, setCapitalKrw] = usePersistedState(
    "timing-drill:v1:capital",
    INITIAL_CAPITAL_KRW,
    (value): value is number =>
      typeof value === "number" && Number.isFinite(value) && value >= 0,
  );
  const [cumulativeDays, setCumulativeDays] = usePersistedState(
    "timing-drill:v1:days",
    0,
    (value): value is number =>
      typeof value === "number" && Number.isInteger(value) && value >= 0,
  );
  const [benchmark, setBenchmark] = useState<BenchmarkInfo>(FALLBACK_BENCHMARK);
  // view 폴링이 같은 결과를 여러 번 줘도 손익은 라운드당 한 번만 반영한다.
  const settledRoundsRef = useRef<Set<string>>(new Set());
  // 결정 요청 전에 시작된 view 응답이 새 상태를 덮어쓰지 않도록 구분한다.
  const decisionSeqRef = useRef(0);
  // 오류 배너의 '다시 시도하기'가 실패한 요청을 다시 보내도록 한다.
  const retryRef = useRef<() => void>(() => {});

  const startRound = useCallback(async (nextCapital?: number) => {
    setPhase("loading");
    setError(null);
    setRound(null);
    setView(null);
    setBars([]);
    setMarkers([]);
    setRevealView("full");
    try {
      const created = await createRound("1d", nextCapital ?? capitalKrw, selectedMode);
      setRound(created);
      // 최근 날짜가 뽑힌 라운드는 서버가 즉시 자동 매도했으므로 기다리지 않고 해답을 보여준다.
      if (created.result) {
        setBars(created.result.reveal_bars);
        setMarkers(buildResultMarkers(created.result));
        setView({
          status: "revealed",
          new_bars: [],
          current_price: created.result.exit_fill_price ?? created.result.exit_price,
          current_time: created.result.identity?.decision_time ?? "지금",
          elapsed_bars: created.result.holding_bars,
          remaining_bars: 0,
          entry_price: created.result.entry_price,
          result: created.result,
        });
        setPhase("revealed");
        return;
      }
      setBars(created.context_bars);
      setPhase("playing");
    } catch (err) {
      retryRef.current = () => void startRound(nextCapital);
      setError(messageOf(err));
      setPhase("idle");
    }
  }, [capitalKrw, selectedMode]);

  useEffect(() => {
    let cancelled = false;
    void fetchBenchmark()
      .then((info) => {
        if (!cancelled) setBenchmark(info);
      })
      .catch(() => {
        // 조회 실패 시 추정치를 그대로 사용해 승패 판정은 가능하게 둔다.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (phase !== "playing" && phase !== "long") return;
    // 수동 모드는 서버 시계가 봉을 밀어주지 않으므로 폴링하지 않는다.
    if (round?.mode === "manual") return;
    const roundId = round?.round_id;
    if (!roundId) return;

    let cancelled = false;
    let inFlight = false;
    let failures = 0;

    const poll = () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      const seq = decisionSeqRef.current;
      void viewRound(roundId)
        .then((res) => {
          if (cancelled || decisionSeqRef.current !== seq) return;
          failures = 0;
          setError((current) => (current === POLL_ERROR ? null : current));
          if (res.new_bars.length > 0) {
            setBars((previous) => [...previous, ...res.new_bars]);
          }
          if (res.result) setMarkers(buildResultMarkers(res.result));
          setView(res);
          setPhase(res.status);
        })
        .catch(() => {
          if (cancelled) return;
          // 폴링은 다음 주기에 자동으로 다시 시도한다. 연달아 실패할 때만 알려준다.
          failures += 1;
          if (failures === 4) {
            retryRef.current = () => {
              failures = 0;
              setError(null);
              poll();
            };
            setError(POLL_ERROR);
          }
        })
        .finally(() => {
          inFlight = false;
        });
    };

    const timer = window.setInterval(poll, 250);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [phase, round?.round_id, round?.mode]);

  const result = view?.result ?? null;
  const entryLabel = result ? labelAt(result.reveal_bars, result.entry_time) : null;
  const exitLabel = result ? labelAt(result.reveal_bars, result.exit_time) : null;
  const exitTitle =
    result && result.action !== "PASS" && result.action !== "AUTO_PASS" ? "매도가" : "패스가";

  useEffect(() => {
    if (!result || result.reveal_bars.length === 0) return;
    // 결정 후에만 실제 날짜·시간 축으로 바꿔 다시 그린다.
    setBars(result.reveal_bars);
  }, [result]);

  useEffect(() => {
    if (!result || !round || settledRoundsRef.current.has(round.round_id)) return;
    settledRoundsRef.current.add(round.round_id);
    // 플레이 없이 자동 청산된 라운드(구버전 분석기 응답)는 손익·일수에 반영하지 않는다.
    if (result.instant) return;
    setCapitalKrw((previous) => Math.max(0, previous + result.pnl_krw));
    // 구버전 분석기는 game_days를 보내지 않으므로 최소 1일만 인정한다.
    setCumulativeDays((previous) => previous + (result.game_days || 1));
  }, [result, round]);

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
      // 라운드를 버리지 않고 실패한 결정만 다시 시도할 수 있게 한다.
      retryRef.current = () => void handleDecide(action);
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAdvance = async () => {
    if (!round || round.mode !== "manual" || busy) return;
    const seq = decisionSeqRef.current;
    setBusy(true);
    setError(null);
    try {
      const res = await advanceRound(round.round_id);
      if (decisionSeqRef.current !== seq) return;
      if (res.new_bars.length > 0) {
        setBars((previous) => [...previous, ...res.new_bars]);
      }
      if (res.result) setMarkers(buildResultMarkers(res.result));
      setView(res);
      setPhase(res.status);
    } catch (err) {
      retryRef.current = () => void handleAdvance();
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

  const totalReturnPct = ((capitalKrw - INITIAL_CAPITAL_KRW) / INITIAL_CAPITAL_KRW) * 100;
  const returnTone = totalReturnPct > 0 ? "up" : totalReturnPct < 0 ? "down" : "";
  const slippagePct = round?.slippage_pct ?? 0.5;
  const gameOver = cumulativeDays >= GAME_TOTAL_DAYS;
  const gameProgressPct = Math.min(100, (cumulativeDays / GAME_TOTAL_DAYS) * 100);
  const isWinner = totalReturnPct > benchmark.return_pct;

  const identity = revealed ? result?.identity ?? null : null;
  const shownSymbol = identity?.symbol ?? "???";
  const shownName = identity?.name ?? "종목과 날짜는 결정 후 공개해요";
  const marketLabel = identity ? MARKET_LABELS[identity.market] : "비공개";
  const labelByTime = new Map(bars.map((bar) => [bar.time, bar.label]));

  const handleRestart = () => {
    settledRoundsRef.current.clear();
    setCapitalKrw(INITIAL_CAPITAL_KRW);
    setCumulativeDays(0);
    void startRound(INITIAL_CAPITAL_KRW);
  };

  return (
    <main className="app">
      <header className="page-header">
        <div>
          <p className="eyebrow">MOD practice · 모의 연습</p>
          <h1>타이밍 드릴</h1>
        </div>
        <p className="page-intro">
          미국·한국을 넘어 전 세계 증시에서 랜덤 종목과 시점을 뽑아요. 미래는 보이지 않아요. 봉 진행 속도를 골라 언제 사고 언제 팔지 연습해 보세요.
        </p>
      </header>

      <section className="account-bar" aria-label="누적 계좌">
        <span className="account-label">내 자산</span>
        <strong className="account-value">{capitalKrw.toLocaleString("ko-KR")}원</strong>
        <span className={`account-return ${returnTone}`}>누적 {signedPct(totalReturnPct)}</span>
        <span className="account-days">
          누적 <strong>{cumulativeDays.toLocaleString("ko-KR")}일</strong>
          <span className="account-days-total">
            {" "}
            / 약 10년({GAME_TOTAL_DAYS.toLocaleString("ko-KR")}일)
          </span>
        </span>
        <span className="account-note">
          S&P 500 10년 {signedPct(benchmark.return_pct)} · 슬리피지 {slippagePct}%
        </span>
      </section>
      <div
        className="game-progress"
        role="progressbar"
        aria-label="10년 챌린지 진행률"
        aria-valuenow={cumulativeDays}
        aria-valuemin={0}
        aria-valuemax={GAME_TOTAL_DAYS}
      >
        <div className="game-progress-fill" style={{ width: `${gameProgressPct}%` }} />
      </div>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setError(null);
              retryRef.current();
            }}
          >
            다시 시도하기
          </button>
        </div>
      )}

      {phase === "idle" && (
        <section className="start-card">
          <h2>어떤 속도로 연습할까요?</h2>
          <p>
            일봉 240봉(120일선 계산용 120봉 포함)을 과거 컨텍스트로 보여드리고, 전 세계 증시에서 종목을 고른 뒤 최대 10년 전까지 랜덤으로 시점을 골라요. 누적{" "}
            {GAME_TOTAL_DAYS.toLocaleString("ko-KR")}거래일(약 10년)을 채우면 게임이 끝나고, S&P 500
            10년 상승률보다 높으면 승리예요. 실제 주문은 나가지 않아요.
          </p>
          <div className="mode-select" role="radiogroup" aria-label="봉 진행 방식">
            {MODES.map((option) => (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={selectedMode === option.value}
                className={`mode-option ${selectedMode === option.value ? "selected" : ""}`}
                onClick={() => setSelectedMode(option.value)}
              >
                <strong>{option.label}</strong>
                <span>{option.caption}</span>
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
              <span className={`market-badge ${marketBadgeClass(identity?.market)}`}>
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

          <section className="chart-card">
            <div className="card-head">
              <h2>{round.interval_label} · {speedLabel(round.mode)}</h2>
              <span className="card-caption">
                {revealed
                  ? "해답 공개 — 봉에 마우스를 올리면 날짜·종가·내 가격 대비 등락률을 보여줘요"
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
              exitPrice={result?.exit_price ?? null}
              exitTitle={exitTitle}
              revealed={revealed}
              revealView={revealView}
              resetKey={`${round.round_id}:${revealed ? "revealed" : "play"}`}
              labelByTime={labelByTime}
              hoverTooltip={revealed && !!result}
              hoverBasePrice={result?.exit_price ?? null}
              hoverBaseLabel={exitTitle}
            />
          </section>

          <div className="action-slot" aria-live="polite">
            {revealed && result ? (
              <RevealPanel
                result={result}
                entryLabel={entryLabel}
                exitLabel={exitLabel}
                capitalKrw={capitalKrw}
                cumulativeDays={cumulativeDays}
                totalDays={GAME_TOTAL_DAYS}
                totalReturnPct={totalReturnPct}
                benchmark={benchmark}
                gameOver={gameOver}
                isWinner={isWinner}
                slippagePct={slippagePct}
                onNext={() => void startRound()}
                onRestart={handleRestart}
              />
            ) : (
              <DecisionBar
                status={holding ? "long" : "playing"}
                busy={busy}
                slippagePct={slippagePct}
                mode={round.mode}
                onDecide={(action) => void handleDecide(action)}
                onAdvance={() => void handleAdvance()}
              />
            )}
          </div>
        </>
      )}

      <footer>
        시드 1천만원 · 매수·매도 슬리피지 0.5% · 자산·일수는 라운드 간·새로고침 후에도 유지돼요
      </footer>
    </main>
  );
}
