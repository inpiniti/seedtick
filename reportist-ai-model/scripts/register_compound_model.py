"""analyzer의 복리·트레일링 모델(compound_lgbm)을 이 프로젝트 카탈로그에 등록해요.

원본: reportist-analyzer/data/timing_model/model_compound/
  clf_model.txt + reg_model.txt + model_meta.json  (scripts/timing_model/train_compound_model.py 결과)
복사본: reportist-ai-model/data/models/compound_lgbm/

사용법 (레포 루트 기준):
  python reportist-ai-model/scripts/register_compound_model.py
"""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = PROJECT_ROOT.parent
SOURCE_DIR = REPO_ROOT / "reportist-analyzer" / "data" / "timing_model" / "model_compound"
TARGET_DIR = PROJECT_ROOT / "data" / "models" / "compound_lgbm"
DEFAULT_BUY_PROB_THRESHOLD = 0.445

# 안정적 저변동 우상향 차트(120일 +22%, 일간 변동성 ~1.3%, 120일 고점 근접)의 수학적으로 일관된 예시 입력
CANONICAL_SAMPLE_INPUT: dict[str, float] = {
    "w5_start": 98.2,
    "w5_cur": 99.6,
    "w5_min": 97.5,
    "w5_max_time": 75.0,
    "w5_min_time": 25.0,
    "w20_start": 95.0,
    "w20_cur": 99.6,
    "w20_min": 94.1,
    "w20_max_time": 95.0,
    "w20_min_time": 10.0,
    "w60_start": 88.5,
    "w60_cur": 99.6,
    "w60_min": 87.2,
    "w60_max_time": 98.0,
    "w60_min_time": 5.0,
    "w120_start": 81.5,
    "w120_cur": 99.6,
    "w120_min": 80.0,
    "w120_max_time": 99.0,
    "w120_min_time": 4.0,
    "ret_1d": 0.006,
    "ret_5d": 0.014,
    "ret_20d": 0.048,
    "ret_60d": 0.125,
    "ret_120d": 0.222,
    "ma20_gap": 0.022,
    "ma60_gap": 0.058,
    "ma120_gap": 0.105,
    "ma20_over_60": 0.035,
    "ma60_over_120": 0.044,
    "vol_5d": 0.011,
    "vol_20d": 0.013,
    "vol_60d": 0.014,
    "down_vol_20d": 0.007,
    "down_vol_60d": 0.008,
    "mdd_60d": -0.038,
    "mdd_120d": -0.055,
    "pos_days_20d": 0.60,
    "pos_days_60d": 0.57,
    "trend_eff_60d": 0.34,
    "rsi14": 62.5,
    "natr_14": 0.016,
    "close_loc_5d": 0.68,
    "gap_abs_20d": 0.004,
    "log_volume_20d": 13.5,
    "volume_ratio_20": 1.15,
    "zero_vol_rate_60d": 0.0,
    "signed_run_days": 3.0,
}


def main() -> None:
    parser = argparse.ArgumentParser(description="복리·트레일링 모델을 카탈로그에 등록해요")
    parser.add_argument("--source-dir", type=Path, default=SOURCE_DIR)
    parser.add_argument("--created-at", default=datetime.now(UTC).date().isoformat())
    args = parser.parse_args()

    source: Path = args.source_dir
    reg_src = source / "reg_model.txt"
    clf_src = source / "clf_model.txt"
    meta_src_path = source / "model_meta.json"
    if not (reg_src.is_file() and clf_src.is_file() and meta_src_path.is_file()):
        raise SystemExit(f"원본 모델 파일을 찾지 못했어요: {source}")

    meta_src = json.loads(meta_src_path.read_text(encoding="utf-8"))
    feature_columns = list(meta_src["feature_columns"])
    policy = meta_src.get("policy", {})
    threshold = float(policy.get("buy_prob_threshold", DEFAULT_BUY_PROB_THRESHOLD))
    buy_log_ret = float(policy.get("buy_log_ret_threshold", 0.65))
    metrics = meta_src.get("metrics", {})

    TARGET_DIR.mkdir(parents=True, exist_ok=True)
    # Windows CRLF로 저장되면 LightGBM 로딩이 깨질 수 있어 LF로 정규화해요.
    (TARGET_DIR / "reg_model.txt").write_bytes(reg_src.read_bytes().replace(b"\r\n", b"\n"))
    (TARGET_DIR / "clf_model.txt").write_bytes(clf_src.read_bytes().replace(b"\r\n", b"\n"))

    sample_input = {col: CANONICAL_SAMPLE_INPUT.get(col, 0.0) for col in feature_columns}
    meta = {
        "id": "compound_lgbm",
        "name": "복리 트레일링 LightGBM (48피처 · 순승률/기대복리)",
        "description": (
            "5/20/60/120일 비율 캔들 20피처와 추세·이평선 정배열·변동성·하방리스크·최대낙폭·유동성 28피처, "
            "총 48개 인과적 OHLCV 피처로 왕복 슬리피지 1.0% 차감 후 손절(-10%)/트레일링(-15%) "
            "실현 복리 로그수익률(%)과 순승률을 함께 예측해요. 전 세계 24개 시장 32,257종목으로 "
            "경계 엠바고(horizon_end < 2023-12-01)를 지켜 학습했어요."
        ),
        "purpose": (
            "전액 복리 환경에서 고변동·하락 추세 잡주의 복리 잠식을 막고, "
            "원금 손실 확률을 낮추면서 트레일링 스탑으로 추세 수익을 길게 끌고 가기 위한 모델이에요. "
            "예측만 하고 주문은 실행하지 않아요."
        ),
        "version": "1.0.0",
        "created_at": str(args.created_at),
        "updated_at": str(args.created_at),
        "kind": "lgbm_native",
        "predictor": "classifier_regressor",
        "feature_columns": feature_columns,
        "threshold": threshold,
        "calibration": None,
        "metrics": metrics,
        "tags": ["compound", "trailing", "ratio", "lightgbm", "classifier", "regressor", f"f{len(feature_columns)}"],
        "classifier_file": "clf_model.txt",
        "regressor_file": "reg_model.txt",
        "output_description": (
            f"probability는 왕복 1% 슬리피지 차감 후 손절(-10%)/트레일링(-15%) 청산 시 순승률(net > 0)이에요. "
            f"expected_value는 기대 복리 로그수익률(%)이에요. "
            f"timing-drill에서는 기대 복리 >= +{buy_log_ret:.2f}% AND 순승률 >= {threshold:.3f}일 때 진입하고, "
            f"기준값({threshold:.3f})을 넘으면 label이 positive예요."
        ),
        "sample_input": sample_input,
    }
    (TARGET_DIR / "meta.json").write_bytes(
        (json.dumps(meta, ensure_ascii=False, indent=2) + "\n").replace("\r\n", "\n").encode("utf-8")
    )
    print(f"등록했어요: {TARGET_DIR} (피처 {len(feature_columns)}개, threshold={threshold:.3f})")


if __name__ == "__main__":
    main()
