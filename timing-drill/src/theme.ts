export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "timing-drill:v1:theme";
export const THEME_COLOR: Record<Theme, string> = {
  light: "#fafafa",
  dark: "#09090b",
};

/** 차트·SVG·Canvas·모션이 CSS 변수와 같은 팔레트를 쓰도록 단일 소스로 정의한다. */
export interface ThemePalette {
  primary: string;
  primaryDeep: string;
  onPrimary: string;
  accent: string;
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
    border: string;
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
  light: {
    primary: "#171717",
    primaryDeep: "#27272a",
    onPrimary: "#ffffff",
    accent: "#0070f3",
    up: "#e5484d",
    down: "#2563eb",
    warn: "#d97706",
    muted: "#71717a",
    text: "#171717",
    surface: "#ffffff",
    surfaceElevated: "#fafafa",
    bg: "#fafafa",
    chartBg: "#ffffff",
    grid: "#f4f4f5",
    crosshair: "#a1a1aa",
    border: "#e4e4e7",
    candleUp: "#e5484d",
    candleDown: "#2563eb",
    candleBorderUp: "#e5484d",
    candleBorderDown: "#2563eb",
    volumeUp: "rgba(229, 72, 77, 0.2)",
    volumeDown: "rgba(37, 99, 235, 0.2)",
    ma: ["#d97706", "#2563eb", "#71717a", "#a1a1aa"],
    markerBuy: "#e5484d",
    markerSell: "#2563eb",
    markerPass: "#71717a",
    fxRgb: { buy: "229, 72, 77", sell: "37, 99, 235", pass: "113, 113, 122" },
    canvas: {
      bg0: "#ffffff",
      bg1: "#fafafa",
      border: "#e4e4e7",
      primary: "#171717",
      muted: "#71717a",
      sub: "#52525b",
      text: "#171717",
      up: "#e5484d",
      down: "#2563eb",
    },
    glowRgb: "23, 23, 23",
    glowAlpha: "0.14",
  },
  dark: {
    primary: "#f4f4f5",
    primaryDeep: "#ffffff",
    onPrimary: "#09090b",
    accent: "#3b82f6",
    up: "#f25f64",
    down: "#4b8bf5",
    warn: "#f59e0b",
    muted: "#71717a",
    text: "#f4f4f5",
    surface: "#111113",
    surfaceElevated: "#18181b",
    bg: "#09090b",
    chartBg: "#111113",
    grid: "#1c1c20",
    crosshair: "#71717a",
    border: "#27272a",
    candleUp: "#f25f64",
    candleDown: "#4b8bf5",
    candleBorderUp: "#ff787c",
    candleBorderDown: "#6ea2ff",
    volumeUp: "rgba(242, 95, 100, 0.26)",
    volumeDown: "rgba(75, 139, 245, 0.26)",
    ma: ["#f59e0b", "#60a5fa", "#a1a1aa", "#52525b"],
    markerBuy: "#f25f64",
    markerSell: "#4b8bf5",
    markerPass: "#a1a1aa",
    fxRgb: { buy: "242, 95, 100", sell: "75, 139, 245", pass: "161, 161, 170" },
    canvas: {
      bg0: "#111113",
      bg1: "#09090b",
      border: "#27272a",
      primary: "#f4f4f5",
      muted: "#71717a",
      sub: "#a1a1aa",
      text: "#f4f4f5",
      up: "#f25f64",
      down: "#4b8bf5",
    },
    glowRgb: "244, 244, 245",
    glowAlpha: "0.18",
  },
};

export function getThemePalette(theme: Theme): ThemePalette {
  return THEME_PALETTES[theme];
}

export function getSystemTheme(): Theme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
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

/** 기본 테마는 라이트(Geist Paper)이며, 사용자가 다크를 저장한 경우에만 다크를 연다. */
export function resolveInitialTheme(): Theme {
  return readStoredTheme() ?? "light";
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
