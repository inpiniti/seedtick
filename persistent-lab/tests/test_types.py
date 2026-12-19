from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pandas as pd

from persistent_lab.types import dumps_json, jsonable, loads_json, utc_now


def test_jsonable_handles_numpy_paths_and_non_finite() -> None:
    assert jsonable(None) is None
    assert jsonable("text") == "text"
    assert jsonable(True) is True
    assert jsonable(3) == 3
    assert jsonable(1.5) == 1.5
    assert jsonable(float("nan")) is None
    assert jsonable(float("inf")) is None
    assert jsonable(np.int64(7)) == 7
    assert jsonable(np.float32(2.5)) == 2.5
    assert jsonable(np.array([1, 2, 3])) == [1, 2, 3]
    assert jsonable(Path("a/b")) == str(Path("a/b"))
    assert jsonable({"k": (1, 2), "s": {3}}) == {"k": [1, 2], "s": [3]}
    assert jsonable(pd.Timestamp("2024-01-02")) == "2024-01-02T00:00:00"


def test_dumps_json_and_loads_json() -> None:
    payload = {"한글": "값", "none": None, "numpy": np.array([1.5, float("nan")])}
    text = dumps_json(payload)
    assert "한글" in text
    assert json.loads(text) == {"한글": "값", "none": None, "numpy": [1.5, None]}
    assert loads_json(text) == {"한글": "값", "none": None, "numpy": [1.5, None]}
    assert loads_json("") is None
    assert loads_json("   ", default={"d": 1}) == {"d": 1}
    assert loads_json("not json", default="fallback") == "fallback"
    assert loads_json(None, default=[]) == []


def test_utc_now_iso_format() -> None:
    now = utc_now()
    assert "T" in now
    assert now.endswith("+00:00")
