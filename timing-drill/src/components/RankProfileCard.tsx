import { lpProgressPct, tierClass } from "../tier";
import type { RankProfile } from "../types";

interface RankProfileCardProps {
  profile: RankProfile | null;
  heading?: string;
  /** 미등록 상태에서 복구 코드 입력을 열 수 있는 버튼. */
  onRecover?: () => void;
  className?: string;
}

/**
 * 이 기기에 연결된 누적 티어 카드. 로비와 공개 통계에서 같은 표기를 쓴다.
 * 랭크는 닉네임을 등록한 뒤부터 쌓이며, 미등록 기기는 안내 문구를 보여준다.
 */
export function RankProfileCard({
  profile,
  heading = "내 누적 티어",
  onRecover,
  className = "",
}: RankProfileCardProps) {
  if (!profile || !profile.registered) {
    return (
      <section className={`rank-card unregistered ${className}`.trim()} aria-label="누적 티어 안내">
        <div className="rank-card-head">
          <span className="rank-card-eyebrow">{heading}</span>
          <span className="rank-card-badge muted">미등록</span>
        </div>
        <p className="rank-card-empty">
          아직 이 기기에 연결된 닉네임이 없어요. 챌린지를 완주하고 닉네임을 등록하면 티어와
          전적이 계속 쌓여요.
        </p>
        {onRecover && (
          <button type="button" className="rank-card-recover" onClick={onRecover}>
            기존 닉네임 복구하기
          </button>
        )}
      </section>
    );
  }

  const progress = lpProgressPct(profile.lp_in_tier, profile.lp_to_next);
  const toNext =
    profile.lp_to_next === null
      ? "최고 티어"
      : `다음 티어까지 ${profile.lp_to_next} LP`;

  return (
    <section className={`rank-card ${className}`.trim()} aria-label={`${profile.nickname} 누적 티어`}>
      <div className="rank-card-head">
        <span className="rank-card-eyebrow">{heading}</span>
        <span className={`tier-badge ${tierClass(profile.tier)}`}>{profile.tier}</span>
        {profile.at_risk && <span className="rank-card-flag risk">강등 위기</span>}
      </div>

      <div className="rank-card-name">
        <strong>{profile.nickname}</strong>
        <span>
          {profile.tier_rank !== null
            ? `${profile.total_players.toLocaleString("ko-KR")}명 중 ${profile.tier_rank}위`
            : "첫 랭크"}
        </span>
      </div>

      <div className="rank-card-progress" aria-label={`${profile.tier} ${profile.lp_in_tier} LP`}>
        <div className="rank-card-progress-head">
          <span>
            <strong>{profile.lp_in_tier}</strong> LP
          </span>
          <span>{toNext}</span>
        </div>
        <div
          className="rank-card-track"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`${profile.tier} 진행률`}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="rank-card-stats">
        <span>
          완주 <strong>{profile.games_played}판</strong>
        </span>
        <span>
          승리 <strong>{profile.wins}승</strong>
        </span>
        <span>
          연승 <strong>{profile.win_streak > 0 ? `${profile.win_streak}연승` : "—"}</strong>
        </span>
        <span>
          최고 <strong className={`tier-badge ${tierClass(profile.peak_tier)}`}>{profile.peak_tier}</strong>
        </span>
      </div>
    </section>
  );
}
