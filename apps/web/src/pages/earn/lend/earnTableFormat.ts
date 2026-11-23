import type { EarnTableOrdering } from "@sigla/lending";

/** 两表卡片/表格断点：官方 `<1024px` 走卡片（实测 ≤1000 卡片、1024 起表格，取 Tailwind `lg` 以下）。 */
export const EARN_CARD_LAYOUT_QUERY = "(max-width: 1023px)";

/** 两表共用的 uikit `DataTable` 外观：最小宽度横滚（官方 `max(100%, 1250px)`）。
 * `min-w` 只在真正的表格态生效——卡片态断点已改到 1023px（见 `EARN_CARD_LAYOUT_QUERY`），
 * 固定 `md:`（768px）会把卡片容器也顶到 1120px 宽，在 768~1023px 区间撑出横向溢出，
 * 故随卡片/表格断点改用 `lg:`（1024px，与 Tailwind 默认一致）。 */
export const earnTableClassNames = {
  containerClassName: "border-border bg-card rounded-container border px-1 md:px-2",
  className: "lg:min-w-[1120px]",
} as const;

/** 资产名无可跳转 spot 市场时的默认解析。 */
export const NO_TRADE_COIN = (_token: number): string | undefined => undefined;

/** 列头点击：同列翻转方向，换列从升序起。 */
export function nextOrdering<Column extends string>(
  current: EarnTableOrdering<Column>,
  column: Column,
): EarnTableOrdering<Column> {
  return {
    key: column,
    direction: current.key === column && current.direction === "asc" ? "desc" : "asc",
  };
}
