import type { SeriesMarker, Time, UTCTimestamp } from "lightweight-charts";
import type { DecisionResult } from "./types";

/** 매수·매도(또는 패스) 지점을 차트 마커로 만든다. 게임·리플레이가 함께 쓴다. */
export function buildResultMarkers(result: DecisionResult): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  if (result.entry_time && result.entry_price !== null) {
    markers.push({
      time: result.entry_time as UTCTimestamp,
      position: "atPriceBottom",
      shape: "arrowUp",
      color: "#3182f6",
      text: "매수",
      size: 2,
      price: result.entry_price,
    });
  }
  if (result.exit_time) {
    markers.push({
      time: result.exit_time as UTCTimestamp,
      position: "atPriceTop",
      shape: "arrowDown",
      color: isSell ? "#f04452" : "#8b95a1",
      text: isSell ? "매도" : "패스",
      size: 2,
      price: result.exit_price,
    });
  }
  return markers;
}
