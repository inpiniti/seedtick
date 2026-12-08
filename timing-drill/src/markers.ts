import type { SeriesMarker, Time, UTCTimestamp } from "lightweight-charts";
import { t } from "./i18n";
import { THEME_PALETTES, type ThemePalette } from "./theme";
import type { DecisionResult } from "./types";

/** 매수·매도(또는 패스) 지점을 차트 마커로 만든다. 게임·내 기록이 함께 쓴다. */
export function buildResultMarkers(
  result: DecisionResult,
  palette: ThemePalette = THEME_PALETTES.light,
): SeriesMarker<Time>[] {
  const markers: SeriesMarker<Time>[] = [];
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  if (result.entry_time && result.entry_price !== null) {
    markers.push({
      time: result.entry_time as UTCTimestamp,
      position: "atPriceBottom",
      shape: "arrowUp",
      color: palette.markerBuy,
      text: t("decision.buy"),
      size: 2,
      price: result.entry_price,
    });
  }
  if (result.exit_time) {
    markers.push({
      time: result.exit_time as UTCTimestamp,
      position: "atPriceTop",
      shape: "arrowDown",
      color: isSell ? palette.markerSell : palette.markerPass,
      text: isSell ? t("decision.sell") : t("decision.pass"),
      size: 2,
      price: result.exit_price,
    });
  }
  return markers;
}
