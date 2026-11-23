import { DEFAULT_LOCALE, SUPPORTED_LOCALES, type Locale } from "@sigla/i18n-locales";

/** 中文按书写系统而非地区分：`zh-Hant-HK` 应进繁体，`zh-SG` 应进简体。 */
const CHINESE_BY_SCRIPT: Record<string, Locale> = { Hans: "zh-CN", Hant: "zh-TW" };

function matchOne(tag: string): Locale | undefined {
  let parsed: Intl.Locale;
  try {
    parsed = new Intl.Locale(tag).maximize();
  } catch {
    return undefined;
  }
  if (parsed.language === "zh" && parsed.script) return CHINESE_BY_SCRIPT[parsed.script];

  const exact = SUPPORTED_LOCALES.find((locale) => {
    const candidate = new Intl.Locale(locale);
    return candidate.language === parsed.language && candidate.region === parsed.region;
  });
  return (
    exact ??
    SUPPORTED_LOCALES.find((locale) => new Intl.Locale(locale).language === parsed.language)
  );
}

/**
 * 首次启动进哪个 locale（ADR-0210 §3：首启进 `/<locale>/trade/ETH`）。
 * 按系统首选语言顺序逐个匹配，全不中回落默认 locale。之后由「恢复上次路由」接管，用户在 App 内切的语言自然保留。
 */
export function pickInitialLocale(preferredLanguages: readonly string[]): Locale {
  for (const tag of preferredLanguages) {
    const matched = matchOne(tag);
    if (matched) return matched;
  }
  return DEFAULT_LOCALE;
}
