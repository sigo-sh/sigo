// 逐侧读数的格式化口径（SIGLA-485）—— Maximum / Margin / Available 三行共用一条规则，
// 口径逐字对齐 apps/web `OrderFooter` 的 `formatSides`：
//   `single-submit` 只显当前草稿 side 的单值；`dual-submit` 显 `buy / sell` 双值。
//
// 收成一个纯函数是因为这三行原来各写各的：Maximum / Margin 恒双值、Available 恒单值（读残留 side）。
// 接入模式后若不统一，`single-submit` 下 Available 会继续显示旧 side 的值。
import type { OrderSide } from "@sigla/perps";
import type { OrderEntryMode } from "@sigla/trade-settings";

export function formatSidesByEntryMode(
  entryMode: OrderEntryMode,
  side: OrderSide,
  format: (side: OrderSide) => string,
): string {
  return entryMode === "single-submit" ? format(side) : `${format("buy")} / ${format("sell")}`;
}
