import { useCallback } from "react";

import { isSupportedLocale } from "@sigla/i18n-locales";

import { useLocaleLang } from "@/platform/i18n/localeStore";

/**
 * 为绝对路径自动添加当前语言前缀（如 /trade → /en-US/trade）。
 * - 已含 locale 前缀 → 原样返回
 * - "/" → "/{lang}"
 * - 仅处理以 "/" 开头的绝对路径
 */
export const useLocalizedPath = () => {
  const lang = useLocaleLang();

  return useCallback(
    (to: string): string => {
      if (!to || !to.startsWith("/")) return to;
      if (isSupportedLocale(to.split("/")[1])) return to;
      return to === "/" ? `/${lang}` : `/${lang}${to}`;
    },
    [lang],
  );
};
