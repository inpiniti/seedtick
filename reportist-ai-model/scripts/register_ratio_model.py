"""analyzer의 비율 캔들 모델을 이 프로젝트 카탈로그에 등록해요.

원본: reportist-analyzer/data/timing_model/model_ratio/
  reg_model.txt + model_meta.json  (scripts/timing_model/train_ratio_model.py 결과)
복사본: reportist-ai-model/data/models/ratio5_lgbm/

사용법 (레포 루트 기준):
  python reportist-ai-model/scripts/register_ratio_model.py
"""

from __future__ import annotations

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = PROJECT_ROOT.parent
SOURCE_DIR = REPO_ROOT / "reportist-analyzer" / "data" / "timing_model" / "model_ratio"
TARGET_DIR = PROJECT_ROOT / "data" / "models" / "ratio5_lgbm"

# 120일 고점 10,000원 -> 저점 2,800원 -> 현재 3,600원 반등 초입의 수학적으로 일관된 예시 차트
CANONICAL_SAMPLE_INPUT: dict[str, float] = {
    "w5_start": 80.0,
    "w5_cur": 90.0,
    "w5_min": 75.0,
    "w5_max_time": 75.0,
    "w5_min_time": 25.0,
    "w20_start": 80.0,
    "w20_cur": 72.0,
    "w20_min": 56.0,
    "w20_max_time": 15.0,
    "w20_min_time": 65.0,
    "w60_start": 75.0,
    "w60_cur": 45.0,
    "w60_min": 35.0,
    "w60_max_time": 10.0,
    "w60_min_time": 80.0,
    "w120_start": 40.0,
    "w120_cur": 36.0,
    "w120_min": 28.0,
    "w120_max_time": 45.0,
    "w120_min_time": 90.0,
    "w5_max_rel120": 40.0,
    "w20_max_rel120": 50.0,
    "w60_max_rel120": 80.0,
}


def _describe_features(feature_columns: list[str]) -> str:
    n = len(feature_columns)
    if n == 23:
        return (
            "5/20/60/120일 수정주가 차트를 구간 최대가 기준 가격 비율(12개), "
            "최고·최저가 발생 시점 비율(8개), 120일 고점 대비 5/20/60일 고가 수준(3개) 등 "
            "총 23개 피처로 정규화해 5거래일 뒤 수익률(%)을 예측해요."
        )
    if n == 20:
        return (
            "5/20/60/120일 수정주가 차트를 구간 최대가 기준 가격 비율(12개)과 "
            "최고·최저가 발생 시점 비율(8개), 총 20개 피처로 정규화해 "
            "5거래일 뒤 수익률(%)을 예측해요."
        )
    return (
        f"5/20/60/120일 수정주가 차트를 비율 피처 {n}개로 정규화해 "
        "5거래일 뒤 수익률(%)을 예측해요."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="비율 캔들 모델을 카탈로그에 등록해요")
    parser.add_argument("--source-dir", type=Path, default=SOURCE_DIR)
    parser.add_argument("--created-at", default=datetime.now(UTC).date().isoformat())
    args = parser.parse_args()

    source: Path = args.source_dir
    reg_src = source / "reg_model.txt"
    meta_src_path = source / "model_meta.json"
    if not reg_src.is_file() or not meta_src_path.is_file():
        raise SystemExit(f"원본 모델 파일을 찾지 못했어요: {source}")

    meta_src = json.loads(meta_src_path.read_text(encoding="utf-8"))
    feature_columns = list(meta_src["feature_columns"])
    metrics = meta_src.get("metrics", {})

    TARGET_DIR.mkdir(parents=True, exist_ok=True)
    # Windows에서 CRLF로 복사되면 로딩 크래시가 날 수 있어 LF로 정규화해요.
    (TARGET_DIR / "reg_model.txt").write_bytes(reg_src.read_bytes().replace(b"\r\n", b"\n"))

    sample_input = {col: CANONICAL_SAMPLE_INPUT.get(col, 50.0) for col in feature_columns}
    caveat = (
        " 종목·국가·시기·거시 정보는 피처에 넣지 않았어요. "
        "학습 데이터는 현존 상장 종목 기준(상장폐지 미포함, 생존 편향 존재)이며 "
        "예측값은 수수료·세금·슬리피지 차감 전 수익률이에요."
    )

    meta = {
        "id": "ratio5_lgbm",
        "name": "비율 캔들 LightGBM (5일 뒤 수익률)",
        "description": _describe_features(feature_columns) + caveat,
        "purpose": (
            "차트 가격·시간 비율만으로 단기(5거래일) 수익률 예측력을 검증하기 위한 실험 모델이에요. "
            "예측만 하고 주문은 실행하지 않아요."
        ),
        "version": "1.0.0",
        "created_at": str(args.created_at),
        "updated_at": str(args.created_at),
        "kind": "lgbm_native",
        "predictor": "regressor",
        "feature_columns": feature_columns,
        "threshold": None,
        "calibration": None,
        "metrics": metrics,
        "tags": ["ratio", "lightgbm", "regressor", f"f{len(feature_columns)}"],
        "classifier_file": None,
        "regressor_file": "reg_model.txt",
        "output_description": (
            "prediction은 5거래일 뒤 예상 수익률(% 단위, 거래비용 차감 전)이에요. "
            "예: 1.5이면 +1.5%예요."
        ),
        "sample_input": sample_input,
    }
    (TARGET_DIR / "meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"등록했어요: {TARGET_DIR} (피처 {len(feature_columns)}개)")


if __name__ == "__main__":
    main()
