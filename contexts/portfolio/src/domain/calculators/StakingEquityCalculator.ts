import type BigNumber from "bignumber.js";

import { safeBNNullable } from "@sigla/shared-kernel";
import type { SpotUsdcValuation } from "@sigla/spot";
import { STAKING_TOKEN_COIN, type StakingSummary } from "@sigla/staking/server";

/** staking 账户里三段 HYPE 数量（delegatorSummary，十进制 HYPE 字符串原样）。 */
export type StakingHoldings = Pick<
  StakingSummary,
  "delegatedHype" | "undelegatedHype" | "pendingWithdrawalHype"
>;

function parseFinite(value: string): BigNumber | undefined {
  const parsed = safeBNNullable(value);
  return parsed?.isFinite() ? parsed : undefined;
}

/**
 * HYPE 的 USDC 估值价：与 [[Trading Equity]] 估 spot HYPE 余额走**同一个估值器同一帧**
 * （HYPE/USDC 直报价 markPx）。另开估值链路会让同一个币在一个总额里出现两个价。
 */
export function hypeUsdcMark(valuation: SpotUsdcValuation): BigNumber | undefined {
  const token = valuation.usdcQuotedToken(STAKING_TOKEN_COIN);
  return token === undefined ? undefined : valuation.markFor(token);
}

/**
 * Staking Account（HYPE 数量）= 未委托 + 委托中 + 待提取。
 *
 * 官方 Portfolio 统计卡「Staking Account」行与 Total Equity 的 staking 加数是同一个和
 * （bundle：`o = T.undelegated + T.delegated + T.totalPendingWithdrawal`，行值 `${c(o,0)} HYPE`）。
 * tooltip 写的是 "Staking Balance + Total Staked"，但代码含待提取段——按代码对齐。
 * 字段语义见 https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint
 * （delegatorSummary）；文档未写这一行的组成。任一数量非有限 ⇒ undefined。
 */
export function stakingAccountHype(holdings: StakingHoldings): BigNumber | undefined {
  const delegated = parseFinite(holdings.delegatedHype);
  const undelegated = parseFinite(holdings.undelegatedHype);
  const pending = parseFinite(holdings.pendingWithdrawalHype);
  if (delegated === undefined || undelegated === undefined || pending === undefined) {
    return undefined;
  }
  return delegated.plus(undelegated).plus(pending);
}

/**
 * Staking 的 USD 估值 = (委托中 + 未委托 + 待提取) HYPE × HYPE/USDC mark（ADR-0170）。
 *
 * 三段全算，与官方 Portfolio 摘要卡的 Total Equity 组装逐字一致（官方 bundle + testnet 同帧对账，
 * 见 docs/spikes/staking-in-total-equity/FINDINGS.md）；HL 文档未写此组成。
 *
 * - 空 staking 账户是真实零，不需要价格（与 spot 估值跳过零余额同理）。
 * - 有 HYPE 但价格缺帧 / 非正、或任一数量非有限 ⇒ undefined：不伪造价格，不把损坏数据当零。
 */
export function stakingEquityUsdc(
  holdings: StakingHoldings,
  hypeMarkUsdc: BigNumber | undefined,
): BigNumber | undefined {
  const totalHype = stakingAccountHype(holdings);
  if (totalHype === undefined) return undefined;
  if (totalHype.isZero()) return totalHype;
  if (hypeMarkUsdc === undefined || !hypeMarkUsdc.isGreaterThan(0)) return undefined;
  return totalHype.multipliedBy(hypeMarkUsdc);
}
