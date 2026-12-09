import { ChevronDown, MessageSquare, Moon, Settings, Sun } from "lucide-react";
import { setLocale, t, useLocale, type Locale } from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { playSfx } from "../motion/sfx";
import type { Theme } from "../theme";
import { useTheme } from "./ThemeProvider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

interface SettingsMenuProps {
  /** 피드백 창을 여는 동작. 탑바에서만 전달하며, 없으면 메뉴에 피드백 항목을 그리지 않는다. */
  onOpenFeedback?: () => void;
  /** 피드백 항목에 커서·포커스가 닿으면 모달 청크를 미리 불러온다. */
  onFeedbackIntent?: () => void;
}

const LANGUAGE_OPTIONS: readonly { value: Locale; label: string; shortcut: string }[] = [
  { value: "en", label: "English", shortcut: "EN" },
  { value: "ko", label: "한국어", shortcut: "KO" },
];

/**
 * 언어·화면 모드·피드백을 한곳에 모은 설정 드롭다운 메뉴.
 * 라디오 항목은 메뉴를 닫지 않고 즉시 적용되며, 피드백 항목은 메뉴를 닫고 피드백 창을 연다.
 */
export function SettingsMenu({ onOpenFeedback, onFeedbackIntent }: SettingsMenuProps) {
  const locale = useLocale();
  const { theme, setTheme } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="settings-trigger"
        onPointerDown={(event) =>
          spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
        }
        aria-label={t("settings.title")}
      >
        <Settings size={16} aria-hidden="true" />
        <span>{t("settings.title")}</span>
        <ChevronDown size={14} className="settings-trigger-chevron" aria-hidden="true" />
      </DropdownMenuTrigger>

      <DropdownMenuContent>
        <DropdownMenuRadioGroup
          value={locale}
          onValueChange={(value) => {
            if (value === "en" || value === "ko") setLocale(value);
          }}
        >
          <DropdownMenuLabel>{t("settings.language")}</DropdownMenuLabel>
          {LANGUAGE_OPTIONS.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              label={option.label}
              closeOnClick={false}
            >
              <span translate="no">{option.label}</span>
              <DropdownMenuShortcut>{option.shortcut}</DropdownMenuShortcut>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>

        <DropdownMenuSeparator />

        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(value) => {
            if (value === "light" || value === "dark") {
              setTheme(value as Theme);
              playSfx("click");
            }
          }}
        >
          <DropdownMenuLabel>{t("settings.appearance")}</DropdownMenuLabel>
          <DropdownMenuRadioItem value="light" label={t("settings.themeLight")} closeOnClick={false}>
            <Sun size={16} aria-hidden="true" />
            <span>{t("settings.themeLight")}</span>
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark" label={t("settings.themeDark")} closeOnClick={false}>
            <Moon size={16} aria-hidden="true" />
            <span>{t("settings.themeDark")}</span>
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>

        {onOpenFeedback && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              label={t("topbar.feedback")}
              onClick={onOpenFeedback}
              onMouseEnter={onFeedbackIntent}
              onFocus={onFeedbackIntent}
            >
              <MessageSquare size={16} aria-hidden="true" />
              <span>{t("topbar.feedback")}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
