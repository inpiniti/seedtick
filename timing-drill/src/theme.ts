export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "timing-drill:v1:theme";
export const THEME_COLOR: Record<Theme, string> = {
  light: "#f7f9fc",
  dark: "#070c16",
};

/** 차트·SVG·Canvas·모션이 CSS 변수와 같은 팔레트를 쓰도록 단일 소스로 정의한다. */
export interface ThemePalette {
  primary: string;
  primaryDeep: string;
  up: string;
  down: string;
  warn: string;
  muted: string;
  text: string;
  surface: string;
  surfaceElevated: string;
  bg: string;
  /** lightweight-charts 캔버스 배경. */
  chartBg: string;
  grid: string;
  crosshair: string;
  border: string;
  candleUp: string;
  candleDown: string;
  candleBorderUp: string;
  candleBorderDown: string;
  volumeUp: string;
  volumeDown: string;
  ma: readonly [string, string, string, string];
  markerBuy: string;
  markerSell: string;
  markerPass: string;
  fxRgb: Record<"buy" | "sell" | "pass", string>;
  canvas: {
    bg0: string;
    bg1: string;
    primary: string;
    muted: string;
    sub: string;
    text: string;
    up: string;
    down: string;
  };
  glowRgb: string;
  glowAlpha: string;
}

export const THEME_PALETTES: Record<Theme, ThemePalette> = {
  dark: {
    primary: "#4d8dff",
    primaryDeep: "#2f6fe4",
    up: "#ff5468",
    down: "#00d28a",
    warn: "#ffb547",
    muted: "#7f8ca3",
    text: "#e8eef8",
    surface: "#0e1728",
    surfaceElevated: "#142038",
    bg: "#070c16",
    chartBg: "#0a1120",
    grid: "#17243a",
    crosshair: "#6f86ad",
    border: "#22314b",
    candleUp: "#ff5468",
    candleDown: "#00d28a",
    candleBorderUp: "#ff7282",
    candleBorderDown: "#33e3a8",
    volumeUp: "rgba(255, 84, 104, 0.3)",
    volumeDown: "rgba(0, 210, 138, 0.3)",
    ma: ["#ff9500", "#3182f6", "#6b7684", "#b0b8c1"],
    markerBuy: "#3182f6",
    markerSell: "#f04452",
    markerPass: "#8b95a1",
    fxRgb: { buy: "77, 141, 255", sell: "255, 84, 104", pass: "148, 163, 184" },
    canvas: {
      bg0: "#0e1728",
      bg1: "#070c16",
      primary: "#4d8dff",
      muted: "#6c7a92",
      sub: "#9aa9c0",
      text: "#e8eef8",
      up: "#ff6b7d",
      down: "#00d28a",
    },
    glowRgb: "77, 141, 255",
    glowAlpha: "0.55",
  },
  light: {
    primary: "#3182f6",
    primaryDeep: "#1c64d6",
    up: "#f04452",
    down: "#03b26c",
    warn: "#ff9500",
    muted: "#8b95a1",
    text: "#191f28",
    surface: "#ffffff",
    surfaceElevated: "#f7f9fc",
    bg: "#f7f9fc",
    chartBg: "#ffffff",
    grid: "#e5e8eb",
    crosshair: "#b0b8c1",
    border: "#e5e8eb",
    candleUp: "#f04452",
    candleDown: "#03b26c",
    candleBorderUp: "#f04452",
    candleBorderDown: "#03b26c",
    volumeUp: "rgba(240, 68, 82, 0.22)",
    volumeDown: "rgba(3, 178, 108, 0.22)",
    ma: ["#ff9500", "#3182f6", "#6b7684", "#8b95a1"],
    markerBuy: "#3182f6",
    markerSell: "#f04452",
    markerPass: "#8b95a1",
    fxRgb: { buy: "49, 130, 246", sell: "240, 68, 82", pass: "139, 149, 161" },
    canvas: {
      bg0: "#ffffff",
      bg1: "#f7f9fc",
      primary: "#3182f6",
      muted: "#8b95a1",
      sub: "#4e5968",
      text: "#191f28",
      up: "#f04452",
      down: "#03b26c",
    },
    glowRgb: "49, 130, 246",
    glowAlpha: "0.22",
  },
};

export function getThemePalette(theme: Theme): ThemePalette {
  return THEME_PALETTES[theme];
}

export function getSystemTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

/** JSON.stringify로 저장된 값(`"light"`)과 raw 문자열을 모두 허용한다. */
function parseTheme(raw: string | null): Theme | null {
  if (raw === null) return null;
  const value = raw.replace(/^"|"$/g, "");
  return value === "light" || value === "dark" ? value : null;
}

export function readStoredTheme(): Theme | null {
  if (typeof window === "undefined") return null;
  try {
    return parseTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function storeTheme(theme: Theme): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // 저장소가 막힌 환경에서는 현재 세션 동안만 테마가 유지된다.
  }
}

export function resolveInitialTheme(): Theme {
  return readStoredTheme() ?? getSystemTheme();
}

export function isTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark";
}

/** React 마운트 전 인라인 스크립트와 동일한 DOM 동기화를 담당한다. */
export function applyThemeToDom(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLOR[theme]);
}
