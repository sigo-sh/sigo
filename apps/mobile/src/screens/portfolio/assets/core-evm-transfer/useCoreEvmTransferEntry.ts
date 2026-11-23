// EVM ⇄ Core 入口闸（SIGLA-1068）——资产详情 sheet 的按钮与划转 sheet 共用同一组判据，判定顺序对齐 web
// 余额行 `TransferBalanceControl`：token 元数据 → 是否链接 HyperEVM → kill switch / master wallet →
// Core spot 侧 HYPE gas 余额三态。
//
// `loading` 只置灰等待、不报不可用（元数据 / gas 余额首帧未到、mobile 的金库 master 稍后就绪）；
// `blocked` 带原因，由壳说明为什么不能划转；`ready` 带着组装好的资产与 gas 余额交给划转 sheet。
import type BigNumber from "bignumber.js";

import { useAccountContext } from "@sigla/account";
import type { CoreEvmTransferAsset } from "@sigla/funds";
import { toCoreEvmTransferAvailability } from "@sigla/funds/shell";
import { useHyperEvmGasBalanceState, useSpotMarkets } from "@sigla/spot";

import { platformRuntime } from "../../../../boot/platformRuntime";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";

export type CoreEvmTransferBlock =
  "disabled" | "metadataUnavailable" | "unlinked" | "invalidMetadata" | "gasBalanceUnavailable";

export type CoreEvmTransferEntry =
  | { readonly status: "loading" }
  | { readonly status: "blocked"; readonly reason: CoreEvmTransferBlock }
  | {
      readonly status: "ready";
      readonly asset: CoreEvmTransferAsset;
      /** Core spot 侧可动用 HYPE（Spot → EVM 的 gas 前置条件；从未持有为 0）。 */
      readonly coreHypeBalance: BigNumber;
    };

const LOADING: CoreEvmTransferEntry = { status: "loading" };

export function useCoreEvmTransferEntry(tokenIndex: number): CoreEvmTransferEntry {
  const demand = useScreenDemand();
  const { masterWallet } = useAccountContext();
  const masterAddress = masterWallet?.address;
  const spotMarkets = useSpotMarkets(demand);
  const gasBalance = useHyperEvmGasBalanceState(masterAddress, demand);

  const metadata = spotMarkets.tokens.find((token) => token.index === tokenIndex);
  const availability = toCoreEvmTransferAvailability(metadata, platformRuntime.network);
  if (availability === null) {
    return spotMarkets.isReady || spotMarkets.isError
      ? { status: "blocked", reason: "metadataUnavailable" }
      : LOADING;
  }
  if (!availability.available) {
    return {
      status: "blocked",
      reason: availability.reason === "unlinked" ? "unlinked" : "invalidMetadata",
    };
  }
  if (!platformRuntime.network.isCoreEvmTransferEnabled())
    return { status: "blocked", reason: "disabled" };
  // mobile 已登录 = 金库 master 稍后就绪：等待而非报不可用（web 无 master 时报原因，那是只读身份）。
  if (masterAddress === undefined) return LOADING;
  switch (gasBalance.status) {
    case "loading":
      return LOADING;
    case "unavailable":
      return { status: "blocked", reason: "gasBalanceUnavailable" };
    case "ready":
      return {
        status: "ready",
        asset: availability.asset,
        coreHypeBalance: gasBalance.balance,
      };
  }
}
