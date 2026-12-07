import { useState } from "react";
import { tierClass, tierOf } from "../tier";
import type { BenchmarkInfo, ChallengeYears, RecordResponse } from "../types";

interface FinishPanelProps {
  years: ChallengeYears;
  nickname: string;
  record: RecordResponse | null;
  busy: boolean;
  error: string | null;
  totalReturnPct: number;
  benchmark: BenchmarkInfo;
  cumulativeDays: number;
  tradesCount: number;
  winTradesCount: number;
  onSaveNickname: (name: string) => void;
  onRetryRecord: () => void;
  onLeaderboard: () => void;
  onRestart: () => void;
}

function signed(value: number, suffix = "%"): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

export function FinishPanel({
  years,
  nickname,
  record,
  busy,
  error,
  totalReturnPct,
  benchmark,
  cumulativeDays,
  tradesCount,
  winTradesCount,
  onSaveNickname,
  onRetryRecord,
  onLeaderboard,
  onRestart,
}: FinishPanelProps) {
  const [name, setName] = useState(nickname);
  const tier = record?.record.tier ?? tierOf(totalReturnPct, benchmark.return_pct, years);
  const isWin = record?.record.is_win ?? totalReturnPct > benchmark.return_pct;
  const alphaPct = record?.record.alpha_pct ?? totalReturnPct - benchmark.return_pct;
  const winRate = tradesCount > 0 ? Math.round((winTradesCount / tradesCount) * 100) : 0;
  const savedName = record?.record.nickname;
  const changed = savedName !== undefined && name.trim() !== savedName;

  return (
    <section className={`finish-card ${isWin ? "win" : "lose"}`} aria-label="완주 결과">
      <div className="finish-head">
        <span className="game-over-label">{years}년 완주 결과</span>
        <strong className={`tier-badge large ${tierClass(tier)}`}>{tier}</strong>
      </div>
      <strong className={`game-over-verdict ${isWin ? "up" : "down"}`}>
        {isWin ? "승리" : "패배"}
      </strong>
      <p className="game-over-compare">
        내 누적 수익률 <strong>{signed(totalReturnPct)}</strong> vs S&P 500 {years}년{" "}
        <strong>{signed(benchmark.return_pct)}</strong>
      </p>
      <p className="game-over-note">
        {benchmark.name} 기준 · 누적 {cumulativeDays.toLocaleString("ko-KR")}일 · 초과 수익{" "}
        <strong>{signed(alphaPct)}</strong>
      </p>

      <div className="finish-stats">
        <span>
          총 거래 <strong>{tradesCount}회</strong>
        </span>
        <span>
          매수 승률 <strong>{winRate}%</strong>
        </span>
        <span>
          플레이 라운드 <strong>{record?.record.rounds_played ?? "—"}</strong>
        </span>
      </div>

      {error ? (
        <div className="finish-error" role="alert">
          <span>{error}</span>
          <button type="button" className="text-button" onClick={onRetryRecord}>
            다시 기록하기
          </button>
        </div>
      ) : (
        <div className="nickname-row">
          <label htmlFor="finish-nickname">닉네임</label>
          <input
            id="finish-nickname"
            type="text"
            maxLength={12}
            value={name}
            placeholder="비우면 아무개로 기록돼요"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && changed && !busy) onSaveNickname(name);
            }}
          />
          <button
            type="button"
            className="action-button secondary"
            disabled={busy || !changed}
            onClick={() => onSaveNickname(name)}
          >
            {busy ? "저장 중…" : "이름 저장하기"}
          </button>
        </div>
      )}

      {record?.my_rank && (
        <p className="finish-rank">
          {record.my_rank.percentile <= 10 ? "🏆 " : ""}내 순위{" "}
          <strong>{record.my_rank.rank}위</strong> / {record.my_rank.total.toLocaleString("ko-KR")}명
          <span>(상위 {record.my_rank.percentile}%)</span>
        </p>
      )}
      {!record && !busy && !error && <p className="finish-rank">기록을 남기고 있어요…</p>}
      {record && !error && <p className="finish-note">승·패 모두 기록돼요. 언제든 닉네임을 바꿀 수 있어요.</p>}

      <div className="finish-actions">
        <button type="button" className="action-button secondary" onClick={onLeaderboard}>
          순위표 보기
        </button>
        <button type="button" className="action-button primary" onClick={onRestart}>
          새 게임 시작하기
        </button>
      </div>
    </section>
  );
}
