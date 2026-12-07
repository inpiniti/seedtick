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
}

export interface FxEvent {
  id: number;
  type: "buy" | "sell" | "pass";
  point: ChartPoint;
  label?: string;
  tone?: "up" | "down" | "neutral";
}
