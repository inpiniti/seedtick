"""누적 티어(랭크) 산정 순수 함수.

단판 성과(승패·연환산 초과수익)는 "등급"으로만 쓰고, 플레이어를 따라다니는
티어는 여기서 정의한 LP 규칙으로 올리거나 내린다. 모든 함수는 부수 효과가
없어 경계값을 pytest로 전수 검증할 수 있다.
"""
from __future__ import annotations

import hashlib
import random
import string
from dataclasses import dataclass, replace
from typing import Literal

from app.domains.timing.grading import ChallengeYears, Tier

MatchGrade = Literal["압승", "대승", "우수", "승리", "석패", "패배", "완패"]

# 닉네임을 정하지 않은 상태. 이 값으로는 티어가 쌓이지 않는다.
DEFAULT_NICKNAMES: tuple[str, ...] = ("아무개", "홍길동", "익명", "게스트")

# (티어, 구간 시작 rating, 구간 끝 rating) — 끝이 None이면 상한 없음.
TIER_BANDS: tuple[tuple[Tier, int, int | None], ...] = (
    ("브론즈", 0, 99),
    ("실버", 100, 199),
    ("골드", 200, 299),
    ("플래티넘", 300, 399),
    ("다이아몬드", 400, 499),
    ("마스터", 500, 699),
    ("챌린저", 700, None),
)

TIER_INDEX: dict[Tier, int] = {tier: index for index, (tier, _, _) in enumerate(TIER_BANDS)}

# 승리 LP 구성 요소.
WIN_BASE_LP = 24
EXCESS_BONUS_LP: tuple[tuple[float, int], ...] = ((15.0, 18), (8.0, 12), (3.0, 6))
STREAK_BONUS_LP: tuple[int, int, int, int, int] = (0, 0, 6, 14, 25)  # 1연승, 2, 3, 4, 5+

# 패배 LP 구성 요소.
LOSS_BASE_LP = 18
YEAR_WIN_MULTIPLIER: dict[ChallengeYears, float] = {1: 0.8, 3: 1.0, 5: 1.25, 10: 1.5}
YEAR_LOSS_MULTIPLIER: dict[ChallengeYears, float] = {1: 0.85, 3: 1.0, 5: 1.0, 10: 1.0}
TIER_DIFFICULTY: dict[Tier, float] = {
    "브론즈": 0.7,
    "실버": 0.85,
    "골드": 1.0,
    "플래티넘": 1.1,
    "다이아몬드": 1.2,
    "마스터": 1.3,
    "챌린저": 1.4,
}
PLACEMENT_WIN_MULTIPLIER = 1.35
PLACEMENT_LOSS_MULTIPLIER = 0.6
PLACEMENT_GAMES = 3

# 중도 포기(1회 이상 매매 확정 후 새 챌린지 시작) 페널티.
ABANDON_LP_PENALTY = 12

RECOVERY_CODE_PREFIX = "TD"


@dataclass(frozen=True)
class PlayerRating:
    """티어 산정에 필요한 플레이어 상태(순수 값 객체)."""

    rating: int = 0
    tier: Tier = "브론즈"
    win_streak: int = 0
    max_win_streak: int = 0
    games_played: int = 0
    wins: int = 0
    demotion_shield: int = 0

    @property
    def tier_floor(self) -> int:
        return band_floor(self.tier)

    @property
    def lp_in_tier(self) -> int:
        return self.rating - self.tier_floor

    @property
    def lp_to_next(self) -> int | None:
        ceiling = band_ceiling(self.tier)
        return None if ceiling is None else ceiling + 1 - self.rating


@dataclass(frozen=True)
class LpBreakdown:
    """LP 증감 내역. 결과 화면의 칩에 그대로 노출한다."""

    base: int
    excess_bonus: int = 0
    streak_bonus: int = 0
    streak: int = 0
    loss_adjust: int = 0
    year_multiplier: float = 1.0
    tier_multiplier: float = 1.0
    placement_multiplier: float = 1.0
    total: int = 0

    def chips(self) -> list[str]:
        result = [f"기본 {signed(self.base)}"]
        if self.excess_bonus:
            result.append(f"초과수익 +{self.excess_bonus}")
        if self.streak_bonus and self.streak >= 2:
            result.append(f"{self.streak}연승 +{self.streak_bonus}")
        if self.loss_adjust:
            result.append(f"손실 보정 {signed(self.loss_adjust)}")
        if self.placement_multiplier != 1.0:
            result.append(f"배치 ×{self.placement_multiplier:g}")
        return result


@dataclass(frozen=True)
class MatchOutcome:
    """한 판 반영 후의 티어 상태와 연출 플래그."""

    before: PlayerRating
    after: PlayerRating
    grade: MatchGrade
    lp_delta: int
    breakdown: LpBreakdown
    promoted: bool = False
    demoted: bool = False
    at_risk: bool = False


def signed(value: int) -> str:
    return f"+{value}" if value > 0 else str(value)


def is_default_nickname(nickname: str | None) -> bool:
    """디폴트 닉네임(빈 값 포함) 여부. 여기서는 티어를 쌓지 않는다."""
    if nickname is None or not nickname.strip():
        return True
    return nickname.strip().casefold() in {name.casefold() for name in DEFAULT_NICKNAMES}


def band_floor(tier: Tier) -> int:
    for name, low, _ in TIER_BANDS:
        if name == tier:
            return low
    return 0


def band_ceiling(tier: Tier) -> int | None:
    for name, _, high in TIER_BANDS:
        if name == tier:
            return high
    return None


def tier_of_rating(rating: int) -> Tier:
    """누적 점수 → 티어. rating은 0 이상으로 클램프한다."""
    score = max(0, int(rating))
    for name, low, high in TIER_BANDS:
        if score >= low and (high is None or score <= high):
            return name
    return "챌린저"


def match_grade(
    is_win: bool,
    excess_cagr_pct: float,
    total_return_pct: float,
) -> MatchGrade:
    """단판 성과 등급. 승리는 초과수익, 패배는 원금 방어 여부로 나눈다."""
    if is_win:
        if excess_cagr_pct >= 15:
            return "압승"
        if excess_cagr_pct >= 8:
            return "대승"
        if excess_cagr_pct >= 3:
            return "우수"
        return "승리"
    if total_return_pct >= 0:
        return "석패"
    if total_return_pct < -30:
        return "완패"
    return "패배"


def _streak_bonus(streak: int) -> int:
    """이번 판을 포함한 연승 수에 따른 보너스."""
    if streak >= 5:
        return STREAK_BONUS_LP[4]
    return STREAK_BONUS_LP[min(max(streak, 1), 4)]


def win_lp_detail(
    grade: MatchGrade,
    years: ChallengeYears,
    win_streak: int,
    games_played: int,
) -> LpBreakdown:
    excess = next((bonus for threshold, bonus in EXCESS_BONUS_LP if grade in ("압승", "대승", "우수") and _grade_threshold(grade) >= threshold), 0)
    streak = _streak_bonus(win_streak)
    placement = PLACEMENT_WIN_MULTIPLIER if games_played < PLACEMENT_GAMES else 1.0
    year = YEAR_WIN_MULTIPLIER.get(years, 1.0)
    raw = WIN_BASE_LP + excess + streak
    total = round(raw * year * placement)
    return LpBreakdown(
        base=WIN_BASE_LP,
        excess_bonus=excess,
        streak_bonus=streak,
        streak=win_streak,
        year_multiplier=year,
        placement_multiplier=placement,
        total=total,
    )


def _grade_threshold(grade: MatchGrade) -> float:
    return {"압승": 15.0, "대승": 8.0, "우수": 3.0}.get(grade, 0.0)  # type: ignore[return-value]


def loss_lp_detail(
    grade: MatchGrade,
    years: ChallengeYears,
    tier: Tier,
    games_played: int,
) -> LpBreakdown:
    adjust = {"석패": -4, "패배": 0, "완패": 8}.get(grade, 0)  # type: ignore[assignment]
    year = YEAR_LOSS_MULTIPLIER.get(years, 1.0)
    difficulty = TIER_DIFFICULTY.get(tier, 1.0)
    placement = PLACEMENT_LOSS_MULTIPLIER if games_played < PLACEMENT_GAMES else 1.0
    raw = LOSS_BASE_LP + adjust
    total = -round(raw * difficulty * year * placement)
    return LpBreakdown(
        base=LOSS_BASE_LP,
        loss_adjust=adjust,
        year_multiplier=year,
        tier_multiplier=difficulty,
        placement_multiplier=placement,
        total=total,
    )


def lp_detail(
    grade: MatchGrade,
    years: ChallengeYears,
    before: PlayerRating,
) -> LpBreakdown:
    is_win = grade in ("압승", "대승", "우수", "승리")
    if is_win:
        return win_lp_detail(grade, years, before.win_streak + 1, before.games_played)
    return loss_lp_detail(grade, years, before.tier, before.games_played)


def apply_match(
    before: PlayerRating,
    grade: MatchGrade,
    years: ChallengeYears,
) -> MatchOutcome:
    """한 판의 결과를 누적 티어에 반영한 새 상태를 돌려준다(원본은 변경하지 않음)."""
    detail = lp_detail(grade, years, before)
    is_win = grade in ("압승", "대승", "우수", "승리")
    delta = detail.total

    next_streak = before.win_streak + 1 if is_win else 0
    after = replace(
        before,
        win_streak=next_streak,
        max_win_streak=max(before.max_win_streak, next_streak),
        games_played=before.games_played + 1,
        wins=before.wins + (1 if is_win else 0),
    )

    raw_rating = max(0, before.rating + delta)
    raw_tier = tier_of_rating(raw_rating)
    promoted = TIER_INDEX.get(raw_tier, 0) > TIER_INDEX.get(before.tier, 0)
    demoted = TIER_INDEX.get(raw_tier, 0) < TIER_INDEX.get(before.tier, 0)

    shield = before.demotion_shield
    at_risk = False
    if demoted:
        # 승급 직후 보호막이 있으면 1회 구제하고 해당 티어 0 LP에 머문다.
        if shield > 0:
            shield -= 1
            raw_rating = band_floor(before.tier)
            raw_tier = before.tier
            demoted = False
            at_risk = True
        # 바닥 위에서 처음 떨어지면 즉시 강등하지 않고 0 LP에서 1회 방어한다.
        elif before.rating > band_floor(before.tier):
            raw_rating = band_floor(before.tier)
            raw_tier = before.tier
            demoted = False
            at_risk = True
        else:
            shield = 0

    if promoted:
        shield = 1
    elif at_risk:
        # 강등 위기 상태는 이미 바닥이므로 별도 보호막은 주지 않는다(무한 방어 방지).
        pass

    after = replace(after, rating=raw_rating, tier=raw_tier, demotion_shield=shield)
    effective_delta = raw_rating - before.rating
    return MatchOutcome(
        before=before,
        after=after,
        grade=grade,
        lp_delta=effective_delta,
        breakdown=replace(detail, total=effective_delta),
        promoted=promoted,
        demoted=demoted,
        at_risk=at_risk,
    )


def preview_match(
    before: PlayerRating,
    grade: MatchGrade,
    years: ChallengeYears,
) -> MatchOutcome:
    """닉네임 등록 전 미리보기. apply_match와 같은 규칙을 쓰되 상태를 저장하지 않는다."""
    return apply_match(before, grade, years)


def apply_abandon(before: PlayerRating) -> PlayerRating:
    """중도 포기 페널티: LP 차감 + 연승 초기화(연패 가중치는 두지 않는다)."""
    rating = max(0, before.rating - ABANDON_LP_PENALTY)
    return replace(
        before,
        rating=rating,
        tier=tier_of_rating(rating),
        win_streak=0,
        demotion_shield=0,
    )


def generate_recovery_code() -> str:
    """TD-XXXXXX-K 형식의 복구 코드. 서버에는 해시만 저장한다."""
    middle = "".join(random.SystemRandom().choice(string.digits) for _ in range(6))
    tail = random.SystemRandom().choice(string.ascii_uppercase + string.digits)
    return f"{RECOVERY_CODE_PREFIX}-{middle}-{tail}"


def recovery_hash(code: str) -> str:
    return hashlib.sha256(code.strip().upper().encode("utf-8")).hexdigest()


def verify_recovery_code(code: str, expected_hash: str | None) -> bool:
    if not expected_hash or not code:
        return False
    import hmac

    return hmac.compare_digest(recovery_hash(code), expected_hash)
