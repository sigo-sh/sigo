import { useMemo, type ReactNode } from "react";
import { useLingui } from "@lingui/react/macro";

import { LocaleProvider, type LocaleConfig } from "@sigla/uikit/ui/locale-provider";

import { useDateFnsLocale } from "@/platform/i18n/useDateFnsLocale";

interface UIKitLocaleProviderProps {
  children: ReactNode;
}

// 业务侧桥接：把 Lingui 翻译 + date-fns Locale 注入到 uikit 组件（ADR-0020 决策6：
// uikit 保持 i18n-agnostic，通用原语文案由消费方注入）。
export function UIKitLocaleProvider({ children }: UIKitLocaleProviderProps) {
  const locale = useDateFnsLocale();
  const { t } = useLingui();

  const config = useMemo<LocaleConfig>(
    () => ({
      common: {
        cancelLabel: t`Cancel`,
        confirmLabel: t`Confirm`,
      },
      datePicker: {
        locale,
        timeLabel: t`Time`,
      },
      sideBadge: {
        buyLabel: t`B`,
        sellLabel: t`S`,
      },
      numberField: {
        clearLabel: t`Clear`,
        invalidMessage: t`Invalid value`,
      },
    }),
    [locale, t],
  );

  return <LocaleProvider config={config}>{children}</LocaleProvider>;
}
