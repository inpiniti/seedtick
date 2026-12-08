import { displayNickname, formatInteger, t, tierLabel, useLocale } from "../i18n";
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
  heading,
  onRecover,
  className = "",
}: RankProfileCardProps) {
  useLocale();
  const title = heading ?? t("tier.heading");

  if (!profile || !profile.registered) {
    return (
      <section
        className={`rank-card unregistered ${className}`.trim()}
        aria-label={t("tier.unregisteredAria")}
      >
        <div className="rank-card-head">
          <span className="rank-card-eyebrow">{title}</span>
          <span className="rank-card-badge muted">{t("tier.unregistered")}</span>
        </div>
        <p className="rank-card-empty">{t("tier.emptyBody")}</p>
        {onRecover && (
          <button type="button" className="rank-card-recover" onClick={onRecover}>
            {t("tier.recoverCta")}
          </button>
        )}
      </section>
    );
  }

  const progress = lpProgressPct(profile.lp_in_tier, profile.lp_to_next);
  const toNext =
    profile.lp_to_next === null
      ? t("tier.maxTier")
      : t("tier.lpToNext", { lp: formatInteger(profile.lp_to_next) });
  const name = displayNickname(profile.nickname ?? "");

  return (
    <section
      className={`rank-card ${className}`.trim()}
      aria-label={t("tier.cardAria", { name })}
    >
      <div className="rank-card-head">
        <span className="rank-card-eyebrow">{title}</span>
        <span className={`tier-badge ${tierClass(profile.tier)}`}>{tierLabel(profile.tier)}</span>
        {profile.at_risk && <span className="rank-card-flag risk">{t("tier.atRisk")}</span>}
      </div>

      <div className="rank-card-name">
        <strong>{name}</strong>
        <span>
          {profile.tier_rank !== null
            ? t("tier.rankOf", {
                rank: formatInteger(profile.tier_rank),
                total: formatInteger(profile.total_players),
              })
            : t("tier.firstRank")}
        </span>
      </div>

      <div
        className="rank-card-progress"
        aria-label={`${tierLabel(profile.tier)} ${formatInteger(profile.lp_in_tier)} LP`}
      >
        <div className="rank-card-progress-head">
          <span>
            <strong>{formatInteger(profile.lp_in_tier)}</strong> LP
          </span>
          <span>{toNext}</span>
        </div>
        <div
          className="rank-card-track"
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={t("tier.progressAria", { tier: tierLabel(profile.tier) })}
        >
          <i style={{ width: `${progress}%` }} />
        </div>
      </div>

      <div className="rank-card-stats">
        <span>
          {t("tier.played")} <strong>{t("tier.playedValue", { count: formatInteger(profile.games_played) })}</strong>
        </span>
        <span>
          {t("tier.wins")} <strong>{t("tier.winsValue", { count: formatInteger(profile.wins) })}</strong>
        </span>
        <span>
          {t("tier.streak")}{" "}
          <strong>
            {profile.win_streak > 0
              ? t("tier.streakValue", { count: formatInteger(profile.win_streak) })
              : "—"}
          </strong>
        </span>
        <span>
          {t("tier.peak")}{" "}
          <strong className={`tier-badge ${tierClass(profile.peak_tier)}`}>
            {tierLabel(profile.peak_tier)}
          </strong>
        </span>
      </div>
    </section>
  );
}
