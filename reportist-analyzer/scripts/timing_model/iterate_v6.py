"""모델 실험 v6 — 구간 토큰 시퀀스 트랜스포머 파일럿.

가설: (하락 3일 -4.4%), (상승 2일 +2.1%) 같은 부호 런 구간을 토큰으로 보고,
구간 내부 모양(곡률·중점편차·기울기 변화 포함)을 임베딩해 어텐션으로 읽으면
직전 구간 2개 요약(prev/prev2)보다 깊은 시퀀스 패턴을 잡을 수 있다.

토큰 정의(인과적): 마지막 토큰은 현재 진행 중 구간(prefix 기준 요약),
이전 토큰들은 완료 구간의 최종 요약. 시퀀스 길이는 최근 K개 구간(오른쪽 정렬).

평가 규율(v5와 동일): 시간 분할(cutoff 이전 학습), 지표는 이상봉 제외.
비교 기준은 같은 표본 봉에서 학습한 LightGBM(OLD31, OLD31+V3+RS+SHAPE)이다.
스크리닝에서 기준을 넘지 못하면 챌린지 확정/서빙(ONNX) 단계로 진행하지 않는다.

사용:
  python scripts/timing_model/iterate_v6.py --data-dir data/timing_model --max-symbols 3000 --epochs 3
산출물: data/timing_model/model/v6_seq_{N}.npy, v6_bars_{N}.parquet,
        iterate_v6.json, v6_transformer.pt
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))

from experiment_v2 import OLD_COLUMNS, load_frames  # noqa: E402
from features import build_features  # noqa: E402
from iterate_v3 import V3_NEW, add_v3_features  # noqa: E402
from iterate_v5 import BASE_PARAMS, RS_COLUMNS, SHAPE_COLUMNS, add_shape_features, clean_metrics  # noqa: E402

TOKEN_COLUMNS = [
    "seg_direction", "seg_days", "seg_cum_pct", "seg_speed_pct",
    "seg_last_day_pct", "seg_max_abs_pct",
    "seg_curv_norm", "seg_mid_dev_pct", "seg_slope_accel",
]
BAR_COLUMNS = OLD_COLUMNS + V3_NEW + RS_COLUMNS + SHAPE_COLUMNS


def build_sequences(data_dir: Path, max_symbols: int, seq_len: int, stride: int, out_prefix: Path):
    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet") if (data_dir / "spy_daily.parquet").exists() else None
    frames = load_frames(data_dir, max_symbols)
    print(f"프레임 {len(frames)}종목", flush=True)
    x_blocks: list[np.ndarray] = []
    mask_blocks: list[np.ndarray] = []
    bar_rows: list[pd.DataFrame] = []
    started = time.time()
    n_feat = len(TOKEN_COLUMNS)
    for _symbol, group in frames.items():
        feat = build_features(group, benchmark=benchmark)
        if feat.empty or len(feat) < 400:
            continue
        add_v3_features(feat)
        add_shape_features(feat)
        n = len(feat)
        seg_days_col = feat["seg_days"].to_numpy(dtype=float)
        starts = np.flatnonzero(seg_days_col == 1.0)
        if len(starts) == 0:
            continue
        ends = np.append(starts[1:], n)
        seg_id = np.searchsorted(starts, np.arange(n), side="right") - 1
        token_mat = feat[TOKEN_COLUMNS].to_numpy(dtype=np.float32)
        fut20 = feat["fut_ret_20d_net"].to_numpy(dtype=float)
        cand = np.arange(240, n, stride)
        cand = cand[~np.isnan(fut20[cand])]
        if len(cand) == 0:
            continue
        xs = np.zeros((len(cand), seq_len, n_feat), dtype=np.float32)
        masks = np.ones((len(cand), seq_len), dtype=bool)
        for r, t in enumerate(cand):
            k = int(seg_id[t])
            if k < 0:
                continue
            lo = max(k - seq_len + 1, 0)
            js = np.arange(lo, k + 1)
            rows = np.where(js < k, ends[js] - 1, t)
            block = token_mat[rows]
            xs[r, seq_len - len(block):] = block
            masks[r, seq_len - len(block):] = False
        x_blocks.append(xs)
        mask_blocks.append(masks)
        keep = ["date", "fut_ret_20d_net", "label_profit_20d", "fut_ret_5d", *BAR_COLUMNS]
        bar_rows.append(feat.iloc[cand][[c for c in keep if c in feat.columns]].copy())
    del frames
    X = np.concatenate(x_blocks) if x_blocks else np.zeros((0, seq_len, n_feat), dtype=np.float32)
    M = np.concatenate(mask_blocks) if mask_blocks else np.zeros((0, seq_len), dtype=bool)
    bars = pd.concat(bar_rows, ignore_index=True) if bar_rows else pd.DataFrame()
    bars["date"] = pd.to_datetime(bars["date"])
    np.save(str(out_prefix) + ".npy", X)
    np.save(str(out_prefix) + "_mask.npy", M)
    bars.to_parquet(str(out_prefix) + "_bars.parquet", index=False)
    print(f"시퀀스 {len(X)}행 x 길이{seq_len} 저장 ({time.time() - started:.0f}s)", flush=True)
    return X, M, bars


def lgbm_baseline(train: pd.DataFrame, test: pd.DataFrame, cols: list[str], seed: int) -> np.ndarray:
    import lightgbm as lgb

    clf = lgb.LGBMClassifier(random_state=seed, n_jobs=-1, verbose=-1, **BASE_PARAMS)
    clf.fit(train[cols], train["label_profit_20d"].astype(int))
    return clf.predict_proba(test[cols])[:, 1]


class SegTransformer:
    """구간 토큰 인코더 (torch 모델 래퍼; 상태 저장을 위해 모듈을 함수로 분리)."""

    @staticmethod
    def build(n_feat: int, seq_len: int, d_model: int, layers: int, heads: int):
        import torch.nn as nn

        class Model(nn.Module):
            def __init__(self):
                super().__init__()
                self.inp = nn.Linear(n_feat, d_model)
                self.pos = nn.Embedding(seq_len, d_model)
                layer = nn.TransformerEncoderLayer(
                    d_model=d_model, nhead=heads, dim_feedforward=4 * d_model,
                    dropout=0.1, batch_first=True, activation="gelu",
                )
                self.enc = nn.TransformerEncoder(layer, num_layers=layers, enable_nested_tensor=False)
                self.head = nn.Sequential(nn.LayerNorm(2 * d_model), nn.Linear(2 * d_model, 1))

            def forward(self, x, pad_mask):
                pos = self.pos.weight[: x.size(1)]
                h = self.enc(self.inp(x) + pos, src_key_padding_mask=pad_mask)
                last = h[:, -1]
                valid = (~pad_mask).float().unsqueeze(-1)
                mean = (h * valid).sum(1) / valid.sum(1).clamp(min=1.0)
                import torch

                return self.head(torch.cat([last, mean], dim=1)).squeeze(-1)

        return Model()


def train_transformer(Xtr, Mtr, ytr, Xte, Mte, args, norm_mean, norm_std):
    import torch
    import torch.nn as nn

    torch.manual_seed(args.seed)
    rng = np.random.default_rng(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"디바이스: {device}", flush=True)

    def norm(X):
        Xn = np.nan_to_num((X - norm_mean) / norm_std, nan=0.0)
        return np.clip(Xn, -8.0, 8.0).astype(np.float32)

    Xtr_n, Xte_n = norm(Xtr), norm(Xte)
    model = SegTransformer.build(Xtr.shape[2], Xtr.shape[1], args.d_model, args.layers, args.heads).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-2)
    loss_fn = nn.BCEWithLogitsLoss()
    xt = torch.from_numpy(Xtr_n)
    mt = torch.from_numpy(Mtr)
    yt = torch.from_numpy(ytr.astype(np.float32))
    n = len(xt)
    for epoch in range(args.epochs):
        model.train()
        perm = rng.permutation(n)
        total = 0.0
        for i in range(0, n, args.batch_size):
            idx = perm[i: i + args.batch_size]
            xb, mb, yb = xt[idx].to(device), mt[idx].to(device), yt[idx].to(device)
            opt.zero_grad()
            out = model(xb, mb)
            loss = loss_fn(out, yb)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            total += float(loss.detach()) * len(idx)
        print(f"epoch {epoch + 1}/{args.epochs} loss={total / n:.4f}", flush=True)
    model.eval()
    probs = np.empty(len(Xte_n), dtype=np.float64)
    with torch.no_grad():
        for i in range(0, len(Xte_n), args.batch_size):
            xb = torch.from_numpy(Xte_n[i: i + args.batch_size]).to(device)
            mb = torch.from_numpy(Mte[i: i + args.batch_size]).to(device)
            probs[i: i + args.batch_size] = torch.sigmoid(model(xb, mb)).cpu().numpy()
    return probs, model


def main() -> int:
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    parser = argparse.ArgumentParser(description="v6 구간 토큰 트랜스포머 파일럿")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--max-symbols", type=int, default=3000)
    parser.add_argument("--seq-len", type=int, default=16)
    parser.add_argument("--stride", type=int, default=5)
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--d-model", type=int, default=64)
    parser.add_argument("--layers", type=int, default=2)
    parser.add_argument("--heads", type=int, default=4)
    parser.add_argument("--batch-size", type=int, default=512)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--rebuild", action="store_true")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    model_dir = data_dir / "model"
    out_prefix = model_dir / f"v6_seq_{args.max_symbols}_L{args.seq_len}"
    started = time.time()

    if args.rebuild or not (Path(str(out_prefix) + ".npy").exists() and Path(str(out_prefix) + "_bars.parquet").exists()):
        X, M, bars = build_sequences(data_dir, args.max_symbols, args.seq_len, args.stride, out_prefix)
    else:
        X = np.load(str(out_prefix) + ".npy")
        M = np.load(str(out_prefix) + "_mask.npy")
        bars = pd.read_parquet(str(out_prefix) + "_bars.parquet")
        bars["date"] = pd.to_datetime(bars["date"])
        print(f"기존 시퀀스 로드 {len(X)}행", flush=True)

    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))
    is_train = (bars["date"] < cutoff).to_numpy()
    fut20_all = bars["fut_ret_20d_net"].to_numpy(dtype=float)
    fut5_all = (1.0 + bars["fut_ret_5d"].to_numpy(dtype=float)) * (1.0 - 0.0105) - 1.0
    clean = (np.abs(fut20_all) <= 5.0) & (np.abs(fut5_all) <= 2.0)
    test_idx = np.flatnonzero(~is_train & clean)
    train_idx = np.flatnonzero(is_train)
    y_test = bars["label_profit_20d"].to_numpy(dtype=float)[test_idx].astype(int)
    fut20_test = fut20_all[test_idx]
    print(f"학습 {len(train_idx)}행 테스트(정제) {len(test_idx)}행 cutoff={cutoff}", flush=True)

    flat_train = X[train_idx].reshape(-1, X.shape[2])
    norm_mean = np.nanmean(flat_train, axis=0).astype(np.float32)
    norm_std = np.nanstd(flat_train, axis=0).astype(np.float32)
    norm_std = np.where(norm_std > 0, norm_std, 1.0).astype(np.float32)
    del flat_train

    y_train = bars["label_profit_20d"].to_numpy(dtype=float)[train_idx]
    prob_tf, model = train_transformer(
        X[train_idx], M[train_idx], y_train, X[test_idx], M[test_idx], args, norm_mean, norm_std
    )

    train_bars = bars.iloc[train_idx]
    test_bars = bars.iloc[test_idx]
    full_cols = [c for c in BAR_COLUMNS if c in bars.columns]
    prob_old = lgbm_baseline(train_bars, test_bars, OLD_COLUMNS, args.seed)
    prob_full = lgbm_baseline(train_bars, test_bars, full_cols, args.seed)

    variants = {
        "TRANSFORMER": clean_metrics(y_test, fut20_test, prob_tf),
        "LGBM_OLD31": clean_metrics(y_test, fut20_test, prob_old),
        "LGBM_FULL": clean_metrics(y_test, fut20_test, prob_full),
    }
    for name, m in variants.items():
        print(
            f"[{name}] AUC={m['auc20']} top20mean={m['top20_mean_pct']}% med={m['top20_median_pct']}% win={m['top20_win_pct']}%",
            flush=True,
        )

    import torch

    art_path = model_dir / "v6_transformer.pt"
    torch.save(
        {
            "state_dict": model.state_dict(),
            "config": {
                "seq_len": args.seq_len, "d_model": args.d_model, "layers": args.layers,
                "heads": args.heads, "token_columns": TOKEN_COLUMNS,
            },
            "norm_mean": norm_mean, "norm_std": norm_std,
            "metrics": variants,
        },
        art_path,
    )
    out = {
        "cutoff": cutoff,
        "max_symbols": args.max_symbols,
        "seq_len": args.seq_len,
        "epochs": args.epochs,
        "train_rows": int(len(train_idx)),
        "test_rows_clean": int(len(test_idx)),
        "variants": variants,
        "elapsed_s": round(time.time() - started, 1),
        "artifact": str(art_path),
    }
    out_path = model_dir / "iterate_v6.json"
    out_path.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"결과 저장: {out_path}, 모델: {art_path}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
