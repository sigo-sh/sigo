const joined = new WeakMap<object, WeakMap<object, ReadonlyArray<object>>>();

/**
 * 把 collateral token 并进逐 DEX 切片，并按 (帧, 名单) 两个**身份**缓存结果。
 *
 * 缓存不是为了省这一趟 map——是为了让返回值的**身份**只随输入变。下游的账户摘要投影以输入
 * 身份判「要不要重算」（ADR-0129 决策 3），每 render 新造一个数组会让那层记忆化永远命不中。
 */
export function joinCollateralTokens<T extends { readonly dex: string }>(
  dexes: ReadonlyArray<T>,
  collateralTokens: ReadonlyMap<string, number | undefined>,
): ReadonlyArray<T & { readonly collateralToken: number | undefined }> {
  type Joined = T & { readonly collateralToken: number | undefined };
  let byRoster = joined.get(dexes);
  if (byRoster === undefined) {
    byRoster = new WeakMap();
    joined.set(dexes, byRoster);
  }
  const cached = byRoster.get(collateralTokens);
  if (cached !== undefined) return cached as ReadonlyArray<Joined>;
  const next: ReadonlyArray<Joined> = dexes.map((dex) => ({
    ...dex,
    collateralToken: collateralTokens.get(dex.dex),
  }));
  byRoster.set(collateralTokens, next);
  return next;
}
