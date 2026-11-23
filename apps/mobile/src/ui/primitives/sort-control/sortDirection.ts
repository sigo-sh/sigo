// 排序方向与箭头字形 / 读屏名（`SortControl` / `SortHeader` 共用；独立成模块让组件文件只导出组件）。
import { useLingui } from "@lingui/react/macro";

/** 排序方向。 */
export type SortDirection = "asc" | "desc";

/** 方向箭头的字形名（`IconName`）：两件排序原语同一套字形。 */
export const SORT_ARROW_ICON: Readonly<Record<SortDirection, "arrow-up" | "arrow-down">> = {
  asc: "arrow-up",
  desc: "arrow-down",
};

/** 方向的读屏名（Ascending / Descending），两件排序原语同一份文案。 */
export function useSortDirectionLabel(): (direction: SortDirection) => string {
  const { t } = useLingui();
  const labels: Readonly<Record<SortDirection, string>> = {
    asc: t`Ascending`,
    desc: t`Descending`,
  };
  return (direction) => labels[direction];
}
