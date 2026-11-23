import { isSupportedLocale, type Locale } from "@sigla/i18n-locales";

export type GammaLocale =
  | "en"
  | "zh"
  | "es"
  | "tr"
  | "de"
  | "fr"
  | "it"
  | "pt"
  | "th"
  | "vi"
  | "ms"
  | "id"
  | "ru"
  | "ko"
  | "ja";

const GAMMA_LOCALES: Readonly<Record<Locale, GammaLocale | undefined>> = {
  "en-US": "en",
  "zh-CN": "zh",
  "zh-TW": undefined,
  "ko-KR": "ko",
  "ja-JP": "ja",
  "es-LA": "es",
  "tr-TR": "tr",
  "de-DE": "de",
  "fr-FR": "fr",
  "it-IT": "it",
  "pt-PT": "pt",
  "fil-PH": undefined,
  "th-TH": "th",
  "vi-VN": "vi",
  "ms-MY": "ms",
  "id-ID": "id",
  "ru-RU": "ru",
};

/** Sigla locale → Gamma language locale；繁中与 Filipino 无上游版本，不借用其它语言。 */
export function toGammaLocale(locale: string | undefined): GammaLocale | undefined {
  return locale !== undefined && isSupportedLocale(locale) ? GAMMA_LOCALES[locale] : undefined;
}
