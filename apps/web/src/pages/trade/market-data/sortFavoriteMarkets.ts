import type { MarketIdentity } from "@sigla/market-selector";

/** 收藏项展示名：Market Identity 的显示名，未解析退化为定位串。 */
export function favoriteDisplayName(identity: Pick<MarketIdentity, "displayName" | "locator">) {
  return identity.displayName ?? identity.locator;
}

export function sortFavoriteMarkets<
  T extends {
    readonly kind: string;
    readonly key: string;
    readonly identity: Pick<MarketIdentity, "displayName" | "locator">;
  },
>(items: readonly T[]): T[] {
  return [...items].sort(
    (left, right) =>
      favoriteDisplayName(left.identity).localeCompare(favoriteDisplayName(right.identity)) ||
      `${left.kind}:${left.key}`.localeCompare(`${right.kind}:${right.key}`),
  );
}
