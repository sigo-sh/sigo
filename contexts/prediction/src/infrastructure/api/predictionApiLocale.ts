import { isSupportedLocale, type Locale } from "@sigla/i18n-locales";

let currentLocale: Locale | undefined;

/** 浏览器壳的单用户 locale 配置；会随语言变的 BFF 端点必须带它（`localeInput`），让边缘缓存按语言分键。 */
export const predictionApiLocale = {
  set(locale: string | undefined): void {
    currentLocale = locale !== undefined && isSupportedLocale(locale) ? locale : undefined;
  },

  /** 客户端 query identity 使用与 URL 完全相同的 locale 真相源。 */
  get(): Locale | undefined {
    return currentLocale;
  },
};
