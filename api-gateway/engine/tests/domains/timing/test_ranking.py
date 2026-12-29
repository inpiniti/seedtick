"""누적 티어(LP·승급·강등·연승) 순수 규칙 테스트."""
from app.domains.timing.grading import grade_tier
from app.domains.timing.ranking import (
    PlayerRating,
    apply_abandon,
    apply_match,
    generate_recovery_code,
    is_default_nickname,
    match_grade,
    recovery_hash,
    tier_of_rating,
    verify_recovery_code,
)


def test_tier_bands_match_single_match_tier_names():
    assert tier_of_rating(0) == "브론즈"
    assert tier_of_rating(99) == "브론즈"
    assert tier_of_rating(100) == "실버"
    assert tier_of_rating(199) == "실버"
    assert tier_of_rating(200) == "골드"
    assert tier_of_rating(499) == "다이아몬드"
    assert tier_of_rating(700) == "챌린저"
    assert tier_of_rating(10_000) == "챌린저"
    # 단판 등급(grade_tier)과 누적 티어는 같은 이름 집합을 쓴다.
    assert grade_tier(30, 10, 3) in ("챌린저", "마스터", "다이아몬드", "플래티넘")


def test_default_nicknames_do_not_accumulate():
    for name in ("아무개", "홍길동", " 익명 ", "게스트", "", None):
        assert is_default_nickname(name) is True
    assert is_default_nickname("타이밍장인") is False


def test_match_grade_splits_win_and_loss():
    assert match_grade(True, 20, 40) == "압승"
    assert match_grade(True, 9, 20) == "대승"
    assert match_grade(True, 4, 12) == "우수"
    assert match_grade(True, 1, 5) == "승리"
    assert match_grade(False, -5, 0) == "석패"
    assert match_grade(False, -5, -10) == "패배"
    assert match_grade(False, -5, -31) == "완패"


def test_win_streak_and_placement_raise_lp_then_promote():
    first = apply_match(PlayerRating(), "압승", 3)
    assert first.lp_delta == 57  # (24 + 18) × 배치 1.35
    assert first.after.rating == 57
    assert first.after.tier == "브론즈"
    assert first.promoted is False

    second = apply_match(first.after, "압승", 3)
    assert second.breakdown.streak_bonus == 6
    assert second.after.rating == 122
    assert second.after.tier == "실버"
    assert second.promoted is True
    assert second.after.demotion_shield == 1
    assert "2연승 +6" in second.breakdown.chips()


def test_first_loss_at_tier_floor_protects_then_demotes():
    gold = PlayerRating(rating=210, tier="골드", games_played=6)
    first = apply_match(gold, "패배", 3)
    assert first.demoted is False
    assert first.at_risk is True
    assert first.after.tier == "골드"
    assert first.after.rating == 200

    second = apply_match(first.after, "패배", 3)
    assert second.demoted is True
    assert second.after.tier == "실버"
    assert second.after.rating == 182


def test_promotion_shield_absorbs_one_demotion():
    platinum = PlayerRating(rating=300, tier="플래티넘", games_played=10, demotion_shield=1)
    outcome = apply_match(platinum, "완패", 3)
    assert outcome.demoted is False
    assert outcome.at_risk is True
    assert outcome.after.tier == "플래티넘"
    assert outcome.after.rating == 300
    assert outcome.after.demotion_shield == 0


def test_abandon_penalty_resets_streak_and_rating():
    row = PlayerRating(rating=105, tier="실버", win_streak=3, max_win_streak=4)
    after = apply_abandon(row)
    assert after.rating == 93
    assert after.tier == "브론즈"
    assert after.win_streak == 0
    assert after.max_win_streak == 4


def test_recovery_code_roundtrip():
    code = generate_recovery_code()
    assert code.startswith("TD-")
    assert verify_recovery_code(code.lower(), recovery_hash(code)) is True
    assert verify_recovery_code("TD-000000-X", recovery_hash(code)) is False
    assert verify_recovery_code(code, None) is False
