"""타이밍 드릴 최종 등급(티어) 산정 순수 함수.

기간이 달라도 공정하게 비교하기 위해 절대 수익률이 아니라
연환산 초과 수익률(excess CAGR)을 승패·티어 기준으로 쓴다.

    excess_cagr = (1 + 내 수익률)^(1/년수) - (1 + S&P500 수익률)^(1/년수)

수학적으로 excess_cagr > 0 ⟺ 내 누적 수익률 > S&P 500 누적 수익률 이므로
"벤치마크보다 높으면 승리"라는 기존 규칙과 100% 일치한다.
"""
from __future__ import annotations

from typing import Literal

ChallengeYears = Literal[1, 3, 5, 10]
Tier = Literal["챌린저", "마스터", "다이아몬드", "플래티넘", "골드", "실버", "브론즈"]

TRADING_DAYS_PER_YEAR = 250
CHALLENGE_YEARS: tuple[ChallengeYears, ...] = (1, 3, 5, 10)
DEFAULT_NICKNAME = "아무개"
MAX_NICKNAME_LENGTH = 12

# 상위 티어부터 내림차순. Cash / DB 체크 제약과 같은 순서·값을 쓴다.
TIERS: tuple[Tier, ...] = (
    "챌린저",
    "마스터",
    "다이아몬드",
    "플래티넘",
    "골드",
    "실버",
    "브론즈",
)


def target_days(years: ChallengeYears) -> int:
    """연 250거래일 기준 목표 일수."""
    return years * TRADING_DAYS_PER_YEAR


def cagr_pct(total_return_pct: float, years: ChallengeYears) -> float:
    """누적 수익률을 연환산 수익률로 바꾼다. 원금 전액 손실이면 -100%."""
    if years <= 0:
        return 0.0
    multiple = 1 + total_return_pct / 100
    if multiple <= 0:
        return -100.0
    return round((multiple ** (1 / years) - 1) * 100, 2)


def excess_cagr_pct(
    total_return_pct: float,
    benchmark_return_pct: float,
    years: ChallengeYears,
) -> float:
    """내 연환산 수익률 - S&P 500 연환산 수익률 (단위: %p)."""
    return round(
        cagr_pct(total_return_pct, years) - cagr_pct(benchmark_return_pct, years),
        2,
    )


def grade_tier(
    total_return_pct: float,
    benchmark_return_pct: float,
    years: ChallengeYears,
) -> Tier:
    """승리 구간은 연 초과수익으로, 패배 구간은 누적 수익률로 티어를 정한다."""
    is_win = total_return_pct > benchmark_return_pct
    if is_win:
        excess = excess_cagr_pct(total_return_pct, benchmark_return_pct, years)
        if excess >= 15:
            return "챌린저"
        if excess >= 8:
            return "마스터"
        if excess >= 3:
            return "다이아몬드"
        return "플래티넘"
    if total_return_pct >= 0:
        return "골드"
    if total_return_pct >= -30:
        return "실버"
    return "브론즈"


def normalize_nickname(value: str | None) -> str:
    """앞뒤 공백·제어문자 제거, 최대 12자. 비어 있으면 '아무개'."""
    if value is None:
        return DEFAULT_NICKNAME
    cleaned = "".join(char for char in value.strip() if char.isprintable())
    return cleaned[:MAX_NICKNAME_LENGTH] or DEFAULT_NICKNAME
