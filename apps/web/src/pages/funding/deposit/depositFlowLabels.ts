/**
 * Deposit Flow 的展示格式化（阶段页 `DepositFlowStatus` 与角落 toast 共用）：只做格式化，不做派生。
 */
import { useLingui } from "@lingui/react/macro";

import type { CreditDestination, DepositFlowSourceNetwork } from "@sigla/funds";
import { safeBN, withThousands } from "@sigla/shared-kernel";

import { platformRuntime } from "@/boot/platformRuntime";

import { getFundingNetworkTitleChainLabel } from "../FundingNetwork";

export function formatDepositAmount(amount: string, asset: string): string {
  return `${withThousands(safeBN(amount).toFixed())} ${asset}`;
}

/** 入账目的地的用户侧名称；账户模式未读到时退回「Hyperliquid」。 */
export function useDepositDestinationLabel(destination: CreditDestination | null): string {
  const { t } = useLingui();
  switch (destination) {
    case "perps":
      return t`Perp account`;
    case "spot":
      return t`Spot account`;
    case "unified":
      return t`Unified Account`;
    case "portfolioMargin":
      return t`Portfolio Margin account`;
    case null:
      return t`Hyperliquid`;
  }
}

/** 来源网络的用户侧链名：Arbitrum 按当前网络带 Sepolia 后缀，HyperEVM 与下拉里的 route 标签同名。 */
export function useDepositSourceChainLabel(sourceNetwork: DepositFlowSourceNetwork): string {
  const { t } = useLingui();
  return sourceNetwork === "hyperevm"
    ? t`HyperEVM`
    : getFundingNetworkTitleChainLabel(platformRuntime.network.getCurrentNetwork());
}
