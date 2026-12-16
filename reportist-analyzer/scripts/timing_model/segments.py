"""부호 런(sign-run) 구간화 — 종가 일별 부호가 바뀔 때 새 구간을 만든다.

정의:
- 하루 수익률의 부호가 직전 유효 부호와 다르면 새 구간을 시작한다.
  따라서 -0.1%의 하루 반전도 그 자체로 1일 하락 구간이 되며,
  다음 날 다시 상승하면 원래 랠리로 복귀하는 구간이 이어진다.
- 0%인 날은 구간을 바꾸지 않고 현재 구간에 붙인다(방향 유지).
- 구간 누적%는 구간 시작 전 종가 대비 구간 종료 종가의 누적 수익률이다.
  (2일, -5%)와 (5일, -5%)는 누적%는 같지만 평균 속도(avg_daily_pct)가 다르므로
  속도(speed_pct)도 함께 저장한다.

이 모듈은 순수 함수만 두어 단위 테스트와 무결성 검증을 네트워크 없이 할 수 있게 한다.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Segment:
    """하나의 부호 런 구간. 날짜는 호출자가 매핑한 원본 인덱스 기준이다."""

    direction: int  # +1 상승, -1 하락, 0 보합(시작 부분 0% 구간만)
    days: int
    cum_return_pct: float
    # 기하 평균 일간 속도(%/일). (2일,-5%)는 -2.53, (5일,-5%)는 -1.02 수준.
    speed_pct: float
    first_day_pct: float
    last_day_pct: float
    max_abs_day_pct: float  # 구간 내 절대값 최대 단일일 변동(%)
    start_idx: int  # 수익률 기준 시작 인덱스(가격 배열 인덱스)
    end_idx: int  # 수익률 기준 종료 인덱스(포함)


def _sign(value: float) -> int:
    if value > 0:
        return 1
    if value < 0:
        return -1
    return 0


def sign_runs(closes: list[float] | tuple[float, ...]) -> list[Segment]:
    """종가 시퀀스를 부호 런 구간 리스트로 변환한다.

    closes[0]은 기준가이며 구간은 closes[1:]의 수익률로만 구성된다.
    구간 cumulant는 구간 시작 전날 종가 대비로 계산하므로
    연속 구간들의 cumulant를 복리로 이으면 전체 수익률과 일치한다.
    """
    if len(closes) < 2:
        return []

    segments: list[Segment] = []
    current_dir = 0
    seg_start = 1  # 현재 구간 첫 수익률의 가격 인덱스
    seg_days = 0
    first_day_pct = 0.0
    last_day_pct = 0.0
    max_abs = 0.0

    def flush(end_idx: int) -> None:
        if seg_days == 0:
            return
        cum = (closes[end_idx] / closes[seg_start - 1] - 1.0) * 100.0
        speed = ((1.0 + cum / 100.0) ** (1.0 / seg_days) - 1.0) * 100.0
        segments.append(
            Segment(
                direction=current_dir,
                days=seg_days,
                cum_return_pct=cum,
                speed_pct=speed,
                first_day_pct=first_day_pct,
                last_day_pct=last_day_pct,
                max_abs_day_pct=max_abs,
                start_idx=seg_start,
                end_idx=end_idx,
            )
        )

    for idx in range(1, len(closes)):
        prev = closes[idx - 1]
        if prev <= 0:
            continue
        ret_pct = (closes[idx] / prev - 1.0) * 100.0
        day_dir = _sign(ret_pct)

        if day_dir == 0:
            # 보합일은 방향을 바꾸지 않고 현재 구간(없으면 보합 구간)에 붙인다.
            if seg_days == 0:
                current_dir = 0
                seg_start = idx
                first_day_pct = ret_pct
                max_abs = 0.0
            seg_days += 1
            last_day_pct = ret_pct
            continue

        if seg_days > 0 and day_dir != current_dir:
            flush(idx - 1)
            seg_start = idx
            seg_days = 0
            first_day_pct = ret_pct
            max_abs = 0.0
        elif seg_days == 0:
            seg_start = idx
            first_day_pct = ret_pct
            max_abs = 0.0

        current_dir = day_dir
        seg_days += 1
        last_day_pct = ret_pct
        max_abs = max(max_abs, abs(ret_pct))

    flush(len(closes) - 1)
    return segments


def segment_label(segment: Segment) -> str:
    """사람이 읽는 구간 표기. 예: (하락 2일, -5.00%)"""
    if segment.direction > 0:
        word = "상승"
    elif segment.direction < 0:
        word = "하락"
    else:
        word = "보합"
    sign = "+" if segment.cum_return_pct > 0 else ""
    return f"({word} {segment.days}일, {sign}{segment.cum_return_pct:.2f}%)"
