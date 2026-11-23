import type { ReactNode } from "react";
import type { Messages } from "@lingui/core";
import { I18nProvider } from "@lingui/react";

import type { Locale } from "@sigla/i18n-locales";

import { createLandingI18n } from "./landingI18n";

interface LandingI18nProviderProps {
  readonly children: ReactNode;
  readonly locale: Locale;
  readonly messages: Messages;
}

export function LandingI18nProvider({ children, locale, messages }: LandingI18nProviderProps) {
  // 直接派生、不进 `useState`：locale 现在由路由给（`/` vs `/{locale}`），一旦被 useState
  // 的「只算一次」语义钉住，同一份文档里换 locale 就会静默留在旧 catalog 上。
  // React Compiler 已开，按 [locale, messages] 自动记忆化，无需手写 memo。
  const landingI18n = createLandingI18n(locale, messages);
  return <I18nProvider i18n={landingI18n}>{children}</I18nProvider>;
}
