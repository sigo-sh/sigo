/**
 * useHyperEvmGasBalance —— HyperEVM gas token（即 HYPE）的 spot 侧可动用额（官方 `z5` 口径）。
 *
 * token 由 finalized native metadata 定位，不向壳泄漏字符串判别；官方在质押划转与
 * Core↔EVM 两处对 HYPE 用的都是这个口径（与 `availableBalance` 的差别见 SpotBalance 注释）。
 */
import type BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { useDisplayStore } from "../market-data/useDisplaySelection";
import { useSpotTokenDirectory } from "../market-data/useSpotTokenDirectory";
import { useSpotAccountStore } from "./spotAccountStore";

export function useHyperEvmGasBalance(
  address: Address | undefined,
  demand: MarketDataDemand,
): BigNumber | null {
  const gasToken = useSpotTokenDirectory(demand).hyperEvmGasToken;
  // 🔴 订阅的是账户读模型本身（一帧一份、身份稳定），不是 `spotAvailable`——后者是 getter，
  // 每次求值都产出新的 BigNumber，放进 selector 会让 `useSyncExternalStore` 认为快照恒在变。
  const account = useDisplayStore(
    useSpotAccountStore(address, demand),
    (state) => state.account,
    demand.display,
  );
  if (gasToken === undefined) return null;
  return account?.spotAvailableBalance(gasToken.index) ?? null;
}
