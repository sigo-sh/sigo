/**
 * useSpotAccountMargin —— 账户级保证金切片（PM ratio / 借贷比 / USDC token index）。
 *
 * 与余额列表分开订阅：这三项只在账户模式或借贷状态变化时动，不该跟着余额行的每一帧重渲。
 */
import type BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { useDisplayStore } from "../market-data/useDisplaySelection";
import { useSpotAccountStore } from "./spotAccountStore";

const EMPTY_BORROW_RATIOS: ReadonlyMap<number, BigNumber> = new Map();

export function useSpotAccountMargin(
  address: Address | undefined,
  demand: MarketDataDemand,
): {
  readonly portfolioMarginRatio: BigNumber | undefined;
  readonly portfolioBorrowRatios: ReadonlyMap<number, BigNumber>;
  readonly usdcToken: number | undefined;
} {
  const store = useSpotAccountStore(address, demand);
  const display = demand.display;
  const portfolioMarginRatio = useDisplayStore(
    store,
    (state) => state.account?.portfolioMarginRatio,
    display,
  );
  const portfolioBorrowRatios = useDisplayStore(
    store,
    (state) => state.account?.portfolioBorrowRatios ?? EMPTY_BORROW_RATIOS,
    display,
  );
  const usdcToken = useDisplayStore(store, (state) => state.account?.usdcToken, display);
  return { portfolioMarginRatio, portfolioBorrowRatios, usdcToken };
}
