// ⌘K 的 Groups 分组（ADR-0284 §4，SIGLA-2301）：普通文本才搜群；`@` / 地址意图不出。
// 展示规则（最多 3 条 + See all）由 `@sigla/unified-search` 的 `projectGroupSection` 决定，与 mobile 同一份。
import { useGroupSearch, type GroupDiscoveryEntry } from "@sigla/social";
import { projectGroupSection, type SearchIntent } from "@sigla/unified-search";

export interface CommandGroups {
  readonly rows: readonly GroupDiscoveryEntry[];
  readonly showSeeAll: boolean;
  /** See all 跳群目录页时带的查询词；null = 不显示 See all。 */
  readonly seeAllQuery: string | null;
  /** 文本意图下正在拉 / 已拉过（决定「Searching…」行是否出现）。 */
  readonly pending: boolean;
}

export function useCommandGroups(intent: SearchIntent): CommandGroups {
  const search = useGroupSearch(intent.kind === "text" ? intent.query : "", intent.kind === "text");
  const section = projectGroupSection(intent, search.items);
  return {
    rows: section.rows,
    showSeeAll: section.showSeeAll,
    seeAllQuery: section.seeAllQuery,
    pending: section.rows.length === 0 && search.status === "loading",
  };
}
