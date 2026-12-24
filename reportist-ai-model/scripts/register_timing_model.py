"""analyzer의 timing LightGBM 모델을 이 프로젝트 카탈로그에 등록해요.

원본: reportist-analyzer/data/timing_model/model/
  clf_model.txt + reg_model.txt + model_meta.json + metrics.json
복사본: reportist-ai-model/data/models/timing_lgbm/

사용법 (레포 루트 기준):
  python reportist-ai-model/scripts/register_timing_model.py
"""

from __future__ import annotations

import argparse
import json
import shutil
from datetime import UTC, datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = PROJECT_ROOT.parent
SOURCE_DIR = REPO_ROOT / "reportist-analyzer" / "data" / "timing_model" / "model"
TARGET_DIR = PROJECT_ROOT / "data" / "models" / "timing_lgbm"


def main() -> None:
    parser = argparse.ArgumentParser(description="timing 모델을 카탈로그에 등록해요")
    parser.add_argument("--source-dir", type=Path, default=SOURCE_DIR)
    parser.add_argument("--created-at", default=datetime.now(UTC).date().isoformat())
    args = parser.parse_args()

    source: Path = args.source_dir
    for name in ("clf_model.txt", "reg_model.txt", "model_meta.json"):
        if not (source / name).is_file():
            raise SystemExit(f"원본 모델 파일을 찾지 못했어요: {source / name}")

    TARGET_DIR.mkdir(parents=True, exist_ok=True)
    for name in ("clf_model.txt", "reg_model.txt"):
        shutil.copy2(source / name, TARGET_DIR / name)

    meta_src = json.loads((source / "model_meta.json").read_text(encoding="utf-8"))
    metrics = meta_src.get("metrics", {})
    metrics_path = source / "metrics.json"
    if metrics_path.is_file():
        metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
    feature_columns = list(meta_src["feature_columns"])

    meta = {
        "id": "timing_lgbm",
        "name": "타이밍 LightGBM (수익 확률·기대 수익률)",
        "description": (
            "미국 주식 일봉 피처 31개로 20거래일 뒤 비용 차감 수익 가능성과 기대 수익률을 예측해요. "
            "LightGBM 분류기와 회귀기를 함께 써요."
        ),
        "purpose": (
            "타이밍 드릴 AI 플레이어의 매수·매도 판단 신호로 쓰기 위해 만들었어요. "
            "예측만 하고 주문은 실행하지 않아요."
        ),
        "version": "1.0.0",
        "created_at": str(args.created_at),
        "updated_at": str(args.created_at),
        "kind": "lgbm_native",
        "predictor": "classifier_regressor",
        "feature_columns": feature_columns,
        "threshold": meta_src.get("buy_prob_threshold"),
        "calibration": meta_src.get("calibration"),
        "metrics": metrics,
        "tags": ["timing", "lightgbm", "classifier", "regressor"],
        "classifier_file": "clf_model.txt",
        "regressor_file": "reg_model.txt",
        "output_description": (
            "probability는 20거래일 뒤 비용 차감 수익 확률이에요. "
            "expected_value는 기대 수익률이에요. 기준값을 넘으면 label이 positive예요."
        ),
        "sample_input": {name: 0.0 for name in feature_columns},
    }
    (TARGET_DIR / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"등록했어요: {TARGET_DIR}")


if __name__ == "__main__":
    main()
