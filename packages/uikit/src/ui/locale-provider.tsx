"use client";

import * as React from "react";
import type { Locale } from "date-fns";

// uikit 组件共享的 locale 与组件文案配置
// 优先级：组件 props > LocaleProvider 注入 > 组件内置默认值
interface CommonLocaleConfig {
  cancelLabel?: string;
  confirmLabel?: string;
}

interface DatePickerLocaleConfig {
  locale?: Locale;
  timeLabel?: string;
}

interface SideBadgeLocaleConfig {
  buyLabel?: React.ReactNode;
  sellLabel?: React.ReactNode;
}

interface NumberFieldLocaleConfig {
  /** 清除按钮的无障碍名。 */
  clearLabel?: string;
  /** 编辑被否决但调用方没给具体文案时的兜底错误。 */
  invalidMessage?: string;
}

interface LocaleConfig {
  common?: CommonLocaleConfig;
  datePicker?: DatePickerLocaleConfig;
  sideBadge?: SideBadgeLocaleConfig;
  numberField?: NumberFieldLocaleConfig;
}

const LocaleConfigContext = React.createContext<LocaleConfig | undefined>(undefined);

interface LocaleProviderProps {
  config: LocaleConfig;
  children: React.ReactNode;
}

function LocaleProvider({ config, children }: LocaleProviderProps) {
  return <LocaleConfigContext.Provider value={config}>{children}</LocaleConfigContext.Provider>;
}

function useLocaleConfig(): LocaleConfig | undefined {
  return React.useContext(LocaleConfigContext);
}

export { LocaleProvider, useLocaleConfig };
export type {
  CommonLocaleConfig,
  DatePickerLocaleConfig,
  LocaleConfig,
  LocaleProviderProps,
  NumberFieldLocaleConfig,
  SideBadgeLocaleConfig,
};
