"""섀도 모의투자 엔진 결정 로직 테스트 (네트워크/실모델 없이 스텁 사용)."""
import asyncio
import json

from app.domains.livepaper import service as lp
from app.domains.livepaper.service import LivePaperService, decide_run, fresh_state


def _scores():
    return [
        {"symbol": "AAA", "price": 100.0, "prob": 0.62, "exp_ret": 0.05},
        {"symbol": "BBB", "price": 50.0, "prob": 0.55, "exp_ret": 0.02},
        {"symbol": "CCC", "price": 10.0, "prob": 0.30, "exp_ret": -0.01},
    ]


def test_buys_top_prob_all_in():
    state, summary = decide_run(fresh_state(), _scores(), "2026-12-16", 0.4755)
    pos = state["position"]
    assert pos is not None and pos["symbol"] == "AAA"
    assert state["cash_krw"] == 0.0
    # 전액 투입: 주식수 * 매수체결가(슬리피지 포함) * 환율 == 초기 자본
    assert abs(pos["units"] * pos["entry_price_usd"] * 1.005 * lp.USD_KRW - lp.INITIAL_CAPITAL_KRW) < 1.0
    assert summary["actions"][0]["action"] == "BUY"


def test_fractional_bet_keeps_cash_reserve():
    state, _ = decide_run(fresh_state(), _scores(), "2026-12-16", 0.4755, bet_fraction=0.25)
    assert abs(state["cash_krw"] - lp.INITIAL_CAPITAL_KRW * 0.75) < 1.0
    pos = state["position"]
    assert abs(pos["units"] * pos["entry_price_usd"] * 1.005 * lp.USD_KRW - lp.INITIAL_CAPITAL_KRW * 0.25) < 1.0


def test_no_buy_below_threshold():
    scores = [{"symbol": "AAA", "price": 100.0, "prob": 0.40, "exp_ret": 0.01}]
    state, summary = decide_run(fresh_state(), scores, "2026-12-16", 0.4755)
    assert state["position"] is None
    assert summary["actions"] == []
    assert state["equity_krw"] == lp.INITIAL_CAPITAL_KRW


def test_sells_on_stop_loss_then_buys_next_top():
    state, _ = decide_run(fresh_state(), _scores(), "2026-12-16", 0.4755)
    crashed = [
        {"symbol": "AAA", "price": 90.0, "prob": 0.60, "exp_ret": 0.04},  # -10% 손절
        {"symbol": "BBB", "price": 55.0, "prob": 0.58, "exp_ret": 0.03},
    ]
    state2, summary2 = decide_run(state, crashed, "2026-12-17", 0.4755)
    assert [a["action"] for a in summary2["actions"]] == ["SELL", "BUY"]
    assert state2["position"]["symbol"] == "BBB"
    assert summary2["actions"][0]["pnl_pct"] < -8.0


def test_holds_when_model_still_confident():
    state, _ = decide_run(fresh_state(), _scores(), "2026-12-16", 0.4755)
    same = [{"symbol": "AAA", "price": 103.0, "prob": 0.60, "exp_ret": 0.04}]
    state2, summary2 = decide_run(state, same, "2026-12-17", 0.4755)
    assert state2["position"]["symbol"] == "AAA"
    assert summary2["actions"] == []


def test_champion_buy_gates():
    # 기대수익 음수면 확률이 높아도 사지 않는다 (buy_exp_gate).
    neg_exp = [{"symbol": "AAA", "price": 100.0, "prob": 0.90, "exp_ret": -0.01, "seg_days": 10.0}]
    state, summary = decide_run(fresh_state(), neg_exp, "2026-12-16", 0.4755)
    assert state["position"] is None and summary["actions"] == []
    # 구간 나이 2일이면 신규 구간이라 사지 않는다 (buy_min_seg_days=3).
    young = [{"symbol": "AAA", "price": 100.0, "prob": 0.90, "exp_ret": 0.05, "seg_days": 2.0}]
    state, summary = decide_run(fresh_state(), young, "2026-12-16", 0.4755)
    assert state["position"] is None and summary["actions"] == []
    # 구간 나이 3일이면 통과한다.
    mature = [{"symbol": "AAA", "price": 100.0, "prob": 0.90, "exp_ret": 0.05, "seg_days": 3.0}]
    state, summary = decide_run(fresh_state(), mature, "2026-12-16", 0.4755)
    assert state["position"]["symbol"] == "AAA"


def test_weak_signal_needs_min_hold_and_streak():
    state, _ = decide_run(fresh_state(), _scores(), "2026-12-16", 0.4755)
    weak = [{"symbol": "AAA", "price": 100.0, "prob": 0.30, "exp_ret": -0.01, "weak_streak": 3}]
    # 보유 1일차: 약신호 3연속이어도 최소 보유(5일) 전이라 팔지 않는다.
    state2, summary2 = decide_run(state, weak, "2026-12-17", 0.4755)
    assert state2["position"]["symbol"] == "AAA" and summary2["actions"] == []
    # 보유 5일째 + 약신호 3연속이면 매도한다.
    state2["position"]["runs_held"] = 4
    state3, summary3 = decide_run(state2, weak, "2026-12-18", 0.4755)
    assert [a["action"] for a in summary3["actions"]] == ["SELL"]
    assert state3["position"] is None


def test_weak_streak_below_need_holds():
    state, _ = decide_run(fresh_state(), _scores(), "2026-12-16", 0.4755)
    state["position"]["runs_held"] = 10
    weak1 = [{"symbol": "AAA", "price": 100.0, "prob": 0.30, "exp_ret": -0.01, "weak_streak": 1}]
    state2, summary2 = decide_run(state, weak1, "2026-12-17", 0.4755)
    assert state2["position"]["symbol"] == "AAA" and summary2["actions"] == []


def test_merge_frames_today_wins_and_trims():
    import pandas as pd

    def frame(rows):
        return pd.DataFrame(
            {
                "symbol": "AAA",
                "market": "US",
                "date": [r[0] for r in rows],
                "open": [r[1] for r in rows],
                "high": [r[1] for r in rows],
                "low": [r[1] for r in rows],
                "close": [r[1] for r in rows],
                "adj_close": [r[1] for r in rows],
                "volume": [1000] * len(rows),
            }
        )

    stored = {"AAA": frame([("2026-12-14", 100.0), ("2026-12-15", 101.0)])}
    today = {"AAA": frame([("2026-12-15", 105.0), ("2026-12-16", 106.0)])}
    merged = lp.merge_frames(stored, today, keep_bars=2)
    assert merged["AAA"]["date"].tolist() == ["2026-12-15", "2026-12-16"]
    assert merged["AAA"]["close"].tolist() == [105.0, 106.0]


def test_run_once_persists_state(tmp_path, monkeypatch):
    monkeypatch.setenv("LIVE_PAPER_STATE_PATH", str(tmp_path / "state.json"))
    svc = LivePaperService()
    monkeypatch.setattr(svc, "_collect_scores", lambda: _scores())
    monkeypatch.setattr(
        "app.domains.livepaper.service.ai_player.ensure_available",
        lambda: type("B", (), {"buy_prob_threshold": 0.4755})(),
    )
    result = asyncio.run(svc.run_once(manual=True))
    assert result["status"] == "done"
    saved = json.loads((tmp_path / "state.json").read_text(encoding="utf-8"))
    assert saved["position"]["symbol"] == "AAA"
    status = svc.status()
    assert status["trades_count"] == 1
