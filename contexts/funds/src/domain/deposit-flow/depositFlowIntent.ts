/**
 * depositFlowIntent — 从「要执行的 USDC deposit route + 实际 deposit 金额」派生 Deposit Flow 的意图
 * （ADR-0155 决策 6）。
 *
 * 所有以「向 HL bridge 转入 USDC」收尾的入口（external 手动桥、embedded 自动桥、USDT 兑换的 deposit
 * 那一步）与 HyperEVM 入金（ADR-0158）共用本函数，Flow 的金额 / 路线 / 手续费上界因此同源。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { FundingRoute } from "../FundingRoute";
import type { DepositFlowIntent, DepositFlowOrigin } from "./DepositFlow";

export function depositFlowIntentFor(
  route: FundingRoute,
  amountUsdc: string,
  cctpFeeUsdc: string | null,
  origin: DepositFlowOrigin,
): DepositFlowIntent {
  const amount = safeBN(amountUsdc).toFixed();
  if (route.id === "hyperevm") {
    return {
      amount,
      asset: route.asset,
      sourceNetwork: "hyperevm",
      routeId: route.id,
      origin,
      maxFeeUsdc: "0",
      coreSystemAddress: route.coreEvmAsset.systemAddress,
    };
  }
  return {
    amount,
    asset: route.asset,
    sourceNetwork: "arbitrum",
    routeId: route.id,
    origin,
    maxFeeUsdc: route.id === "cctp" ? safeBN(cctpFeeUsdc).toFixed() : "0",
    coreSystemAddress: null,
  };
}
