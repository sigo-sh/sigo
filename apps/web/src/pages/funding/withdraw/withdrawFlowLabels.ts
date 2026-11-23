/** Withdrawal Flow 阶段页与角落 toast 共用的展示格式化。 */
import { useLingui } from "@lingui/react/macro";

import type { WithdrawalFlowTargetNetwork } from "@sigla/funds";
import { safeBN, withThousands } from "@sigla/shared-kernel";

import { platformRuntime } from "@/boot/platformRuntime";

import { getFundingNetworkTitleChainLabel } from "../FundingNetwork";

export function formatWithdrawAmount(amount: string, asset: string): string {
  return `${withThousands(safeBN(amount).toFixed())} ${asset}`;
}

/** 目标网络的用户侧链名：Arbitrum 按当前网络带 Sepolia 后缀，HyperEVM 与下拉里的 route 标签同名。 */
export function useWithdrawTargetChainLabel(targetNetwork: WithdrawalFlowTargetNetwork): string {
  const { t } = useLingui();
  return targetNetwork === "hyperevm"
    ? t`HyperEVM`
    : getFundingNetworkTitleChainLabel(platformRuntime.network.getCurrentNetwork());
}
