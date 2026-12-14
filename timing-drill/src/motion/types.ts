export interface ChartPoint {
  x: number;
  y: number;
}

export interface ChartGeometry {
  latest: ChartPoint | null;
  entry: ChartPoint | null;
  exit: ChartPoint | null;
  width: number;
  height: number;
}

/** lightweight-charts의 좌표계를 FX 레이어에 빌려주는 얇은 브릿지. */
export interface ChartBridge {
  getPoint: (time: number, price?: number) => ChartPoint | null;
  getGeometry: () => ChartGeometry | null;
  /** 실제로 차트에 그려진 마지막 봉의 시간. 스태거 대기 중인 봉은 포함하지 않는다. */
  getLatestBarTime: () => number | null;
}

export interface FxEvent {
  id: number;
  type: "buy" | "sell" | "pass";
  point: ChartPoint;
  label?: string;
  tone?: "up" | "down" | "neutral";
  /** 대박 익절처럼 강한 타격감이 필요한 순간에만 사용한다. */
  intensity?: "normal" | "critical";
}
