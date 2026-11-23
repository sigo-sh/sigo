/**
 * useHyperEvmGasBalanceState —— HyperEVM gas token（即 HYPE）spot 侧可动用额的**三态**读法
 * （口径同 `useHyperEvmGasBalance`，官方 `z5`）。
 *
 * `useHyperEvmGasBalance` 把「元数据未到」「账户帧未到」「已就绪但 spotState 没有 HYPE 行」三种情况
 * 都压成 `null`，消费方分不清「还在读」与「从未持有 HYPE」。后者是一个确定的余额（0）：
 * spotState 只列用户持有过的 token，没有这一行就是一分没有。故本 hook 把它归为 `ready` + 0，
 * 只有真读不到时才 `loading` / `unavailable`。
 */
import BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { spotTokenDirectoryFor } from "../../../domain/SpotTokenDirectory";
import { useDisplayStore } from "../market-data/useDisplaySelection";
import { useSpotMarkets } from "../market-data/useSpotMarkets";
import { useSpotAccountStore } from "./spotAccountStore";

export type HyperEvmGasBalanceState =
  /** 元数据或账户帧首帧还没到。 */
  | { readonly status: "loading" }
  /** 读不到：未连接、元数据里没有 gas token，或读取失败且没有任何一份快照。 */
  | { readonly status: "unavailable" }
  /** 已就绪；从未持有 HYPE（spotState 无该行）时为 0。 */
  | { readonly status: "ready"; readonly balance: BigNumber };

const LOADING: HyperEvmGasBalanceState = { status: "loading" };
const UNAVAILABLE: HyperEvmGasBalanceState = { status: "unavailable" };
const ZERO = new BigNumber(0);

export function useHyperEvmGasBalanceState(
  address: Address | undefined,
  demand: MarketDataDemand,
): HyperEvmGasBalanceState {
  const metadata = useSpotMarkets(demand);
  const gasToken = spotTokenDirectoryFor(metadata.markets, metadata.tokens).hyperEvmGasToken;
  const store = useSpotAccountStore(address, demand);
  // 🔴 订阅账户读模型本身（一帧一份、身份稳定），不是 `spotAvailable`——后者是 getter，
  // 每次求值都产出新的 BigNumber，放进 selector 会让 `useSyncExternalStore` 认为快照恒在变。
  const account = useDisplayStore(store, (state) => state.account, demand.display);
  const isAccountError = useDisplayStore(store, (state) => state.isError, demand.display);

  if (gasToken === undefined) {
    return metadata.isReady || metadata.isError ? UNAVAILABLE : LOADING;
  }
  if (account === undefined) {
    return address === undefined || isAccountError ? UNAVAILABLE : LOADING;
  }
  return { status: "ready", balance: account.spotAvailableBalance(gasToken.index) ?? ZERO };
}
