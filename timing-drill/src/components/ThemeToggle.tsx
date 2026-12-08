import { Moon, Sun } from "lucide-react";
import { t, useLocale } from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { playSfx } from "../motion/sfx";
import { useTheme } from "./ThemeProvider";

/** 라이트·다크 테마 전환 버튼. 기존 사운드 토글과 같은 규격을 쓴다. */
export function ThemeToggle() {
  useLocale();
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const label = isDark ? t("theme.toLight") : t("theme.toDark");

  return (
    <button
      type="button"
      className={`sound-toggle theme-toggle ${isDark ? "" : "on"}`}
      onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
      onClick={() => {
        toggleTheme();
        playSfx("click");
      }}
      aria-label={label}
      aria-pressed={isDark}
      title={label}
    >
      {isDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
    </button>
  );
}
