"""모델 실험 v7 — 일별 수익 토큰 GPT 사전학습 + 미세조정 파일럿 (StockGPT 방식).

논문(StockGPT, arXiv:2404.05101)의 핵심을 우리 규율에 맞게 옮긴다:
- 일별 수익률을 토큰으로 이산화(25bp 구간, ±30% 클립)하고 256일 블록을 입력한다.
- 먼저 다음 토큰 예측(자기지도)으로 사전학습한 뒤, 20일 플러스 분류 헤드로 미세조정한다.
- 지표/분할 규율은 v5/v6와 동일하고, 같은 표본 봉의 LightGBM과 비교한다.

주의: 논문의 성과는 횡단면 롱숏 포트폴리오 기준이라 단일 종목 타이밍 게임과는
구조가 다르다. 이 파일럿은 신호 품질(AUC/top20)만 비교하고, 승격 판단은
기존 챌린지 확정 검증을 거친다.

사용:
  python scripts/timing_model/iterate_v7.py --data-dir data/timing_model --max-symbols 3000
산출물: model/v7_tokens_{N}.npz, v7_seq_{N}.npy, v7_bars_{N}.parquet,
        iterate_v7.json, v7_gpt.pt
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

from experiment_v2 import load_frames  # noqa: E402
from features import build_features  # noqa: E402
from iterate_v3 import add_v3_features  # noqa: E402
from iterate_v5 import add_shape_features, clean_metrics  # noqa: E402
from iterate_v6 import BAR_COLUMNS, lgbm_baseline  # noqa: E402

BIN_WIDTH_BP = 25
CLIP_BP = 3000
VOCAB = (2 * CLIP_BP) // BIN_WIDTH_BP + 1  # 241
BLOCK = 256


def returns_to_tokens(ret: np.ndarray) -> np.ndarray:
    bp = np.rint(ret * 10000.0).astype(np.int64)
    bp = np.clip(bp, -CLIP_BP, CLIP_BP)
    return ((bp + CLIP_BP) // BIN_WIDTH_BP).astype(np.int16)


def build_data(data_dir: Path, max_symbols: int, stride: int, cutoff: str, out_prefix: str, block: int = BLOCK):
    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet") if (data_dir / "spy_daily.parquet").exists() else None
    frames = load_frames(data_dir, max_symbols)
    print(f"프레임 {len(frames)}종목", flush=True)
    symbols = sorted(frames.keys())
    tok_rows: list[np.ndarray] = []
    lens: list[int] = []
    train_lens: list[int] = []
    seq_blocks: list[np.ndarray] = []
    bar_rows: list[pd.DataFrame] = []
    started = time.time()
    cut_ts = pd.Timestamp(cutoff)
    for s_idx, symbol in enumerate(symbols):
        feat = build_features(frames[symbol], benchmark=benchmark)
        if feat.empty or len(feat) < 400:
            tok_rows.append(np.zeros(0, dtype=np.int16))
            lens.append(0)
            train_lens.append(0)
            continue
        add_v3_features(feat)
        add_shape_features(feat)
        toks = returns_to_tokens(feat["ret_1d"].to_numpy(dtype=float))
        dates = pd.to_datetime(feat["date"])
        train_len = int((dates < cut_ts).sum())
        tok_rows.append(toks)
        lens.append(len(toks))
        train_lens.append(train_len)
        fut20 = feat["fut_ret_20d_net"].to_numpy(dtype=float)
        cand = np.arange(block - 1, len(feat), stride)
        cand = cand[~np.isnan(fut20[cand])]
        if len(cand):
            windows = np.stack([toks[t - block + 1: t + 1] for t in cand]).astype(np.int16)
            seq_blocks.append(windows)
            keep = ["date", "fut_ret_20d_net", "label_profit_20d", "fut_ret_5d", *BAR_COLUMNS]
            part = feat.iloc[cand][[c for c in keep if c in feat.columns]].copy()
            part["sym_idx"] = s_idx
            part["end_pos"] = cand
            bar_rows.append(part)
    del frames
    max_len = max(lens) if lens else 0
    tok_mat = np.zeros((len(symbols), max_len), dtype=np.int16)
    for i, row in enumerate(tok_rows):
        if len(row):
            tok_mat[i, : len(row)] = row
    X = np.concatenate(seq_blocks) if seq_blocks else np.zeros((0, BLOCK), dtype=np.int16)
    bars = pd.concat(bar_rows, ignore_index=True) if bar_rows else pd.DataFrame()
    bars["date"] = pd.to_datetime(bars["date"])
    np.savez_compressed(
        out_prefix + "_tokens.npz",
        tok=tok_mat,
        lens=np.array(lens, dtype=np.int32),
        train_lens=np.array(train_lens, dtype=np.int32),
    )
    np.save(out_prefix + "_seq.npy", X)
    bars.to_parquet(out_prefix + "_bars.parquet", index=False)
    print(f"토큰행 {tok_mat.shape} 윈도우 {len(X)} 저장 ({time.time() - started:.0f}s)", flush=True)
    return tok_mat, np.array(lens), np.array(train_lens), X, bars


def build_gpt(d_model: int, layers: int, heads: int, block: int = BLOCK):
    import torch
    import torch.nn as nn

    class GPT(nn.Module):
        def __init__(self):
            super().__init__()
            self.tok_emb = nn.Embedding(VOCAB, d_model)
            self.pos_emb = nn.Embedding(block, d_model)
            layer = nn.TransformerEncoderLayer(
                d_model=d_model, nhead=heads, dim_feedforward=4 * d_model,
                dropout=0.1, batch_first=True, activation="gelu",
            )
            self.enc = nn.TransformerEncoder(layer, num_layers=layers, enable_nested_tensor=False)
            self.ln_f = nn.LayerNorm(d_model)
            self.lm_head = nn.Linear(d_model, VOCAB)
            self.cls_head = nn.Linear(d_model, 1)

        def hidden(self, x):
            pos = torch.arange(x.size(1), device=x.device)
            h = self.tok_emb(x) + self.pos_emb(pos).unsqueeze(0)
            mask = torch.triu(torch.full((x.size(1), x.size(1)), float("-inf"), device=x.device), diagonal=1)
            h = self.enc(h, mask=mask)
            return self.ln_f(h)

        def forward_lm(self, x):
            return self.lm_head(self.hidden(x))

        def forward_cls(self, x):
            h = self.hidden(x)
            return self.cls_head(h[:, -1]).squeeze(-1)

    return GPT()


def pretrain(model, tok_mat, train_lens, steps: int, batch: int, lr: float, seed: int, block: int = BLOCK) -> None:
    import torch
    import torch.nn as nn

    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-2)
    loss_fn = nn.CrossEntropyLoss()
    usable = np.flatnonzero(train_lens >= block + 1)
    print(f"사전학습 풀 {len(usable)}종목 steps={steps} batch={batch} device={device}", flush=True)
    model.train()
    t0 = time.time()
    for step in range(1, steps + 1):
        syms = rng.choice(usable, size=batch, replace=True)
        starts = np.array([rng.integers(0, train_lens[s] - block) for s in syms])
        windows = np.stack([tok_mat[s, st: st + block + 1] for s, st in zip(syms, starts, strict=False)])
        x = torch.from_numpy(windows[:, :-1].astype(np.int64)).to(device)
        y = torch.from_numpy(windows[:, 1:].astype(np.int64)).to(device)
        opt.zero_grad()
        logits = model.forward_lm(x)
        loss = loss_fn(logits.reshape(-1, VOCAB), y.reshape(-1))
        loss.backward()
        nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
        if step % 100 == 0 or step == 1:
            print(f"pretrain step {step}/{steps} loss={float(loss.detach()):.4f} ({time.time() - t0:.0f}s)", flush=True)
    return model


def finetune(model, X, y, Xte, args):
    import torch
    import torch.nn as nn

    device = next(model.parameters()).device
    backbone_params = [p for n, p in model.named_parameters() if not n.startswith("cls_head")]
    head_params = [p for n, p in model.named_parameters() if n.startswith("cls_head")]
    opt = torch.optim.AdamW(
        [
            {"params": backbone_params, "lr": args.lr * 0.3},
            {"params": head_params, "lr": args.lr},
        ],
        weight_decay=1e-2,
    )
    loss_fn = nn.BCEWithLogitsLoss()
    rng = np.random.default_rng(args.seed)
    n = len(X)
    t0 = time.time()
    for epoch in range(args.epochs):
        model.train()
        perm = rng.permutation(n)
        total = 0.0
        for step_i, i in enumerate(range(0, n, args.batch_size)):
            idx = perm[i: i + args.batch_size]
            xb = torch.from_numpy(X[idx].astype(np.int64)).to(device)
            yb = torch.from_numpy(y[idx].astype(np.float32)).to(device)
            opt.zero_grad()
            loss = loss_fn(model.forward_cls(xb), yb)
            loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            total += float(loss.detach()) * len(idx)
            if step_i > 0 and step_i % 500 == 0:
                print(f"finetune epoch {epoch + 1} step {step_i} ({time.time() - t0:.0f}s)", flush=True)
        print(f"finetune epoch {epoch + 1}/{args.epochs} loss={total / n:.4f} ({time.time() - t0:.0f}s)", flush=True)
    model.eval()
    probs = np.empty(len(Xte), dtype=np.float64)
    with torch.no_grad():
        for i in range(0, len(Xte), args.batch_size):
            xb = torch.from_numpy(Xte[i: i + args.batch_size].astype(np.int64)).to(device)
            probs[i: i + args.batch_size] = torch.sigmoid(model.forward_cls(xb)).cpu().numpy()
    return probs


def main() -> int:
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    parser = argparse.ArgumentParser(description="v7 일별 토큰 GPT 사전학습+미세조정 파일럿")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--max-symbols", type=int, default=3000)
    parser.add_argument("--stride", type=int, default=5)
    parser.add_argument("--block-size", type=int, default=128)
    parser.add_argument("--pretrain-steps", type=int, default=800)
    parser.add_argument("--pretrain-batch", type=int, default=64)
    parser.add_argument("--pretrain-lr", type=float, default=3e-4)
    parser.add_argument("--epochs", type=int, default=2)
    parser.add_argument("--batch-size", type=int, default=256)
    parser.add_argument("--lr", type=float, default=1e-3)
    parser.add_argument("--d-model", type=int, default=96)
    parser.add_argument("--layers", type=int, default=3)
    parser.add_argument("--heads", type=int, default=4)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--rebuild", action="store_true")
    parser.add_argument("--skip-pretrain", action="store_true", help="사전학습 없이 미세조정만")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    model_dir = data_dir / "model"
    out_prefix = str(model_dir / f"v7_{args.max_symbols}_B{args.block_size}")
    started = time.time()

    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))

    seq_path = Path(out_prefix + "_seq.npy")
    bars_path = Path(out_prefix + "_bars.parquet")
    tok_path = Path(out_prefix + "_tokens.npz")
    if args.rebuild or not (seq_path.exists() and bars_path.exists() and tok_path.exists()):
        tok_mat, _lens, train_lens, X, bars = build_data(
            data_dir, args.max_symbols, args.stride, cutoff, out_prefix, block=args.block_size
        )
    else:
        saved = np.load(tok_path)
        tok_mat, train_lens = saved["tok"], saved["train_lens"]
        X = np.load(seq_path)
        bars = pd.read_parquet(bars_path)
        bars["date"] = pd.to_datetime(bars["date"])
        print(f"기존 데이터 로드 윈도우 {len(X)}행", flush=True)

    is_train = (bars["date"] < cutoff).to_numpy()
    fut20_all = bars["fut_ret_20d_net"].to_numpy(dtype=float)
    fut5_all = (1.0 + bars["fut_ret_5d"].to_numpy(dtype=float)) * (1.0 - 0.0105) - 1.0
    clean = (np.abs(fut20_all) <= 5.0) & (np.abs(fut5_all) <= 2.0)
    train_idx = np.flatnonzero(is_train)
    test_idx = np.flatnonzero(~is_train & clean)
    y_test = bars["label_profit_20d"].to_numpy(dtype=float)[test_idx].astype(int)
    fut20_test = fut20_all[test_idx]
    print(f"학습 {len(train_idx)}행 테스트(정제) {len(test_idx)}행 cutoff={cutoff}", flush=True)

    import torch

    torch.manual_seed(args.seed)
    model = build_gpt(args.d_model, args.layers, args.heads, block=args.block_size)
    if not args.skip_pretrain:
        pretrain(
            model, tok_mat, train_lens, args.pretrain_steps, args.pretrain_batch,
            args.pretrain_lr, args.seed, block=args.block_size,
        )
    y_train = bars["label_profit_20d"].to_numpy(dtype=float)[train_idx]
    prob_tf = finetune(model, X[train_idx], y_train, X[test_idx], args)

    train_bars = bars.iloc[train_idx]
    test_bars = bars.iloc[test_idx]
    from experiment_v2 import OLD_COLUMNS

    full_cols = [c for c in BAR_COLUMNS if c in bars.columns]
    prob_old = lgbm_baseline(train_bars, test_bars, OLD_COLUMNS, args.seed)
    prob_full = lgbm_baseline(train_bars, test_bars, full_cols, args.seed)

    variants = {
        "GPT_FINETUNE": clean_metrics(y_test, fut20_test, prob_tf),
        "LGBM_OLD31": clean_metrics(y_test, fut20_test, prob_old),
        "LGBM_FULL": clean_metrics(y_test, fut20_test, prob_full),
    }
    for name, m in variants.items():
        print(
            f"[{name}] AUC={m['auc20']} top20mean={m['top20_mean_pct']}% med={m['top20_median_pct']}% win={m['top20_win_pct']}%",
            flush=True,
        )

    art_path = model_dir / "v7_gpt.pt"
    torch.save(
        {
            "state_dict": model.state_dict(),
            "config": {
                "vocab": VOCAB, "bin_width_bp": BIN_WIDTH_BP, "clip_bp": CLIP_BP,
                "block": args.block_size, "d_model": args.d_model, "layers": args.layers, "heads": args.heads,
            },
            "metrics": variants,
        },
        art_path,
    )
    out = {
        "cutoff": cutoff,
        "max_symbols": args.max_symbols,
        "pretrain_steps": 0 if args.skip_pretrain else args.pretrain_steps,
        "epochs": args.epochs,
        "train_rows": int(len(train_idx)),
        "test_rows_clean": int(len(test_idx)),
        "variants": variants,
        "elapsed_s": round(time.time() - started, 1),
        "artifact": str(art_path),
    }
    out_path = model_dir / "iterate_v7.json"
    out_path.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"결과 저장: {out_path}, 모델: {art_path}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
