import BigNumber from "bignumber.js";

import type { SpotBalance } from "@sigla/spot";

/** 「Hide Small Balances」门槛（USDC 估值）；空态文案也读它，避免文案与过滤口径漂移。 */
export const SMALL_BALANCE_THRESHOLD = new BigNumber(1);

interface BalanceVisibilityData {
  readonly balances: ReadonlyArray<SpotBalance>;
  readonly getMarkPx: (balance: SpotBalance) => string | null;
}

/** 与表格、tab count 共用的余额可见性投影。 */
export function selectVisibleSpotBalances(
  spotData: BalanceVisibilityData,
  hideSmall: boolean,
): ReadonlyArray<SpotBalance> {
  return spotData.balances
    .filter((balance) => balance.total.isGreaterThan(0))
    .filter((balance) => {
      if (!hideSmall) return true;
      const markPx = spotData.getMarkPx(balance);
      const usdcValue = markPx
        ? balance.total.multipliedBy(new BigNumber(markPx))
        : balance.coin === "USDC"
          ? balance.total
          : null;
      return usdcValue === null || usdcValue.isGreaterThanOrEqualTo(SMALL_BALANCE_THRESHOLD);
    });
}

/** spot USDC 的 token index。 */
export const SPOT_USDC_TOKEN_INDEX = 0;

export function isPinnedBalanceRow(
  row: { readonly kind: "perp" } | { readonly kind: "spot"; readonly balance: SpotBalance },
): boolean {
  return row.kind === "perp" || row.balance.token === SPOT_USDC_TOKEN_INDEX;
}

/**
 * 钉首：`USDC (Perps)` 行与 spot USDC 行（token 0）恒在表顶，与排序列/方向无关（官方同）；
 * 钉首组内与其余行各自保持传入的现序（perp 在 spot 前）。不改 `sortAccountActivityRows` 通用语义。
 */
export function pinUsdcRowsFirst<
  T extends { readonly kind: "perp" } | { readonly kind: "spot"; readonly balance: SpotBalance },
>(rows: ReadonlyArray<T>): T[] {
  const perpRows = rows.filter((row) => row.kind === "perp");
  const spotUsdcRows = rows.filter((row) => row.kind === "spot" && isPinnedBalanceRow(row));
  return [...perpRows, ...spotUsdcRows, ...rows.filter((row) => !isPinnedBalanceRow(row))];
}
