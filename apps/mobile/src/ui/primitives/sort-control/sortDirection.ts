// 排序方向与箭头字形 / 读屏名（`SortControl` / `SortHeader` 共用）。
import type { IconName } from "../../foundation/iconName.ts";

/** 排序方向。 */
export type SortDirection = "asc" | "desc";

/** 方向箭头的字形名：两件排序原语同一套字形。 */
export const SORT_ARROW_ICON: Readonly<Record<SortDirection, IconName>> = {
  asc: "arrow-up",
  desc: "arrow-down",
};

/** 方向的读屏名。 */
export function sortDirectionLabel(direction: SortDirection): string {
  return direction === "asc" ? "升序" : "降序";
}
