import type { ThemePalette } from "./theme";

export const MA_PERIODS = [5, 20, 60, 120] as const;

export interface MaLine {
  period: number;
  color: string;
}

/** 이평선 색을 테마 팔레트에서 가져온다. 범례와 차트 라인이 같은 값을 쓴다. */
export function getMaLines(palette: ThemePalette): MaLine[] {
  return MA_PERIODS.map((period, index) => ({ period, color: palette.ma[index] }));
}
