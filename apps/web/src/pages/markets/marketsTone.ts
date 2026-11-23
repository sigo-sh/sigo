import type { SelectorCellTone } from "@/pages/trade/market-selector/selectorRows";

/** 单元格语义色 → 文本色类（涨跌色只走 `text-long` / `text-short`，用户配色档运行期写进 token）。 */
export const TONE_TEXT_CLASS: Readonly<Record<SelectorCellTone, string>> = {
  default: "text-foreground",
  positive: "text-long",
  negative: "text-short",
  muted: "text-muted-foreground",
};
