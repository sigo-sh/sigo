/** Balances 表的 perp 侧 USDC 行（官方 `USDC (Perps)`）：只读视角由宿主给出，见 `AccountActivityData.perpUsdcBalance`。 */
import type BigNumber from "bignumber.js";

import type { AccountActivityBalancesPreferences } from "@sigla/portfolio";
import { filterAccountActivityRows } from "@sigla/portfolio/shell";
import { formatOfficialQuote } from "@sigla/shared-kernel";

import { SMALL_BALANCE_THRESHOLD } from "./balanceVisibility";

/** perp 侧 USDC 行的资产名（官方 Balances 同文）。 */
export const PERP_USDC_LABEL = "USDC (Perps)";

export interface PerpUsdcBalance {
  readonly total: BigNumber;
  readonly available: BigNumber;
}

export interface PerpUsdcBalanceRow extends PerpUsdcBalance {
  readonly kind: "perp";
  readonly usdcValue: BigNumber;
}

/** 镜像 HL 权威 accountValue：走官方展示契约（HALF_UP + 千分位，ADR-0132），官方 `81,210,154.11 USDC`。 */
export function perpUsdcAmount(amount: BigNumber): string {
  return `${formatOfficialQuote(amount)} USDC`;
}

/** `USDC (Perps)` 行在 Asset 筛选里的键：与 spot 的 `asset:<token>` 不碰撞。 */
const PERP_USDC_ASSET_KEY = "asset:perps:USDC";

/**
 * perp 侧 USDC 行与 spot 行同吃 Asset 筛选与小额隐藏，计数与行同源。
 * `rows` 供 Asset 下拉列选项；`visible` 为 null = 本行被筛掉（或宿主没给）。
 */
export function projectPerpUsdcBalance(
  balance: PerpUsdcBalance | null,
  preferences: Pick<AccountActivityBalancesPreferences, "asset" | "hideSmallBalances">,
) {
  const rows =
    balance === null
      ? []
      : [
          {
            type: "perps" as const,
            side: "buy" as const,
            marketKey: PERP_USDC_ASSET_KEY,
            marketLabel: PERP_USDC_LABEL,
            marketFilterLabel: PERP_USDC_LABEL,
          },
        ];
  const matchesAsset = filterAccountActivityRows(rows, { market: preferences.asset }).length > 0;
  const isHiddenSmall =
    balance !== null &&
    preferences.hideSmallBalances &&
    balance.total.isLessThan(SMALL_BALANCE_THRESHOLD);
  return { rows, visible: matchesAsset && !isHiddenSmall ? balance : null };
}
