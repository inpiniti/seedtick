import { useEffect, useRef, useState } from "react";
import { fetchLeaderboard } from "../api";
import { gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { tierClass } from "../tier";
import type {
  ChallengeYears,
  LeaderboardPeriod,
  LeaderboardResponse,
  TimingMode,
} from "../types";

interface LeaderboardModalProps {
  open: boolean;
  onClose: () => void;
  initialYears: ChallengeYears;
  gameId: string | null;
}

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

export function LeaderboardModal({ open, onClose, initialYears, gameId }: LeaderboardModalProps) {
  const [years, setYears] = useState<ChallengeYears>(initialYears);
  const [period, setPeriod] = useState<LeaderboardPeriod>("all");
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const sheetRef = useRef<HTMLElement | null>(null);

  useGSAP(
    () => {
      if (!open || !sheetRef.current || prefersReducedMotion()) return;
      gsap.fromTo(
        sheetRef.current.querySelectorAll(".lb-row"),
        { x: 22, opacity: 0 },
        { x: 0, opacity: 1, stagger: 0.035, duration: 0.36, ease: "power3.out" },
      );
    },
    { scope: sheetRef, dependencies: [open, data?.entries], revertOnUpdate: true },
  );

  useEffect(() => {
    if (open) setYears(initialYears);
  }, [open, initialYears]);

  useEffect(() => {
    if (!open) return;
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
  }, [open, years, period, gameId, retryKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="lb-overlay" onMouseDown={onClose}>
      <section
        className="lb-sheet"
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="타이밍 드릴 순위표"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="lb-head">
          <div>
            <h2>순위표</h2>
            <p>로그인 없이 남긴 완주 기록이에요.</p>
          </div>
          <button type="button" className="lb-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </header>

        <div className="lb-tabs" role="group" aria-label="게임 기간">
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

        <div className="lb-filters" role="group" aria-label="집계 기간">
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

        {!error && data && !loading && (
          <div className="lb-summary">
            <span>
              총 <strong>{data.stats.count.toLocaleString("ko-KR")}</strong>건
            </span>
            <span>
              평균 <strong>{signed(data.stats.avg_return_pct)}</strong>
            </span>
            <span>
              승률 <strong>{data.stats.win_rate_pct.toFixed(1)}%</strong>
            </span>
          </div>
        )}

        <div className="lb-list">
          {loading && (
            <div className="lb-placeholder" aria-label="불러오는 중">
              {[0, 1, 2, 3, 4].map((index) => (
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
                <li
                  key={entry.game_id}
                  className={`lb-row ${entry.is_mine ? "mine" : ""}`}
                >
                  <span className="lb-rank">{entry.rank}</span>
                  <span className={`tier-badge ${tierClass(entry.tier)}`}>{entry.tier}</span>
                  <span className="lb-name">
                    <strong>{entry.nickname}</strong>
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
      </section>
    </div>
  );
}
