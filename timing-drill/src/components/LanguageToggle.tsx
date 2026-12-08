import { setLocale, t, useLocale, type Locale } from "../i18n";

const OPTIONS: Locale[] = ["en", "ko"];

/** 상단 바·독립 화면에서 쓰는 EN/KO 언어 전환. */
export function LanguageToggle() {
  const locale = useLocale();

  return (
    <div className="lang-toggle" role="group" aria-label={t("lang.aria")}>
      {OPTIONS.map((option) => (
        <button
          key={option}
          type="button"
          className={locale === option ? "active" : ""}
          aria-pressed={locale === option}
          title={option === "en" ? "English" : "한국어"}
          onClick={() => setLocale(option)}
        >
          <span translate="no">{option.toUpperCase()}</span>
        </button>
      ))}
    </div>
  );
}
