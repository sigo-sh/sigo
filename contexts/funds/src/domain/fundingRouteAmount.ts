import BigNumber from "bignumber.js";

import { safeBN, type NumericInput } from "@sigla/shared-kernel";

import type { CctpFundingRoute, FundingRoute, LegacyFundingRoute } from "./FundingRoute";

function requireCctpFee(feeUsdc: NumericInput): BigNumber {
  const fee = safeBN(feeUsdc);
  if (feeUsdc === null || feeUsdc === undefined || fee.isNaN() || fee.isNegative()) {
    throw new Error("CCTP fee is unavailable");
  }
  return fee;
}

/**
 * 快捷比例（25% / 50% / Max）要填入的金额：按资产协议精度 `decimals`**向下**量化（USDC route 传
 * `route.balance.decimals`；USDT 兑换充值传 USDT 精度，SIGLA-880）。
 *
 * 方向恒向下（ADR-0132 容量门，同 {@link quantizeWithdrawMaximum}）：容量类的数放大一个最小
 * 单位，用户点了 Max 就直接吃余额不足。100% 走同一条路，等价于原样保留余额。
 */
export function fundingAmountForPercent(
  decimals: number,
  capacity: NumericInput,
  percent: number,
): BigNumber {
  const quantized = safeBN(capacity)
    .multipliedBy(percent)
    .dividedBy(100)
    .decimalPlaces(decimals, BigNumber.ROUND_DOWN);
  return quantized.isNegative() ? new BigNumber(0) : quantized;
}

/**
 * HyperEVM route 的金额/费用口径由 `CoreEvmTransferAsset`（`validateCoreEvmTransferAmount` /
 * `validateCoreEvmGas`）自己判定——gas 是独立的 HYPE 支出，不是从 USDC 金额里扣的费。它的表单
 * 走专属的 HyperEvm{Deposit,Withdraw}Form + `useCoreEvmTransfer`，不经本模块；这几个函数只服务
 * CCTP/Legacy 两条 Arbitrum route，误传 hyperevm route 进来是调用方接错线，fail fast 而非瞎算。
 */
function assertNotHyperEvmRoute(
  route: FundingRoute,
): asserts route is CctpFundingRoute | LegacyFundingRoute {
  if (route.id === "hyperevm") {
    throw new Error(
      "fundingRouteAmount: HyperEVM route amount math belongs to CoreEvmTransferAsset, not this module",
    );
  }
}

export function minimumDepositForRoute(route: FundingRoute, cctpFeeUsdc: NumericInput): BigNumber {
  assertNotHyperEvmRoute(route);
  if (route.id === "legacy-bridge") return safeBN(route.deposit.minimumUsdc);
  // CCTP：净到账 ≥ 手续费（2×fee），避免「付 0.2 到账 0.000001」（SIGLA-1393 #4）
  return requireCctpFee(cctpFeeUsdc).multipliedBy(2);
}

export function netDepositForRoute(
  route: FundingRoute,
  amountUsdc: NumericInput,
  cctpFeeUsdc: NumericInput,
): BigNumber {
  assertNotHyperEvmRoute(route);
  if (route.id === "legacy-bridge") return safeBN(amountUsdc);
  const net = safeBN(amountUsdc).minus(requireCctpFee(cctpFeeUsdc));
  return net.isNegative() ? new BigNumber(0) : net;
}

export function netWithdrawForRoute(
  route: FundingRoute,
  amountUsdc: NumericInput,
  cctpFeeUsdc: NumericInput,
): BigNumber {
  assertNotHyperEvmRoute(route);
  const fee = route.id === "cctp" ? requireCctpFee(cctpFeeUsdc) : route.withdraw.feeUsdc;
  const net = safeBN(amountUsdc).minus(fee);
  return net.isNegative() ? new BigNumber(0) : net;
}

export function minimumWithdrawForRoute(route: FundingRoute, cctpFeeUsdc: NumericInput): BigNumber {
  assertNotHyperEvmRoute(route);
  if (route.id === "legacy-bridge") return new BigNumber(route.withdraw.feeUsdc).multipliedBy(2);
  return requireCctpFee(cctpFeeUsdc).multipliedBy(2);
}
