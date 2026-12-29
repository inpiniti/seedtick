"""티어 산정·닉네임 정규화 순수 함수 테스트."""
from app.domains.timing.grading import (
    cagr_pct,
    excess_cagr_pct,
    grade_tier,
    normalize_nickname,
    target_days,
)


def test_target_days():
    assert [target_days(years) for years in (1, 3, 5, 10)] == [250, 750, 1250, 2500]


def test_cagr_matches_annualized_return():
    assert cagr_pct(21, 1) == 21.0
    assert cagr_pct(40, 2) == 18.32  # 1.4^(1/2)-1
    assert cagr_pct(-100, 5) == -100.0


def test_excess_cagr_sign_matches_win_loss():
    # 1년: 내 +20% vs SPY +10% → 초과 CAGR > 0 → 승
    assert excess_cagr_pct(20, 10, 1) > 0
    # 10년: 내 +150% vs SPY +200% → 초과 CAGR < 0 → 패 (절대 수익률은 둘 다 플러스)
    assert excess_cagr_pct(150, 200, 10) < 0
    assert grade_tier(150, 200, 10) in ("골드", "실버", "브론즈")


def test_win_tiers_by_excess_cagr():
    # 1년 SPY +10%. 연 초과수익 15%p 이상이면 챌린저.
    assert grade_tier(30, 10, 1) == "챌린저"
    assert grade_tier(22, 10, 1) == "마스터"
    assert grade_tier(15, 10, 1) == "다이아몬드"
    assert grade_tier(11, 10, 1) == "플래티넘"


def test_lose_tiers_by_total_return():
    assert grade_tier(10, 20, 1) == "골드"       # 원금 방어 + 패배
    assert grade_tier(-10, 20, 1) == "실버"
    assert grade_tier(-40, 20, 1) == "브론즈"


def test_normalize_nickname():
    assert normalize_nickname(None) == "아무개"
    assert normalize_nickname("   ") == "아무개"
    assert normalize_nickname("  홍길동  ") == "홍길동"
    assert normalize_nickname("abcdefghijklmnop") == "abcdefghijkl"
