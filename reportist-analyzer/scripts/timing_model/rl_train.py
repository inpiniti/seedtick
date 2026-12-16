"""강화학습 파이프라인: BC 초기화 → PPO 미세조정 → 10년 챌린지 평가 → 가중치 내보내기.

사용:
  python scripts/timing_model/rl_train.py --data-dir data/timing_model \
      [--max-symbols 8000] [--ppo-steps 524288] [--seed 7] [--init rl_checkpoint.pt]

- 학습 구간: 모델 메타의 cutoff(2023-11-19) 이전만. 평가(10년 챌린지)는 그 이후 구간.
- 이상 봉(|일간수익률|>100%)을 포함하는 에피소드는 만들지 않는다.
- 내보내기: rl_policy.npz + rl_meta.json (서버 numpy 추론용). 배포 활성화는 별도 환경변수.
"""
from __future__ import annotations

import argparse
import json
import pickle
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from rl_env import (  # noqa: E402
    ACTION_BUY,
    ACTION_PASS,
    EPISODE_BARS,
    OBS_DIM,
    RoundEnv,
    Series,
    build_obs,
    prepare_series,
    teacher_action,
)


def load_prepared(data_dir: Path, max_symbols: int, use_cache: bool) -> tuple[list[Series], dict]:
    cache = data_dir / "rl_prepared.pkl"
    if use_cache and cache.exists():
        with cache.open("rb") as fh:
            payload = pickle.load(fh)
        return payload["series"], payload["spy"]
    import pandas as pd

    raw_dir = data_dir / "raw"
    frames: dict[str, object] = {}
    market_dirs = [p for p in sorted(raw_dir.iterdir()) if p.is_dir()]
    # 전체 종목 수를 먼저 세어 시장별 할당량을 정한다 (메모리: 시장 하나씩만 로드)
    counts: dict[str, int] = {}
    for market_dir in market_dirs:
        files = sorted(market_dir.glob("batch_*.parquet"))
        if files:
            symbols = set()
            for f in files:
                symbols.update(pd.read_parquet(f, columns=["symbol"])["symbol"].unique().tolist())
            counts[market_dir.name] = len(symbols)
    total = sum(counts.values()) or 1
    for market_dir in market_dirs:
        files = sorted(market_dir.glob("batch_*.parquet"))
        if not files:
            continue
        market = market_dir.name
        take = max(10, int(max_symbols * counts[market] / total))
        symbols = set()
        for f in files:
            symbols.update(pd.read_parquet(f, columns=["symbol"])["symbol"].unique().tolist())
        symbols = sorted(symbols)
        idx = np.linspace(0, len(symbols) - 1, min(take, len(symbols))).astype(int)
        chosen = {symbols[i] for i in idx.tolist()}
        for f in files:
            part = pd.read_parquet(f)
            part = part[part["symbol"].isin(chosen)]
            for symbol, grp in part.groupby("symbol", sort=False):
                if len(grp) >= 400:
                    frames[str(symbol)] = grp
            del part
        print(f"[{market}] 샘플 {len(chosen)}종목 로드 (누적 {len(frames)})", flush=True)

    import lightgbm as lgb

    meta_path = data_dir / "model" / "model_meta.json"
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    clf = lgb.Booster(model_file=str(data_dir / "model" / "clf_model.txt"))
    reg = lgb.Booster(model_file=str(data_dir / "model" / "reg_model.txt"))
    series = prepare_series(frames, clf, reg, meta["feature_columns"])
    print(f"피처 준비 완료: {len(series)}종목", flush=True)

    spy_cache = data_dir / "spy_daily.parquet"
    if spy_cache.exists():
        spy_df = pd.read_parquet(spy_cache)
    else:
        import yfinance as yf

        spy_df = yf.download("SPY", period="max", interval="1d", progress=False, auto_adjust=True)
        spy_df = spy_df.reset_index()
        spy_df.columns = [str(c[0]) if isinstance(c, tuple) else str(c) for c in spy_df.columns]
        spy_df = spy_df.rename(columns={"Date": "date", "Close": "close"})[["date", "close"]]
        spy_df.to_parquet(spy_cache, index=False)
    spy = {
        str(d)[:10]: float(c)
        for d, c in zip(spy_df["date"].astype(str), spy_df["close"], strict=False)
        if c is not None and not (isinstance(c, float) and np.isnan(c))
    }
    if use_cache:
        with cache.open("wb") as fh:
            pickle.dump({"series": series, "spy": spy}, fh)
    return series, spy


def compute_standardizer(series: list[Series], cutoff: str) -> tuple[np.ndarray, np.ndarray]:
    rows = []
    cut = np.datetime64(cutoff)
    for s in series:
        mask = s.dates < cut
        if mask.sum() > 100:
            rows.append(s.features[mask][::7])
    x = np.vstack(rows).astype(np.float64)
    mean = np.nanmean(np.where(np.isnan(x), 0.0, x), axis=0)
    std = np.nanstd(np.where(np.isnan(x), 0.0, x), axis=0)
    std = np.where(std == 0, 1.0, std)
    return mean, std


def bc_dataset(env: RoundEnv, series: list[Series], cutoff: str, n_samples: int, buy_threshold: float, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
    cut = np.datetime64(cutoff)
    usable = []
    for s in series:
        hi = int(np.searchsorted(s.dates, cut, side="right")) - EPISODE_BARS
        if hi > 300:
            usable.append((s, hi))
    obs = np.empty((n_samples, OBS_DIM), dtype=np.float32)
    labels = np.empty(n_samples, dtype=np.int64)
    made = 0
    while made < n_samples:
        s, hi = usable[int(rng.integers(0, len(usable)))]
        t = int(rng.integers(240, hi))
        if s.bad[t]:
            continue
        prob, exp_ret = float(s.prob[t]), float(s.exp_ret[t])
        if rng.random() < 0.5:
            elapsed = int(rng.integers(0, 30))
            label = teacher_action(prob, exp_ret, False, None, 0, elapsed, buy_threshold)
            obs[made] = build_obs(s.features[t], env.mean, env.std, False, 0.0, float(s.closes[t]), 0, elapsed)
        else:
            held = int(rng.integers(1, 60))
            entry = float(s.closes[max(t - held, 0)])
            pnl = (float(s.closes[t]) / entry - 1.0) * 100.0 if entry > 0 else 0.0
            label = teacher_action(prob, exp_ret, True, pnl, held, 0, buy_threshold)
            obs[made] = build_obs(s.features[t], env.mean, env.std, True, entry, float(s.closes[t]), held, 0)
        labels[made] = label
        made += 1
    return obs, labels


def make_policy_class():
    import torch
    import torch.nn as nn

    class ActorCritic(nn.Module):
        def __init__(self, obs_dim: int, n_actions: int = 4):
            super().__init__()
            self.fc1 = nn.Linear(obs_dim, 128)
            self.fc2 = nn.Linear(128, 128)
            self.pi = nn.Linear(128, n_actions)
            self.v = nn.Linear(128, 1)

        def forward(self, x):
            h = torch.relu(self.fc2(torch.relu(self.fc1(x))))
            return self.pi(h), self.v(h).squeeze(-1)

    return ActorCritic


def masked_logits(logits, masks):

    return logits.masked_fill(~masks, -1e9)


def evaluate_challenge(policy_kind: str, model, series: list[Series], spy: dict, mean, std, cutoff: str, buy_threshold: float, seeds: int = 5) -> dict:
    """10년 챌린지 모사: 라운드 연속 플레이로 2,500거래일을 채운 뒤 최종 자본을 잰다."""
    import torch

    results = []
    for seed in range(seeds):
        rng = np.random.default_rng(1000 + seed)
        env = RoundEnv(series, spy, rng, eval_start=cutoff)
        env.set_standardizer(mean, std)
        capital = 1.0
        days = 0
        trades = 0
        wins = 0
        first_date = None
        last_date = None
        guard = 0
        while days < 2500 and guard < 5000:
            guard += 1
            obs, info = env.reset()
            if first_date is None:
                first_date = str(env.series.dates[env.start])[:10]
            ep_days = 0
            bought = False
            while True:
                s, t = env.series, env.t
                if policy_kind == "teacher":
                    pnl = (float(s.closes[t]) / env.entry_price - 1.0) * 100.0 if env.holding else None
                    # teacher_action은 elapsed를 인자로 받는다 (held 아님) - env.elapsed 사용
                    action = teacher_action(float(s.prob[t]), float(s.exp_ret[t]), env.holding, pnl, env.held, env.elapsed, buy_threshold)
                elif policy_kind == "pass":
                    action = ACTION_PASS if not env.holding else 1
                else:  # rl greedy
                    with torch.no_grad():
                        logits, _ = model(torch.as_tensor(obs).unsqueeze(0))
                        mask = torch.as_tensor(env.action_mask()).unsqueeze(0)
                        action = int(torch.argmax(masked_logits(logits, mask), dim=-1).item())
                if action == ACTION_BUY:
                    bought = True
                obs, reward, done, e_info = env.step(action)
                ep_days += 1
                if done:
                    capital *= float(env.equity)
                    days += ep_days
                    last_date = str(env.series.dates[min(env.t, len(env.series.dates) - 1)])[:10]
                    if bought:
                        trades += 1
                        if env.equity > 1.0:
                            wins += 1
                    break
        spy_growth = 1.0
        if first_date in spy and last_date in spy and spy[first_date] > 0:
            spy_growth = spy[last_date] / spy[first_date]
        results.append(
            {
                "seed": seed,
                "final_capital_x": round(capital, 4),
                "return_pct": round((capital - 1.0) * 100.0, 2),
                "spy_span_return_pct": round((spy_growth - 1.0) * 100.0, 2),
                "alpha_pct_vs_span_spy": round((capital / spy_growth - 1.0) * 100.0, 2),
                "trades": trades,
                "win_rate": round(wins / trades, 3) if trades else 0.0,
                "days": days,
            }
        )
    finals = np.array([r["final_capital_x"] for r in results])
    return {
        "seeds": results,
        "mean_final_capital_x": round(float(finals.mean()), 4),
        "median_final_capital_x": round(float(np.median(finals)), 4),
        "mean_return_pct": round(float((finals.mean() - 1.0) * 100.0), 2),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="강화학습 BC+PPO 학습")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--max-symbols", type=int, default=8000)
    parser.add_argument("--ppo-steps", type=int, default=524288)
    parser.add_argument("--bc-samples", type=int, default=200000)
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--init", default="", help="이어서 학습할 체크포인트(.pt)")
    parser.add_argument("--no-cache", action="store_true")
    parser.add_argument("--eval-seeds", type=int, default=5)
    args = parser.parse_args()

    import torch

    rng = np.random.default_rng(args.seed)
    torch.manual_seed(args.seed)
    data_dir = Path(args.data_dir)
    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))
    buy_threshold = float(meta.get("buy_prob_threshold", 0.4755))
    print(f"cutoff={cutoff} buy_threshold={buy_threshold}", flush=True)

    started = time.time()
    series, spy = load_prepared(data_dir, args.max_symbols, use_cache=not args.no_cache)
    print(f"준비 완료 {len(series)}종목 ({time.time() - started:.0f}s)", flush=True)
    mean, std = compute_standardizer(series, cutoff)

    ActorCritic = make_policy_class()
    model = ActorCritic(OBS_DIM)
    opt = torch.optim.Adam(model.parameters(), lr=1e-4)

    env0 = RoundEnv(series, spy, rng, train_end=cutoff)
    env0.set_standardizer(mean, std)

    if args.init:
        model.load_state_dict(torch.load(args.init, weights_only=True))
        print(f"체크포인트 로드: {args.init}", flush=True)
    else:
        # --- BC 초기화: 현재 규칙 정책 모방 (PPO 붕괴 방지를 위해 충분히 학습) ---
        print("BC 데이터 생성 중...", flush=True)
        bx, by = bc_dataset(env0, series, cutoff, args.bc_samples, buy_threshold, rng)
        bx_t = torch.as_tensor(bx)
        by_t = torch.as_tensor(by)
        bc_opt = torch.optim.Adam(model.parameters(), lr=1e-3)
        for epoch in range(8):
            perm = torch.randperm(len(bx_t))
            tot = 0.0
            for i in range(0, len(bx_t), 4096):
                idx = perm[i : i + 4096]
                logits, _ = model(bx_t[idx])
                loss = torch.nn.functional.cross_entropy(logits, by_t[idx])
                bc_opt.zero_grad()
                loss.backward()
                bc_opt.step()
                tot += float(loss.item()) * len(idx)
            print(f"BC epoch {epoch} loss {tot / len(bx_t):.4f}", flush=True)

    eval_bc = evaluate_challenge("teacher", model, series, spy, mean, std, cutoff, buy_threshold, seeds=args.eval_seeds)
    print("평가(teacher 규칙):", json.dumps(eval_bc, ensure_ascii=False), flush=True)
    if not args.init:
        eval_bc_model = evaluate_challenge("rl", model, series, spy, mean, std, cutoff, buy_threshold, seeds=args.eval_seeds)
        print("평가(BC 정책):", json.dumps(eval_bc_model, ensure_ascii=False), flush=True)

    # --- PPO 미세조정 ---
    n_envs = 32
    horizon = 256
    envs = [RoundEnv(series, spy, np.random.default_rng(args.seed + i), train_end=cutoff) for i in range(n_envs)]
    for e in envs:
        e.set_standardizer(mean, std)
    obs_list = [e.reset()[0] for e in envs]
    total_iters = max(1, args.ppo_steps // (n_envs * horizon))
    gamma, lam = 0.99, 0.95

    for it in range(total_iters):
        buf_obs = np.empty((horizon * n_envs, OBS_DIM), dtype=np.float32)
        buf_act = np.empty(horizon * n_envs, dtype=np.int64)
        buf_logp = np.empty(horizon * n_envs, dtype=np.float32)
        buf_rew = np.empty(horizon * n_envs, dtype=np.float32)
        buf_done = np.empty(horizon * n_envs, dtype=np.float32)
        buf_val = np.empty(horizon * n_envs, dtype=np.float32)
        buf_mask = np.empty((horizon * n_envs, 4), dtype=bool)
        buf_teacher = np.empty(horizon * n_envs, dtype=np.int64)
        ep_rets: list[float] = []

        cursor = 0
        for _step in range(horizon):
            obs_arr = np.stack(obs_list)
            mask_list = []
            teacher_list = []
            for e in envs:
                m = e.action_mask().copy()
                if not e.holding and e.elapsed < 5:
                    m[ACTION_PASS] = False  # 이른 패스 금지: 붕괴 방지
                mask_list.append(m)
                s_e, t_e = e.series, e.t
                pnl_e = (float(s_e.closes[t_e]) / e.entry_price - 1.0) * 100.0 if e.holding and e.entry_price > 0 else None
                teacher_list.append(
                    teacher_action(float(s_e.prob[t_e]), float(s_e.exp_ret[t_e]), e.holding, pnl_e, e.held, e.elapsed, buy_threshold)
                )
            mask_arr = np.stack(mask_list)
            with torch.no_grad():
                logits, values = model(torch.as_tensor(obs_arr))
                probs = torch.softmax(masked_logits(logits, torch.as_tensor(mask_arr)), dim=-1)
                dist = torch.distributions.Categorical(probs=probs)
                actions = dist.sample()
                logp = dist.log_prob(actions)
            actions_np = actions.numpy()
            for ei, env in enumerate(envs):
                act = int(actions_np[ei])
                next_obs, rew, done, info = env.step(act)
                buf_obs[cursor] = obs_arr[ei]
                buf_act[cursor] = act
                buf_logp[cursor] = float(logp[ei])
                buf_val[cursor] = float(values[ei])
                buf_mask[cursor] = mask_arr[ei]
                buf_teacher[cursor] = teacher_list[ei]
                buf_rew[cursor] = rew
                buf_done[cursor] = 1.0 if done else 0.0
                cursor += 1
                if done:
                    ep_rets.append(info.get("episode_return", 0.0))
                    next_obs = env.reset()[0]
                obs_list[ei] = next_obs

        advantages = np.zeros_like(buf_rew)
        with torch.no_grad():
            _, last_val = model(torch.as_tensor(np.stack(obs_list)))
        next_value = last_val.numpy().astype(np.float64)
        # 뒤에서 앞으로: env별 연속 구간을 horizon 경계에서 끊는 근사 (에피소드 내부 연속성 유지)
        values_seq = buf_val.reshape(horizon, n_envs)
        rew_seq = buf_rew.reshape(horizon, n_envs)
        done_seq = buf_done.reshape(horizon, n_envs)
        adv_seq = np.zeros_like(rew_seq)
        gae = np.zeros(n_envs)
        for t in reversed(range(horizon)):
            nv = next_value if t == horizon - 1 else values_seq[t + 1]
            delta = rew_seq[t] + gamma * nv * (1.0 - done_seq[t]) - values_seq[t]
            gae = delta + gamma * lam * (1.0 - done_seq[t]) * gae
            adv_seq[t] = gae
        advantages = adv_seq.reshape(-1)
        returns = advantages + buf_val

        obs_t = torch.as_tensor(buf_obs)
        act_t = torch.as_tensor(buf_act)
        logp_t = torch.as_tensor(buf_logp)
        adv_t = torch.as_tensor(advantages.astype(np.float32))
        ret_t = torch.as_tensor(returns.astype(np.float32))
        mask_t = torch.as_tensor(buf_mask)
        teacher_t = torch.as_tensor(buf_teacher)
        adv_t = (adv_t - adv_t.mean()) / (adv_t.std() + 1e-8)

        for _epoch in range(4):
            perm = torch.randperm(len(obs_t))
            for i in range(0, len(obs_t), 4096):
                idx = perm[i : i + 4096]
                logits, values_new = model(obs_t[idx])
                dist = torch.distributions.Categorical(probs=torch.softmax(masked_logits(logits, mask_t[idx]), dim=-1))
                new_logp = dist.log_prob(act_t[idx])
                ratio = torch.exp(new_logp - logp_t[idx])
                clipped = torch.clamp(ratio, 0.8, 1.2)
                surr = torch.min(ratio * adv_t[idx], clipped * adv_t[idx])
                vloss = torch.nn.functional.mse_loss(values_new, ret_t[idx])
                ent = dist.entropy().mean()
                bc_loss = torch.nn.functional.cross_entropy(logits, teacher_t[idx])
                loss = -surr.mean() + 0.5 * vloss - 0.01 * ent + 0.5 * bc_loss
                opt.zero_grad()
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 0.5)
                opt.step()

        mean_ep = float(np.mean(ep_rets)) if ep_rets else float("nan")
        print(f"[PPO {it + 1}/{total_iters}] episodes {len(ep_rets)} mean_ep_return {mean_ep:.4f} elapsed {time.time() - started:.0f}s", flush=True)
        torch.save(model.state_dict(), data_dir / "model" / "rl_checkpoint.pt")

    eval_teacher = evaluate_challenge("teacher", model, series, spy, mean, std, cutoff, buy_threshold, seeds=args.eval_seeds)
    eval_rl = evaluate_challenge("rl", model, series, spy, mean, std, cutoff, buy_threshold, seeds=args.eval_seeds)
    eval_pass = evaluate_challenge("pass", model, series, spy, mean, std, cutoff, buy_threshold, seeds=args.eval_seeds)
    report = {"teacher": eval_teacher, "rl": eval_rl, "always_pass": eval_pass, "cutoff": cutoff}
    print("평가 결과:", json.dumps(report, ensure_ascii=False, indent=2), flush=True)

    # --- numpy 추론용 가중치 내보내기 ---
    sd = {k: v.cpu().numpy() for k, v in model.state_dict().items()}
    np.savez_compressed(
        data_dir / "model" / "rl_policy.npz",
        fc1_w=sd["fc1.weight"], fc1_b=sd["fc1.bias"],
        fc2_w=sd["fc2.weight"], fc2_b=sd["fc2.bias"],
        pi_w=sd["pi.weight"], pi_b=sd["pi.bias"],
        v_w=sd["v.weight"], v_b=sd["v.bias"],
        obs_mean=mean, obs_std=std,
    )
    (data_dir / "model" / "rl_meta.json").write_text(
        json.dumps(
            {
                "format": "mlp_relu_v1",
                "feature_columns": meta["feature_columns"],
                "buy_prob_threshold": buy_threshold,
                "eval": report,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    print(f"내보내기 완료: {data_dir / 'model' / 'rl_policy.npz'}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
