/**
 * 浏览页 Deployer 筛选的选项（CONTEXT.md §Venue）：已加载市场中出现过的 venue，去重后按
 * `localeCompare` 升序——逐字对齐官方 `/outcomes`（SIGLA-970 FINDINGS §4），而非
 * `outcomeMeta.deployers[]` 的 wire 顺序：没有在架市场的 deployer 不进下拉。
 *
 * 输入只要求带 `venue`，市场实体与卡片投影（`OutcomeCard`）都可直接传入。
 */
export function outcomeVenues(
  markets: ReadonlyArray<{ readonly venue?: string | undefined }>,
): string[] {
  const venues = new Set<string>();
  for (const market of markets) {
    if (market.venue !== undefined) venues.add(market.venue);
  }
  return [...venues].sort((a, b) => a.localeCompare(b));
}
