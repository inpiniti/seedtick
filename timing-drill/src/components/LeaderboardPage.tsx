import { useEffect, useRef, useState } from "react";
import { fetchLeaderboard, fetchTierLeaderboard } from "../api";
import { getClientId } from "../clientId";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { useOdometer } from "../motion/useOdometer";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import { tierClass } from "../tier";
import type {
  ChallengeYears,
  LeaderboardPeriod,
  LeaderboardResponse,
  TierLeaderboardResponse,
  TimingMode,
} from "../types";
import { ThemeToggle } from "./ThemeToggle";

interface LeaderboardPageProps {
  initialYears: ChallengeYears;
  gameId: string | null;
  myNickname: string;
  onBack: () => void;
  onPlayerStats: (nickname: string) => void;
}

type Board = "records" | "tier";

const YEARS: { value: ChallengeYears; label: string }[] = [
  { value: 1, label: "1년" },
  { value: 3, label: "3년" },
  { value: 5, label: "5년" },
  { value: 10, label: "10년" },
];

const PERIODS: { value: LeaderboardPeriod; label: string }[] = [
  { value: "today", label: "오늘" },
  { value: "week", label: "이번 주" },
  { value: "month", label: "이번 달" },
  { value: "all", label: "전체" },
];

const MODE_LABEL: Record<TimingMode, string> = {
  "1s": "1초",
  "3s": "3초",
  "5s": "5초",
  manual: "수동",
};

function signed(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function relativeTime(iso: string): string {
  const elapsed = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(elapsed)) return "";
  const minutes = Math.floor(elapsed / 60_000);
  if (minutes < 1) return "방금 전";
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}일 전`;
  return new Date(iso).toLocaleDateString("ko-KR");
}

/** 순위표는 팝업이 아니라 100dvh를 채우는 독립 화면이다. 목록 수와 무관하게 상단 컨트롤 위치가 고정된다. */
export function LeaderboardPage({
  initialYears,
  gameId,
  myNickname,
  onBack,
  onPlayerStats,
}: LeaderboardPageProps) {
  const [board, setBoard] = useState<Board>("records");
  const [years, setYears] = useState<ChallengeYears>(initialYears);
  const [period, setPeriod] = useState<LeaderboardPeriod>("all");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [tierData, setTierData] = useState<TierLeaderboardResponse | null>(null);
  const [tierLoading, setTierLoading] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);
  const [tierRetryKey, setTierRetryKey] = useState(0);
  const pageRef = useRef<HTMLElement | null>(null);
  const boardTabsRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const filtersRef = useRef<HTMLDivElement | null>(null);
  const boardPillRef = useSlidingIndicator(boardTabsRef, "button.active", [board]);
  const yearsPillRef = useSlidingIndicator(tabsRef, "button.active", [years]);
  const periodPillRef = useSlidingIndicator(filtersRef, "button.active", [period]);

  // 요약 수치는 로딩 → 데이터 도착 시 0에서 목표값으로 카운트업한다.
  const summaryCountRef = useOdometer(
    data?.stats.count ?? 0,
    (value) => Math.round(value).toLocaleString("ko-KR"),
    0,
  );
  const summaryAvgRef = useOdometer(data?.stats.avg_return_pct ?? 0, signed, 0);
  const summaryWinRef = useOdometer(
    data?.stats.win_rate_pct ?? 0,
    (value) => `${value.toFixed(1)}%`,
    0,
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchLeaderboard(years, period, gameId)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "순위표를 불러오지 못했어요.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [years, period, gameId, retryKey]);

  useEffect(() => {
    if (board !== "tier") return;
    let cancelled = false;
    setTierLoading(true);
    setTierError(null);
    void getClientId()
      .then((clientId) => fetchTierLeaderboard(clientId))
      .then((res) => {
        if (!cancelled) setTierData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setTierError(err instanceof Error ? err.message : "누적 티어를 불러오지 못했어요.");
        }
      })
      .finally(() => {
        if (!cancelled) setTierLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [board, tierRetryKey]);

  // 페이지 진입: 헤더·탭·필터·요약 바를 리듬감 있게 스태거 슬라이드인한다.
  useGSAP(
    () => {
      const page = pageRef.current;
      if (!page || prefersReducedMotion()) return;
      gsap.fromTo(
        page.querySelectorAll(".lb-page-head > *, .lb-board-tabs, .lb-tabs, .lb-filter-row, .lb-summary"),
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, stagger: 0.06, duration: 0.46, ease: EASE.slide, clearProps: "transform,opacity" },
      );
    },
    { scope: pageRef },
  );

  useGSAP(
    () => {
      const page = pageRef.current;
      if (!page || prefersReducedMotion()) return;
      gsap.fromTo(
        page.querySelectorAll(".lb-row"),
        { x: 22, opacity: 0 },
        { x: 0, opacity: 1, stagger: 0.035, duration: 0.36, ease: "power3.out", clearProps: "transform,opacity" },
      );
      // 내 기록은 목록 정착 후 한 번 네온 펄스로 하이라이트한다.
      const mine = page.querySelector<HTMLElement>(".lb-row.mine");
      if (mine) {
        gsap.fromTo(
          mine,
          { boxShadow: "0 0 0 0 rgba(77, 141, 255, 0)" },
          {
            boxShadow: "0 0 22px 2px rgba(77, 141, 255, 0.42)",
            duration: 0.34,
            delay: 0.5,
            yoyo: true,
            repeat: 1,
            ease: "power2.out",
            clearProps: "boxShadow",
          },
        );
      }
    },
    { scope: pageRef, dependencies: [data?.entries, tierData?.entries], revertOnUpdate: true },
  );

  const tierMine = tierData?.entries.find((entry) => entry.is_mine) ?? null;

  return (
    <section className="lb-page" ref={pageRef} aria-label="타이밍 드릴 순위표">
      <header className="lb-page-head">
        <button
          type="button"
          className="lb-back"
          onClick={onBack}
          aria-label="이전 화면으로 돌아가기"
        >
          <span aria-hidden="true">←</span> 뒤로
        </button>
        <div className="lb-page-title">
          <h1>순위표</h1>
          <p>
            {board === "records"
              ? "로그인 없이 남긴 완주 기록이에요."
              : "닉네임에 연결된 누적 LP 순위예요."}
          </p>
        </div>
        <div className="lb-page-actions">
          <ThemeToggle />
        </div>
      </header>

      {/* 닉네임 검색·내 통계 진입. 로그인 없이 닉네임만으로 공개 프로필을 연다. */}
      <form
        className="lb-search"
        onSubmit={(event) => {
          event.preventDefault();
          const name = search.trim();
          if (name) onPlayerStats(name);
        }}
      >
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="닉네임으로 통계 보기"
          aria-label="닉네임 검색"
          maxLength={12}
        />
        <button type="submit" disabled={!search.trim()}>
          통계 보기
        </button>
        <button
          type="button"
          className="lb-search-mine"
          onClick={() => onPlayerStats(myNickname)}
          title="내 닉네임으로 통계 보기"
        >
          내 통계
        </button>
      </form>

      {/* 보드 전환: 완주 1판 기록 vs 닉네임 누적 티어 */}
      <div className="lb-board-tabs" ref={boardTabsRef} role="tablist" aria-label="순위표 종류">
        <span className="sliding-pill" ref={boardPillRef} aria-hidden="true" />
        <button
          type="button"
          role="tab"
          aria-selected={board === "records"}
          className={board === "records" ? "active" : ""}
          onClick={() => setBoard("records")}
        >
          완주 기록
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={board === "tier"}
          className={board === "tier" ? "active" : ""}
          onClick={() => setBoard("tier")}
        >
          누적 티어
        </button>
      </div>

      {board === "records" ? (
        <>
          {/* 1차 필터: 보드를 전환하는 언더라인 탭 */}
          <div className="lb-tabs" ref={tabsRef} role="group" aria-label="챌린지 기간">
            <span className="sliding-pill" ref={yearsPillRef} aria-hidden="true" />
            {YEARS.map((option) => (
              <button
                key={option.value}
                type="button"
                className={years === option.value ? "active" : ""}
                aria-pressed={years === option.value}
                onClick={() => setYears(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>

          {/* 2차 필터: 같은 보드 안에서 집계 범위를 좁히는 캡슐 칩 */}
          <div className="lb-filter-row">
            <span className="lb-filter-label">집계</span>
            <div className="lb-filters" ref={filtersRef} role="group" aria-label="집계 기간">
              <span className="sliding-pill" ref={periodPillRef} aria-hidden="true" />
              {PERIODS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={period === option.value ? "active" : ""}
                  aria-pressed={period === option.value}
                  onClick={() => setPeriod(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* 로딩 중에도 같은 높이를 유지해 탭 전환 시 리스트가 튀지 않는다. */}
          <div className="lb-summary" aria-live="polite">
            {data && !loading && !error ? (
              <>
                <span>
                  총 <strong ref={summaryCountRef}>{data.stats.count.toLocaleString("ko-KR")}</strong>건
                </span>
                <span>
                  평균 <strong ref={summaryAvgRef}>{signed(data.stats.avg_return_pct)}</strong>
                </span>
                <span>
                  승률 <strong ref={summaryWinRef}>{data.stats.win_rate_pct.toFixed(1)}%</strong>
                </span>
              </>
            ) : (
              <>
                <span className="lb-summary-skeleton" />
                <span className="lb-summary-skeleton" />
                <span className="lb-summary-skeleton" />
              </>
            )}
          </div>

          <div className="lb-list">
            {loading && (
              <div className="lb-placeholder" aria-label="불러오는 중">
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <div key={index} className="lb-skeleton" />
                ))}
              </div>
            )}

            {!loading && error && (
              <div className="lb-placeholder">
                <p>{error}</p>
                <button
                  type="button"
                  className="action-button secondary"
                  onClick={() => setRetryKey((key) => key + 1)}
                >
                  다시 시도하기
                </button>
              </div>
            )}

            {!loading && !error && data && data.entries.length === 0 && (
              <div className="lb-placeholder">
                <p>아직 이 기간의 기록이 없어요.</p>
                <p className="lb-hint">첫 기록을 남겨보세요!</p>
              </div>
            )}

            {!loading && !error && data && data.entries.length > 0 && (
              <ol className="lb-rows">
                {data.entries.map((entry) => (
                  <li key={entry.game_id} className={`lb-row ${entry.is_mine ? "mine" : ""}`}>
                    <span className="lb-rank">{entry.rank}</span>
                    <span className={`tier-badge ${tierClass(entry.tier)}`}>{entry.tier}</span>
                    <span className="lb-name">
                      <button
                        type="button"
                        className="lb-nickname-link"
                        onClick={() => onPlayerStats(entry.nickname)}
                        title={`${entry.nickname}의 통계 보기`}
                      >
                        <strong>{entry.nickname}</strong>
                      </button>
                      <small>
                        {MODE_LABEL[entry.speed_mode]} · 거래 {entry.trades_count}회 ·{" "}
                        {relativeTime(entry.created_at)}
                      </small>
                    </span>
                    <span className={`lb-return ${entry.is_win ? "up" : "down"}`}>
                      <strong>{signed(entry.total_return_pct)}</strong>
                      <small>{entry.is_win ? "승" : "패"}</small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {!loading && !error && data?.me && (
            <footer className="lb-me">
              내 순위 <strong>{data.me.rank}위</strong> / {data.me.total.toLocaleString("ko-KR")}명
              <span>상위 {data.me.percentile}%</span>
            </footer>
          )}
        </>
      ) : (
        <>
          <div className="lb-summary lb-summary-tier" aria-live="polite">
            <span>
              티어 플레이어 <strong>{(tierData?.total ?? 0).toLocaleString("ko-KR")}</strong>명
            </span>
            <span>닉네임을 등록한 기기만 집계돼요</span>
            <span>상위 LP가 1위</span>
          </div>

          <div className="lb-list">
            {tierLoading && (
              <div className="lb-placeholder" aria-label="불러오는 중">
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <div key={index} className="lb-skeleton" />
                ))}
              </div>
            )}

            {!tierLoading && tierError && (
              <div className="lb-placeholder">
                <p>{tierError}</p>
                <button
                  type="button"
                  className="action-button secondary"
                  onClick={() => setTierRetryKey((key) => key + 1)}
                >
                  다시 시도하기
                </button>
              </div>
            )}

            {!tierLoading && !tierError && tierData && tierData.entries.length === 0 && (
              <div className="lb-placeholder">
                <p>아직 누적 티어가 있는 플레이어가 없어요.</p>
                <p className="lb-hint">챌린지를 완주하고 닉네임을 등록하면 여기에 이름이 올라가요.</p>
              </div>
            )}

            {!tierLoading && !tierError && tierData && tierData.entries.length > 0 && (
              <ol className="lb-rows">
                {tierData.entries.map((entry) => (
                  <li
                    key={`${entry.rank}-${entry.nickname}`}
                    className={`lb-row lb-tier-row ${entry.is_mine ? "mine" : ""}`}
                  >
                    <span className="lb-rank">{entry.rank}</span>
                    <span className={`tier-badge ${tierClass(entry.tier)}`}>{entry.tier}</span>
                    <span className="lb-name">
                      <button
                        type="button"
                        className="lb-nickname-link"
                        onClick={() => onPlayerStats(entry.nickname)}
                        title={`${entry.nickname}의 통계 보기`}
                      >
                        <strong>{entry.nickname}</strong>
                      </button>
                      <small>
                        {entry.games_played}판 · {entry.wins}승 · 최고 {entry.peak_tier}
                      </small>
                    </span>
                    <span className="lb-tier-lp">
                      <strong>{entry.rating} LP</strong>
                      <small>
                        {entry.lp_in_tier} LP
                        {entry.win_streak > 0 ? ` · ${entry.win_streak}연승` : ""}
                      </small>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </div>

          {!tierLoading && !tierError && tierMine && (
            <footer className="lb-me">
              내 티어 <strong>{tierMine.rank}위</strong> /{" "}
              {(tierData?.total ?? 0).toLocaleString("ko-KR")}명
              <span>{tierMine.tier} · {tierMine.rating} LP</span>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
