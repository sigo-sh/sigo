import { formatDateTime } from "@sigla/shared-kernel";

import { useLocaleLang } from "@/platform/i18n/localeStore";

/**
 * 时间戳（ms）→ 当前语言的日期时间串（公历 + 24 小时制 + 设备本地时区，口径见
 * `@sigla/shared-kernel` 的 `formatDateTime`）。
 *
 * 做成组件而不是让各表自己调门面：交易页的时间列住在**模块级 `COLUMNS` 常量**里，
 * 那里拿不到 hook，而 locale 只有 hook 能读（换语言要重渲）。包一层最小组件，
 * 12 个时间列一行改动即可跟着语言走。
 */
export function LocalDateTime({ ms }: { readonly ms: number }): string {
  const lang = useLocaleLang();
  return formatDateTime(ms, lang);
}
