import { DEFAULT_LOCALE, isSupportedLocale, type Locale } from "@sigla/i18n-locales";

const LANGUAGE_FALLBACKS: Readonly<Record<string, Locale>> = {
  de: "de-DE",
  en: "en-US",
  es: "es-LA",
  fil: "fil-PH",
  fr: "fr-FR",
  id: "id-ID",
  // CLDR legacy 语言码：印尼语的旧码是 `in`（如 `tl` 之于 `fil`）。平台回 `in-ID` 时不认
  // 就整批掉回 `en-US`，而印尼语是有实装 catalog 的受支持语言。
  in: "id-ID",
  it: "it-IT",
  ja: "ja-JP",
  ko: "ko-KR",
  ms: "ms-MY",
  pt: "pt-PT",
  ru: "ru-RU",
  th: "th-TH",
  tl: "fil-PH",
  tr: "tr-TR",
  vi: "vi-VN",
};

/** 系统 BCP-47 locale → Sigla 支持的最接近 locale；繁简中文保持脚本语义。 */
export function resolvePreferredLocale(systemLocale: string | undefined): Locale {
  if (systemLocale === undefined) return DEFAULT_LOCALE;
  if (isSupportedLocale(systemLocale)) return systemLocale;

  const normalized = systemLocale.replaceAll("_", "-");
  if (isSupportedLocale(normalized)) return normalized;

  const [language = "", regionOrScript = ""] = normalized.toLowerCase().split("-");
  if (language === "zh") {
    return ["hant", "tw", "hk", "mo"].includes(regionOrScript) ? "zh-TW" : "zh-CN";
  }
  return LANGUAGE_FALLBACKS[language] ?? DEFAULT_LOCALE;
}

/** 持久化 JSON 可能损坏或来自已移除 locale；校验后才允许进入 store/catalog。 */
export function resolvePersistedLocale(value: unknown, fallback: Locale): Locale {
  return typeof value === "string" && isSupportedLocale(value) ? value : fallback;
}
