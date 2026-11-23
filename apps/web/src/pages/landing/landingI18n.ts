import { setupI18n, type I18n, type Messages } from "@lingui/core";

import type { Locale } from "@sigla/i18n-locales";

/** landing 不复用 AppRoot 的客户端单例，每次 prerender 都得到独立 locale 状态。 */
export function createLandingI18n(locale: Locale, messages: Messages): I18n {
  return setupI18n({ locale, messages: { [locale]: messages } });
}
