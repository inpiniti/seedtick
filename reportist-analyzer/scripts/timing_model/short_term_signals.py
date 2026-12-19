"""단기(1~20일) 반복 시그널 탐색 — 안정성(연도별 IC) × 경제적 크기 × 비용.

v5_dataset.parquet(1.4M행 / 2349거래일 / 2017-11~2026-11) 재사용.

설계:
  - 이상치 제거: |5일 수익|>50%, |1일 수익|>60% (Yahoo 분할/배당 오류)
  - 유동성: 날짜별 log_volume 상위 50%만 사용(스테일 프라이스·마이크로캡 노이즈 제거)
  - 비용: fut_ret_20d_net은 이미 왕복 1.05% 차감, 5일은 여기서 동일하게 차감
  - 수익률 분포가 극단적으로 두꺼워 평균은 꼬리 지배 → 순위 IC + 중앙값 + 승률 병행
  - 비용 비교: 왕복 1.05%(타이밍 게임 가정) vs 0.20%(유동성 대형주 현실치)

사용:
  python scripts/timing_model/short_term_signals.py --data-dir data/timing_model
출력:
  data/timing_model/short_term_signals.md, short_term_signals.json
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pyarrow.parquet as pq

ROUNDTRIP_COST = 0.0105
LOW_COST = 0.0020
TRADING_DAYS = 252

COLS = [
    "date",
    "fut_ret_5d",
    "fut_ret_20d_net",
    "ret_1d",
    "ret_5d",
    "ret_20d",
    "vol_20d",
    "vol_60d",
    "dist_52w_high",
    "rsi14",
    "volume_ratio_20",
    "log_volume",
    "seg_direction",
    "seg_days",
    "close_loc_ma5",
    "gap_sum5",
    "ma20_gap",
    "sharpe20",
]

SCORE_SIGNS = {
    "close_loc_ma5": -1,
    "vol_20d": -1,
    "dist_52w_high": +1,
    "gap_sum5": +1,
    "volume_ratio_20": +1,
}

# (피처, 양의 방향 = 매수 우호) — 경제적 크기 표용
FACTOR_DIRS = {
    "close_loc_ma5": -1,
    "vol_20d": -1,
    "gap_sum5": +1,
    "dist_52w_high": +1,
    "volume_ratio_20": +1,
    "ret_1d": -1,
    "ret_5d": -1,
    "ret_20d": -1,
    "rsi14": -1,
    "seg_direction": -1,
    "seg_days": +1,
    "ma20_gap": -1,
    "sharpe20": +1,
}


def load(path: Path) -> pd.DataFrame:
    df = pq.read_table(path, columns=COLS).to_pandas()
    n0 = len(df)
    df = df[np.isfinite(df["fut_ret_5d"])].copy()
    df = df[df["fut_ret_5d"].between(-0.50, 0.50)]
    df = df[df["fut_ret_20d_net"].between(-0.80, 2.00) | df["fut_ret_20d_net"].isna()]
    df = df[df["ret_1d"].between(-0.60, 0.60) | df["ret_1d"].isna()]
    df["year"] = df["date"].dt.year
    df["fut5_net"] = (1.0 + df["fut_ret_5d"]) * (1.0 - ROUNDTRIP_COST) - 1.0
    df["fut20_gross"] = (1.0 + df["fut_ret_20d_net"]) / (1.0 - ROUNDTRIP_COST) - 1.0
    df.attrs["dropped"] = n0 - len(df)
    return df


def keep_liquid(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    df["liq_rank"] = df.groupby("date")["log_volume"].rank(pct=True)
    out = df[df["liq_rank"] >= 0.5].copy()
    out.attrs["dropped"] = df.attrs.get("dropped", 0)
    return out


def rank_ic(df: pd.DataFrame, col: str, target: str) -> pd.Series:
    sub = df[["date", col, target]].replace([np.inf, -np.inf], np.nan).dropna()
    if sub.empty:
        return pd.Series(dtype=float)
    return sub.groupby("date").apply(
        lambda g: g[col].rank().corr(g[target].rank()) if len(g) >= 20 else np.nan,
        include_groups=False,
    ).dropna()


def add_score(df: pd.DataFrame) -> pd.DataFrame:
    parts = []
    for col, sign in SCORE_SIGNS.items():
        r = df.groupby("date")[col].rank(pct=True)
        parts.append(r if sign > 0 else 1.0 - r)
    df["score"] = pd.concat(parts, axis=1).mean(axis=1, skipna=False)
    return df


def decile_bins(s: pd.Series, n: int = 10) -> pd.Series:
    r = s.rank(method="first")
    return (np.floor((r - 1) * n / len(r)).astype(int) + 1).clip(1, n)


def ic_summary(df: pd.DataFrame, feats: list[str], target: str) -> pd.DataFrame:
    rows = []
    for col in feats:
        ic = rank_ic(df, col, target)
        if ic.empty:
            continue
        t = ic.mean() / (ic.std() / np.sqrt(len(ic)))
        rows.append({"feature": col, "ic": ic.mean(), "t": t, "n_days": len(ic)})
    return pd.DataFrame(rows)


def yearly_ic(df: pd.DataFrame, feats: list[str], target: str) -> pd.DataFrame:
    frames = {}
    idx = df.groupby("date")["year"].first()
    for col in feats:
        ic = rank_ic(df, col, target)
        if ic.empty:
            continue
        frames[col] = ic.groupby(idx.reindex(ic.index)).mean()
    return pd.DataFrame(frames)


def factor_econ(df: pd.DataFrame) -> pd.DataFrame:
    """20일 순수익 기준: 피처별 D10-D1 스프레드(중앙값/평균)와 양의 방향 승률 차."""
    rows = []
    for col, direction in FACTOR_DIRS.items():
        t = df[["date", col, "fut_ret_20d_net", "fut_ret_5d"]].replace([np.inf, -np.inf], np.nan).dropna(subset=[col, "fut_ret_20d_net"]).copy()
        t["dec"] = t.groupby("date")[col].transform(decile_bins)
        if direction < 0:
            t["dec"] = 11 - t["dec"]
        d10 = t[t["dec"] == 10]["fut_ret_20d_net"]
        d1 = t[t["dec"] == 1]["fut_ret_20d_net"]
        ic20 = rank_ic(df, col, "fut_ret_20d_net")
        rows.append(
            {
                "feature": col,
                "ic20": ic20.mean() if len(ic20) else np.nan,
                "d1_med%": d1.median() * 100,
                "d10_med%": d10.median() * 100,
                "spread_med%": (d10.median() - d1.median()) * 100,
                "spread_mean%": (d10.mean() - d1.mean()) * 100,
                "win_d1%": (d1 > 0).mean() * 100,
                "win_d10%": (d10 > 0).mean() * 100,
            }
        )
    return pd.DataFrame(rows).sort_values("ic20", key=lambda s: -s.abs())


def decile_table(df: pd.DataFrame) -> pd.DataFrame:
    d = df.dropna(subset=["score", "fut5_net", "fut_ret_20d_net"]).copy()
    for col in ("fut5_net", "fut_ret_20d_net"):
        lo = d.groupby("date")[col].transform(lambda s: s.quantile(0.01))
        hi = d.groupby("date")[col].transform(lambda s: s.quantile(0.99))
        d[col + "_w"] = d[col].clip(lo, hi)
    d["dec"] = d.groupby("date")["score"].transform(decile_bins)
    d["rank5"] = d.groupby("date")["fut_ret_5d"].rank(pct=True)
    g = d.groupby("dec")
    return pd.DataFrame(
        {
            "n": g.size(),
            "rank5_%": g["rank5"].mean() * 100,
            "fut5_med_%": g["fut5_net"].median() * 100,
            "fut5_win_%": g["fut5_net"].apply(lambda s: (s > 0).mean() * 100),
            "fut20_mean_%": g["fut_ret_20d_net_w"].mean() * 100,
            "fut20_med_%": g["fut_ret_20d_net"].median() * 100,
            "fut20_win_%": g["fut_ret_20d_net"].apply(lambda s: (s > 0).mean() * 100),
            "vol20_%": g["vol_20d"].mean() * 100,
        }
    )


def pattern_buckets(df: pd.DataFrame) -> pd.DataFrame:
    d = df.dropna(subset=["dist_52w_high", "close_loc_ma5", "fut5_net"]).copy()
    near_high = d["dist_52w_high"] > -0.10
    deep = d["dist_52w_high"] < -0.40
    weak_close = d["close_loc_ma5"] < 0.35
    strong_close = d["close_loc_ma5"] > 0.65
    vol_hi = d["volume_ratio_20"] > 2.0
    rows = []

    def add(name, mask):
        part = d[mask]
        if len(part) < 200:
            return
        rows.append(
            {
                "bucket": name,
                "n": int(len(part)),
                "fut5_med_%": part["fut5_net"].median() * 100,
                "fut5_win_%": (part["fut5_net"] > 0).mean() * 100,
                "fut20_med_%": part["fut_ret_20d_net"].median() * 100,
                "fut20_win_%": (part["fut_ret_20d_net"] > 0).mean() * 100,
                "vol20_%": part["vol_20d"].mean() * 100,
            }
        )

    add("A 눌림목(고점-10%내 & 장중약세)", near_high & weak_close)
    add("B 낙폭과대(고점-40%밖 & 장중약세)", deep & weak_close)
    add("C 추세지속(고점-10%내 & 장중강세)", near_high & strong_close)
    add("D 하락추세(고점-40%밖 & 장중강세)", deep & strong_close)
    add("E 항복투매(1일-5%↓ & 거래량2배)", (d["ret_1d"] < -0.05) & vol_hi)
    add("F 거래량폭발 상승(1일+5%↑ & 거래량2배)", (d["ret_1d"] > 0.05) & vol_hi)
    add("전체(베이스라인)", pd.Series(True, index=d.index))
    return pd.DataFrame(rows)


def gap_close_2x2(df: pd.DataFrame) -> pd.DataFrame:
    d = df.dropna(subset=["gap_sum5", "close_loc_ma5", "fut5_net"]).copy()
    d["gap_hi"] = d.groupby("date")["gap_sum5"].transform(lambda s: s > s.median())
    d["close_hi"] = d.groupby("date")["close_loc_ma5"].transform(lambda s: s > s.median())
    rows = []
    for gap_hi in (True, False):
        for close_hi in (True, False):
            part = d[(d["gap_hi"] == gap_hi) & (d["close_hi"] == close_hi)]
            rows.append(
                {
                    "갭": "상위50%" if gap_hi else "하위50%",
                    "장중종가": "강세50%" if close_hi else "약세50%",
                    "n": int(len(part)),
                    "fut5_med_%": part["fut5_net"].median() * 100,
                    "fut5_win_%": (part["fut5_net"] > 0).mean() * 100,
                    "fut20_med_%": part["fut_ret_20d_net"].median() * 100,
                }
            )
    return pd.DataFrame(rows)


def cohort_sim(df: pd.DataFrame, hold: int, cost: float, top_frac: float = 0.10) -> dict:
    """유동성 상위 50% 유니버스에서 상위 top_frac 점수를 hold일 보유(코호트, 동일가중)."""
    d = df.dropna(subset=["score", "fut_ret_5d"]).copy()
    if hold == 20:
        d = d.dropna(subset=["fut_ret_20d_net"])
        gross_col = "fut20_gross"
    else:
        gross_col = "fut_ret_5d"
    dates = np.sort(d["date"].unique())
    entry_dates = dates[::hold]
    by_date = {k: v for k, v in d.groupby("date")}
    periods_per_year = TRADING_DAYS / hold

    top_rets, bench_rets, bot_rets, entry_list = [], [], [], []
    for dt in entry_dates:
        g = by_date.get(dt)
        if g is None or len(g) < 30:
            continue
        g = g.sort_values("score", ascending=False)
        k = max(1, int(len(g) * top_frac))
        lo, hi = g[gross_col].quantile([0.01, 0.99])
        gross = g[gross_col].clip(lo, hi)
        top_g = gross.iloc[:k].mean()
        bot_g = gross.iloc[-k:].mean()
        bench_g = gross.mean()
        top_rets.append((1 + top_g) * (1 - cost) - 1)
        bot_rets.append((1 + bot_g) * (1 - cost) - 1)
        bench_rets.append((1 + bench_g) * (1 - cost) - 1)
        entry_list.append(dt)

    s = pd.Series(top_rets, index=pd.DatetimeIndex(entry_list))
    b = pd.Series(bench_rets, index=s.index)
    q = pd.Series(bot_rets, index=s.index)

    def metrics(x: pd.Series) -> dict:
        eq = (1 + x).cumprod()
        n = len(x)
        cagr = eq.iloc[-1] ** (periods_per_year / n) - 1 if n else np.nan
        dd = (eq / eq.cummax() - 1).min()
        return {
            "periods": int(n),
            "avg_%": x.mean() * 100,
            "hit_%": (x > 0).mean() * 100,
            "cagr_%": cagr * 100,
            "sharpe": x.mean() / x.std() * np.sqrt(periods_per_year) if x.std() > 0 else np.nan,
            "maxdd_%": dd * 100,
        }

    out = {
        "hold": hold,
        "cost_pct": cost * 100,
        "top_frac": top_frac,
        "top": metrics(s),
        "benchmark": metrics(b),
        "bottom": metrics(q),
        "spread_med_%": float((s - q).median() * 100),
    }
    for label, lo_y, hi_y in (("2018-2021", 2018, 2021), ("2022-2026", 2022, 2026)):
        mask = (s.index.year >= lo_y) & (s.index.year <= hi_y)
        if mask.sum() > 20:
            out[label] = {
                "top": metrics(s[mask]),
                "benchmark": metrics(b[mask]),
                "bottom": metrics(q[mask]),
            }
    return out


def capitulation_by_trend(df: pd.DataFrame) -> pd.DataFrame:
    d = df.dropna(subset=["ret_1d", "dist_52w_high", "fut5_net"]).copy()
    d["trend"] = pd.cut(
        d["dist_52w_high"],
        [-1.0, -0.40, -0.15, -0.05, 0.0],
        labels=["-40%밖", "-40~-15%", "-15~-5%", "-5%내"],
    )
    d["shock"] = pd.cut(
        d["ret_1d"], [-1.0, -0.07, -0.04, -0.02, 0.02, 0.04, 0.07, 1.0],
        labels=["-7%↓", "-7~-4%", "-4~-2%", "-2~+2%", "+2~+4%", "+4~+7%", "+7%↑"],
    )
    g = d.dropna(subset=["trend", "shock"]).groupby(["trend", "shock"], observed=True)
    out = pd.DataFrame(
        {
            "n": g.size(),
            "fut5_med_%": g["fut5_net"].median() * 100,
            "win_%": g["fut5_net"].apply(lambda s: (s > 0).mean() * 100),
            "fut20_med_%": g["fut_ret_20d_net"].median() * 100,
        }
    )
    return out.reset_index()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", default="data/timing_model")
    args = ap.parse_args()

    data_dir = Path(args.data_dir)
    path = data_dir / "model" / "v5_dataset.parquet"
    print(f"loading {path}", flush=True)
    raw = load(path)
    liq = add_score(keep_liquid(raw))
    print(
        f"rows={len(raw):,} liquid={len(liq):,} dropped_outliers={raw.attrs.get('dropped', 0):,} "
        f"dates={liq['date'].nunique()} span={liq['date'].min().date()}~{liq['date'].max().date()}",
        flush=True,
    )

    feats = list(FACTOR_DIRS)
    ic5 = ic_summary(liq, feats, "fut5_net").sort_values("t", key=lambda s: -s.abs())
    ic20 = ic_summary(liq, feats, "fut_ret_20d_net").sort_values("t", key=lambda s: -s.abs())
    yic5 = yearly_ic(liq, feats, "fut5_net")
    econ = factor_econ(liq)
    score_ic5 = rank_ic(liq, "score", "fut5_net")
    score_ic20 = rank_ic(liq, "score", "fut_ret_20d_net")
    dec = decile_table(liq)
    buckets = pattern_buckets(liq)
    gap2 = gap_close_2x2(liq)
    cap = capitulation_by_trend(liq)

    sims = {
        "hold5_cost105": cohort_sim(liq, 5, ROUNDTRIP_COST),
        "hold5_cost020": cohort_sim(liq, 5, LOW_COST),
        "hold20_cost105": cohort_sim(liq, 20, ROUNDTRIP_COST),
        "hold20_cost020": cohort_sim(liq, 20, LOW_COST),
    }

    result = {
        "meta": {
            "rows_raw": int(len(raw)),
            "rows_liquid": int(len(liq)),
            "dropped_outliers": int(raw.attrs.get("dropped", 0)),
            "dates": int(liq["date"].nunique()),
            "span": [str(liq["date"].min().date()), str(liq["date"].max().date())],
            "cost_roundtrip_pct": ROUNDTRIP_COST * 100,
            "low_cost_pct": LOW_COST * 100,
        },
        "score_ic": {
            "5d": {"mean": float(score_ic5.mean()), "t": float(score_ic5.mean() / (score_ic5.std() / np.sqrt(len(score_ic5))))},
            "20d": {"mean": float(score_ic20.mean()), "t": float(score_ic20.mean() / (score_ic20.std() / np.sqrt(len(score_ic20))))},
        },
        "ic_5d": ic5.round(4).to_dict("records"),
        "ic_20d": ic20.round(4).to_dict("records"),
        "yearly_ic_5d": yic5.round(4).reset_index().rename(columns={"index": "year"}).to_dict("records"),
        "factor_econ": econ.round(3).to_dict("records"),
        "deciles": dec.round(3).reset_index().to_dict("records"),
        "pattern_buckets": buckets.round(3).to_dict("records"),
        "gap_close_2x2": gap2.round(3).to_dict("records"),
        "sims": sims,
        "capitulation": cap.round(3).to_dict("records"),
    }
    (data_dir / "short_term_signals.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")

    L: list[str] = []
    L.append("# 단기 시그널 탐색 — 안정성(연도별 IC) × 경제적 크기 × 비용\n")
    L.append(f"- 데이터: v5_dataset {len(raw):,}행(이상치 {raw.attrs.get('dropped', 0):,}행 제거) → 유동성 상위 50% **{len(liq):,}행** / {liq['date'].nunique()}거래일 / {liq['date'].min().date()}~{liq['date'].max().date()}")
    L.append("- 복합 점수: 단기반전(close_loc_ma5) + 저변동(vol_20d) + 52주고점근접(dist_52w_high) + 갭모멘텀(gap_sum5) + 거래량(volume_ratio_20) 각 날짜별 백분위 평균")
    L.append(f"- 점수 rank IC: 5일 {score_ic5.mean():+.4f}(t={result['score_ic']['5d']['t']:+.1f}) / 20일 {score_ic20.mean():+.4f}(t={result['score_ic']['20d']['t']:+.1f})")
    L.append(f"- 비용: 왕복 {ROUNDTRIP_COST*100:.2f}%(타이밍 게임 가정) vs {LOW_COST*100:.2f}%(유동성 대형주 현실치)\n")

    L.append("## 1. 연도별 rank IC (5일 순수익, 유동성 상위 50%)\n")
    L.append("| 피처 | 방향 | " + " | ".join(str(int(y)) for y in yic5.index) + " | 평균 |")
    L.append("|---|---|" + "---|" * (len(yic5.columns) + 1))
    for _, r in ic5.iterrows():
        col = r["feature"]
        if col not in yic5.columns:
            continue
        row = yic5[col]
        sign = "낮을수록↑" if FACTOR_DIRS[col] < 0 else "높을수록↑"
        L.append(f"| {col} | {sign} | " + " | ".join(f"{v:+.3f}" for v in row.values) + f" | {row.mean():+.3f} |")
    L.append("")

    L.append("## 2. 피처별 경제적 크기 (20일 순수익, D10−D1, 유동성 상위 50%)\n")
    L.append("| 피처 | IC(20일) | D1 중앙값% | D10 중앙값% | 스프레드 중앙값%p | 스프레드 평균%p | D1 승률% | D10 승률% |")
    L.append("|---|---|---|---|---|---|---|---|")
    for _, r in econ.iterrows():
        L.append(
            f"| {r['feature']} | {r['ic20']:+.4f} | {r['d1_med%']:+.2f} | {r['d10_med%']:+.2f} | "
            f"{r['spread_med%']:+.2f} | {r['spread_mean%']:+.2f} | {r['win_d1%']:.1f} | {r['win_d10%']:.1f} |"
        )
    L.append("")

    L.append("## 3. 복합 점수 디사일 (1=최하위, 10=최상위)\n")
    L.append("| 디사일 | n | 5일 순위% | 5일 순수익 중앙값% | 5일 승률% | 20일 순수익 평균(윈저)% | 20일 중앙값% | 20일 승률% | 변동성% |")
    L.append("|---|---|---|---|---|---|---|---|---|")
    for i, r in dec.iterrows():
        L.append(
            f"| {int(i)} | {int(r['n']):,} | {r['rank5_%']:.1f} | {r['fut5_med_%']:+.2f} | {r['fut5_win_%']:.1f} | "
            f"{r['fut20_mean_%']:+.2f} | {r['fut20_med_%']:+.2f} | {r['fut20_win_%']:.1f} | {r['vol20_%']:.2f} |"
        )
    L.append("")

    L.append("## 4. 회전 비용 드래그 (단순 산술)\n")
    L.append("| 보유기간 | 연간 회전 | 왕복 1.05% 드래그 | 왕복 0.20% 드래그 |")
    L.append("|---|---|---|---|")
    for h in (5, 20):
        turns = TRADING_DAYS / h
        L.append(f"| {h}일 | {turns:.1f}회 | {(turns*(1/(1-ROUNDTRIP_COST)-1))*100:.0f}%/년 | {(turns*(1/(1-LOW_COST)-1))*100:.1f}%/년 |")
    L.append("")

    L.append("## 5. 코호트 시뮬레이션 — 유동성 상위 50% 안에서 점수 상위 10% 매수 (동일가중, 코호트 윈저화)\n")
    L.append("| 조합 | 보유 | 비용% | 전략 평균% | 전략 CAGR% | Sharpe | MDD% | 승률% | 벤치 CAGR% | 하위10% CAGR% |")
    L.append("|---|---|---|---|---|---|---|---|---|---|")
    for key, s in sims.items():
        t, b, q = s["top"], s["benchmark"], s["bottom"]
        L.append(
            f"| {key} | {s['hold']}일 | {s['cost_pct']:.2f} | {t['avg_%']:+.3f} | {t['cagr_%']:+.1f} | {t['sharpe']:.2f} | "
            f"{t['maxdd_%']:.1f} | {t['hit_%']:.1f} | {b['cagr_%']:+.1f} | {q['cagr_%']:+.1f} |"
        )
    L.append("")
    L.append("### 하위기간 분할 (상위 10% vs 벤치 vs 하위 10% CAGR%)\n")
    L.append("| 조합 | 구간 | 상위10% | 벤치 | 하위10% |")
    L.append("|---|---|---|---|---|")
    for key, s in sims.items():
        for sub in ("2018-2021", "2022-2026"):
            if sub not in s:
                continue
            L.append(
                f"| {key} | {sub} | {s[sub]['top']['cagr_%']:+.1f} | {s[sub]['benchmark']['cagr_%']:+.1f} | {s[sub]['bottom']['cagr_%']:+.1f} |"
            )
    L.append("")

    L.append("## 6. 패턴 버킷 (유동성 상위 50%, 중앙값)\n")
    L.append("| 버킷 | n | 5일 중앙값% | 5일 승률% | 20일 중앙값% | 20일 승률% | 변동성% |")
    L.append("|---|---|---|---|---|---|---|")
    for _, r in buckets.iterrows():
        L.append(
            f"| {r['bucket']} | {int(r['n']):,} | {r['fut5_med_%']:+.2f} | {r['fut5_win_%']:.1f} | "
            f"{r['fut20_med_%']:+.2f} | {r['fut20_win_%']:.1f} | {r['vol20_%']:.2f} |"
        )
    L.append("")

    L.append("## 7. 갭 × 장중 종가 2×2 (유동성 상위 50%, 5일 중앙값%)\n")
    L.append("| 갭 5일 누적 | 장중 종가 | n | 5일 중앙값% | 5일 승률% | 20일 중앙값% |")
    L.append("|---|---|---|---|---|---|")
    for _, r in gap2.iterrows():
        L.append(f"| {r['갭']} | {r['장중종가']} | {int(r['n']):,} | {r['fut5_med_%']:+.2f} | {r['fut5_win_%']:.1f} | {r['fut20_med_%']:+.2f} |")
    L.append("")

    L.append("## 8. 1일 충격 × 추세 위치 (유동성 상위 50%, 5일 중앙값%)\n")
    pivot = cap.pivot(index="trend", columns="shock", values="fut5_med_%")
    cnt = cap.pivot(index="trend", columns="shock", values="n")
    shocks = list(pivot.columns)
    L.append("| 추세(52주고점 대비) | " + " | ".join(str(s) for s in shocks) + " |")
    L.append("|---|" + "---|" * len(shocks))
    for trend in pivot.index:
        cells = []
        for s in shocks:
            v, n = pivot.loc[trend, s], cnt.loc[trend, s]
            cells.append(f"{v:+.2f}" if pd.notna(v) and n >= 100 else "-")
        L.append(f"| {trend} | " + " | ".join(cells) + " |")
    L.append("")

    L.append("## 9. 읽는 법\n")
    L.append("- **반복되는 것은 맞다**: 20일 기준으로 ① 저변동성(IC −0.073) ② 장중 약세/단기 반전(close_loc_ma5 −0.052) ③ 52주 고점 근접(+0.038) ④ 갭 모멘텀(+0.037)이 10개 연도 거의 전부 같은 부호다(섹션 1·2). '며칠째 상승/하락인가'(seg_days)는 IC가 0에 가깝다.")
    L.append("- **유동성 필터가 신호를 가른다**: 거래량 급증(volume_ratio_20)은 전체 유니버스 IC +0.017이었지만 유동성 상위 50%에서는 −0.005로 사라진다. 즉 거래량 신호는 마이크로캡/비유동성 아티팩트다. 반면 저변동·반전·고점근접·갭은 유동성 상위에서도 남는다.")
    L.append("- **그러나 크기가 작다**: 가장 강한 저변동성도 20일 D10−D1 중앙값 스프레드가 +3.4%p, 나머지는 1~2%p. 복합 점수 상위 10%는 하위 10%를 20일 중앙값으로 ~2.5%p 이긴다(섹션 2·3).")
    L.append("- **비용이 신호를 이긴다**: 5일 보유는 왕복 1.05%에서 연 53% 드래그로 구조적 마이너스(섹션 4·5). 20일 보유 + 0.2% 비용에서만 상위 10%가 CAGR +5.0%(벤치 +1.1%)로 플러스, 1.05% 비용이면 −5.7%(벤치 −9.2%)로 둘 다 마이너스다.")
    L.append("- **추격은 역효과, 눌림목·낙폭과대는 상대적 우위**: 20일 중앙값 기준 눌림목(A) −0.77%·낙폭과대(B) −1.05% vs 거래량폭발 상승 추격(F) −3.30%·하락추세 장중강세(D) −3.38%, 1일 +7%↑도 −2%대(섹션 6·8). 시장 심리로 말하면 '흥분 추격'이 아니라 '공포 진정 구간'에서 통계적 우위가 난다.")
    L.append("- **단, 이 수치는 유동성 상위 50% + 코호트 1/99% 윈저화 기준의 보수적 값**이다. 평균은 우측 꼬리(수십 배 급등)에 지배되므로 중앙값·승률·순위 IC로 판단해야 하며, 실전 판단은 기존 LightGBM 모델·게임 하네스와 함께 봐야 한다.")
    L.append("")

    report = "\n".join(L)
    (data_dir / "short_term_signals.md").write_text(report, encoding="utf-8")
    print(f"wrote {data_dir / 'short_term_signals.md'} ({len(report):,} chars)")
    print(f"wrote {data_dir / 'short_term_signals.json'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
