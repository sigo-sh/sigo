/**
 * withdrawalFlowIntent — 从「要执行的 USDC withdraw route + 用户金额」派生 Withdrawal Flow 的意图（ADR-0156、ADR-0159）。
 *
 * 金额按执行器同一规则量化：Arbitrum 路线 6 位向下截断；HyperEVM 路线按 Core↔EVM 两侧都能表示的位数向下截断
 * （执行器 `normalizeCoreEvmTransferAmount` 对合法输入的结果与之相同）。手续费上限按路线取：CCTP 为提交时读到的
 * Circle `maxFee`（`readCctpWithdrawFee`，FINDINGS §4 B），Legacy 为固定 fee，HyperEVM 不扣 USDC 为 0（其 HYPE 费用
 * 由账本补记）。CCTP 读不到 fee 时返回 `null`（执行器也会在签名前拒绝），不拿 0 当上限——那会让到账金额匹配永远失败。
 *
 * 目的地址与 master 分开记（ADR-0160）：HyperEVM 路线协议上只能到自身地址，目的地恒取 master。
 */
import BigNumber from "bignumber.js";

import { safeBNNullable } from "@sigla/shared-kernel";

import type { FundingRoute } from "../FundingRoute";
import { quantizeWithdrawAmount } from "../withdraw/withdrawAmount";
import type { WithdrawalFlowIntent } from "./WithdrawalFlow";

export function withdrawalFlowIntentFor(
  route: FundingRoute,
  amountUsdc: string,
  cctpFeeUsdc: string | null,
  addresses: { readonly master: string; readonly destination: string },
): WithdrawalFlowIntent | null {
  const master = addresses.master.toLowerCase();
  if (route.id === "hyperevm") {
    const amount = safeBNNullable(amountUsdc);
    if (amount === null) return null;
    return {
      amount: amount
        .decimalPlaces(route.coreEvmAsset.transferableDecimals, BigNumber.ROUND_DOWN)
        .toFixed(),
      asset: route.asset,
      targetNetwork: "hyperevm",
      routeId: "hyperevm",
      master,
      destination: master,
      maxFeeUsdc: "0",
    };
  }
  const maxFee =
    route.id === "cctp" ? safeBNNullable(cctpFeeUsdc) : safeBNNullable(route.withdraw.feeUsdc);
  if (maxFee === null) return null;
  return {
    // 与执行器实际提交的金额同一量化：结果未知时账本核实按它精确比对。
    amount: quantizeWithdrawAmount(amountUsdc).toFixed(),
    asset: route.asset,
    targetNetwork: "arbitrum",
    routeId: route.id,
    master,
    destination: addresses.destination.toLowerCase(),
    maxFeeUsdc: maxFee.toFixed(),
  };
}
