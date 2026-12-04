"""스윙 퀀트 순수 계산 및 매크로 캘린더 단위 테스트 (네트워크 미사용)."""

from datetime import date

from app.domains.stock_tools.swing_macro import get_upcoming_macro_events
from app.domains.stock_tools.swing_models import (
    PortfolioHoldingItem,
    PositionSizingRequest,
    SizingCandidateInput,
    TradeRiskRewardRequest,
)
from app.domains.stock_tools.swing_quant import (
    analyze_ma_and_candles,
    analyze_volume_supply,
    calc_position_sizing_pure,
    calc_trade_risk_reward_pure,
    classify_index_stage,
    compute_breadth_from_universe,
    compute_swing_candidates_from_bars,
    compute_swing_levels,
    compute_synthetic_fear_greed,
    detect_chart_patterns,
    detect_distribution_and_ftd,
)
from app.domains.stock_tools.swing_service import balanced_universe_sample, normalize_focus_sectors


def _make_uptrend_candles(days: int = 230, start_px: float = 100.0, step: float = 0.4):
    bars = []
    for i in range(days):
        close = start_px + i * step
        bars.append(
            {
                "time": f"2026-{(i // 28) + 1:02d}-{(i % 28) + 1:02d} 00:00",
                "open": close - 0.3,
                "high": close + 1.0,
                "low": close - 0.8,
                "close": close,
                "volume": 2_000_000 + (i % 7) * 50_000,
            }
        )
    return bars


def test_classify_index_stage_detects_stage2_uptrend():
    bars = _make_uptrend_candles(230, 100.0, 0.5)
    stage = classify_index_stage("SPY", "S&P500 ETF", bars)
    assert stage.stage_hint == 2
    assert stage.ma_alignment == "정배열"
    assert stage.weekly_trend == "상승"
    assert stage.slope_200d is not None and stage.slope_200d > 0


def test_detect_distribution_and_ftd():
    bars = _make_uptrend_candles(30, 100.0, 0.2)
    # 최근 구간에 바닥 후 5일차 FTD (+2.0% & 거래량 증가) + 분배일 2회 주입
    bars[15]["low"] = 85.0
    bars[15]["close"] = 86.0
    for idx in range(16, 20):
        bars[idx]["low"] = 87.0
        bars[idx]["close"] = 88.0 + (idx - 16) * 0.2
        bars[idx]["volume"] = 1_500_000
    # 저점(15) 기준 +5일차(idx=20): FTD
    bars[20]["close"] = bars[19]["close"] * 1.022
    bars[20]["volume"] = 2_800_000
    # 분배일 2일
    bars[24]["close"] = bars[23]["close"] * 0.994
    bars[24]["volume"] = bars[23]["volume"] + 500_000
    bars[26]["close"] = bars[25]["close"] * 0.990
    bars[26]["volume"] = bars[25]["volume"] + 700_000

    res = detect_distribution_and_ftd("US", "SPY", bars)
    assert res.available is True
    assert res.distribution_days_25d >= 2
    assert res.ftd_detected is True
    assert res.status_hint == "확인된 상승"


def test_detect_vcp_chart_pattern():
    # 75봉 3구간 수축: 20% -> 10% -> 4%
    bars = []
    for i in range(75):
        mid = 100.0
        if i < 25:
            amp = 10.0 if i % 2 == 0 else -10.0
        elif i < 50:
            amp = 5.0 if i % 2 == 0 else -5.0
        else:
            amp = 2.0 if i % 2 == 0 else -2.0
        c = mid + amp * 0.3
        bars.append(
            {
                "time": f"2026-03-{(i % 28) + 1:02d}",
                "open": c - 0.2,
                "high": mid + abs(amp),
                "low": mid - abs(amp),
                "close": c,
                "volume": 1_000_000,
            }
        )
    res = detect_chart_patterns("NVDA", bars)
    assert res.available is True
    assert len(res.contractions) == 3
    assert res.contractions[0] > res.contractions[1] > res.contractions[2]
    assert res.is_vcp_candidate is True
    assert res.pattern_type == "VCP"


def test_ma_levels_and_pocket_pivot():
    bars = _make_uptrend_candles(80, 100.0, 0.5)
    # 최근 10일 중 하락일 1개 + 최근 봉 포켓 피봇(거래량 초과 양봉)
    bars[-4]["close"] = bars[-5]["close"] - 0.5
    bars[-4]["volume"] = 2_400_000
    bars[-1]["close"] = bars[-2]["close"] + 1.5
    bars[-1]["volume"] = 3_200_000

    ma_res = analyze_ma_and_candles("NVDA", bars)
    assert ma_res.available is True
    assert ma_res.mtf_aligned is True

    lvl_res = compute_swing_levels("NVDA", bars)
    assert lvl_res.available is True
    assert lvl_res.atr_14 is not None and lvl_res.atr_14 > 0

    vol_res = analyze_volume_supply("NVDA", bars)
    assert vol_res.available is True
    assert vol_res.pocket_pivot_5d is True
    assert vol_res.supply_verdict == "매집"


def test_breadth_and_candidate_scanner():
    spy = _make_uptrend_candles(230, 400.0, 0.3)
    nvda = _make_uptrend_candles(230, 80.0, 0.45)
    avgo = _make_uptrend_candles(230, 90.0, 0.35)
    bars_map = {"NVDA": nvda, "AVGO": avgo}

    breadth = compute_breadth_from_universe("US", "2026-12-04", bars_map, spy)
    assert breadth.available is True
    assert breadth.universe_size == 2
    assert breadth.above_ma50_pct == 100.0

    scanned, passed, cands = compute_swing_candidates_from_bars(
        bars_map, spy, season="BOOM", focus_sectors=["Semi"], limit=5
    )
    assert scanned == 2
    assert passed == 2
    assert len(cands) == 2
    assert cands[0].trend_template_score >= 5


def test_risk_reward_hard_stop_cap_and_chase_limit():
    # 지지선이 너무 낮아(-15%)도 -8% 상한으로 클램핑
    res = calc_trade_risk_reward_pure(
        TradeRiskRewardRequest(
            symbol="NVDA",
            entry_price=100.0,
            pivot_price=98.0,
            supports=[85.0],
            resistances=[120.0, 130.0],
            atr_14=3.0,
        )
    )
    assert res.hard_cap_stop_price == 92.0
    assert res.effective_stop_price == 92.0
    assert res.stop_loss_pct == -8.0
    assert res.within_chase_limit is True
    assert res.passed is True

    # 피벗 대비 +8% 추격 진입 시 within_chase_limit=False -> passed=False
    chase = calc_trade_risk_reward_pure(
        TradeRiskRewardRequest(
            symbol="NVDA",
            entry_price=108.0,
            pivot_price=100.0,
            supports=[102.0],
            resistances=[125.0],
        )
    )
    assert chase.within_chase_limit is False
    assert chase.passed is False


def test_position_sizing_constitution_clamping_sector_and_no_averaging_down():
    req = PositionSizingRequest(
        equity_usd=10000.0,
        season="THAW",  # 밴드 10~40%
        target_exposure_pct=75.0,  # THAW 상한 40%로 클램핑되어야 함
        holdings=[
            PortfolioHoldingItem(
                symbol="AMD",
                sector="Semi",
                qty=5,
                avg_price=150.0,
                last_price=140.0,
                pnl_pct=-6.67,
                weight_pct=7.0,
            )
        ],
        candidates=[
            # 손실 중 종목 물타기 시도 -> 위반 차단
            SizingCandidateInput(
                symbol="AMD",
                sector="Semi",
                stop_loss_pct=-7.0,
                natr_14=0.03,
                is_existing_holding=True,
                existing_pnl_pct=-6.67,
                existing_weight_pct=7.0,
            ),
            # 동일 섹터(Semi) 신규 매수 -> THAW 섹터 1종목 한도로 차단
            SizingCandidateInput(
                symbol="NVDA",
                sector="Semi",
                stop_loss_pct=-7.0,
                natr_14=0.025,
            ),
            # 다른 섹터(Fin) 신규 매수 -> 승인
            SizingCandidateInput(
                symbol="JPM",
                sector="Fin",
                stop_loss_pct=-6.0,
                natr_14=0.02,
            ),
        ],
    )
    res = calc_position_sizing_pure(req)
    assert res.clamped_exposure_pct == 40.0
    assert len(res.allocations) == 1
    assert res.allocations[0].symbol == "JPM"
    assert any("물타기 금지" in v for v in res.violations)
    assert any("섹터 Semi 한도" in v for v in res.violations)


def test_synthetic_fear_greed_and_macro_calendar():
    score, zone = compute_synthetic_fear_greed(vix=32.0, vix_term_ratio=1.08, rsi_spy=28.0)
    assert score <= 30.0
    assert zone in {"극단공포", "공포"}

    events = get_upcoming_macro_events(today=date(2026, 12, 7), days=5)
    names = [e.name for e in events]
    assert "FOMC 금리 결정" in names


def test_focus_sector_etf_tickers_map_to_universe_labels():
    assert normalize_focus_sectors(["XLP", "XLY", "XLU", "Tech"]) == [
        "ConsStpl",
        "ConsDisc",
        "Utilities",
        "Tech",
    ]


def test_on_demand_sample_covers_all_sectors_instead_of_only_tech():
    sample = balanced_universe_sample(["XLP", "XLY", "XLU"], 28)
    symbols = [row[0] for row in sample]
    sectors = {row[2] for row in sample}

    assert len(symbols) == 28
    assert len(set(symbols)) == 28
    assert len(sectors) >= 8
    assert "COST" in symbols or "WMT" in symbols  # XLP → ConsStpl 우선 포함

