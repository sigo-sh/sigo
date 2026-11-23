import { useMemo } from "react";
import type { Locale } from "date-fns";

import { getDateFnsLocale } from "@/platform/i18n/dateFnsLocale";
import { useLocaleLang } from "@/platform/i18n/localeStore";

// 从当前 lang 派生 date-fns Locale，供 DatePicker 等组件使用
export function useDateFnsLocale(): Locale {
  const lang = useLocaleLang();
  return useMemo(() => getDateFnsLocale(lang), [lang]);
}
