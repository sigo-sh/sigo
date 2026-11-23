/**
 * Earn 页收益汇总条的口径：Vaults / Staking / Lend 三块当前价值（USD）与合计。
 *
 * 三块各自来自 vaults / staking / lending 的读模型（输入是壳已取到的纯值），
 * 跨 context 加总归 portfolio（ADR-0331 §4）。任一块未知 ⇒ 合计未知（`undefined`）——少一块的合计会被读成真实总额。
 */
import type BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

export interface EarnOverviewInput {
  /** 各 vault 的用户权益（USD 十进制字符串）；读未到 = undefined。 */
  readonly vaultEquitiesUsd: readonly string[] | undefined;
  /** staking 账户内 HYPE 总额（已委托 + 未委托 + 提取队列）；读未到 = undefined。 */
  readonly stakingHype: BigNumber | undefined;
  /** HYPE 的 USD 估值价；无 USDC 直报价市场或缺帧 = undefined。 */
  readonly hypeUsd: BigNumber | undefined;
  /** 借贷已供给总额（USDC）；账户 / 储备读未到 = undefined。 */
  readonly lendSuppliedUsd: BigNumber | undefined;
  /** 当前持有 vault 的累计 PnL（USD，带符号）；任一 vault 读未到 = undefined。 */
  readonly vaultsAllTimePnlUsd: BigNumber | undefined;
  /** 委托奖励累计 HYPE（已剔除 commission）；读未到 = undefined。 */
  readonly stakingRewardsHype: BigNumber | undefined;
  /** 供给利息累计折 USD（现价）；读未到或缺价 = undefined。 */
  readonly lendEarnedUsd: BigNumber | undefined;
}

export interface EarnOverview {
  readonly vaults: BigNumber | undefined;
  readonly staking: BigNumber | undefined;
  readonly lend: BigNumber | undefined;
  readonly total: BigNumber | undefined;
  /** Earned all-time（USD，带符号，按当前价折算）= vault PnL + staking 奖励 + lend 供给利息。 */
  readonly earned: BigNumber | undefined;
}

export function calculateEarnOverview(input: EarnOverviewInput): EarnOverview {
  const vaults = input.vaultEquitiesUsd?.reduce(
    (sum, equity) => sum.plus(safeBN(equity)),
    safeBN(0),
  );
  // 零持仓不需要价格：0 × 未知价 仍是 0，不该让汇总条因缺价显示 `--`。
  const staking =
    input.stakingHype === undefined
      ? undefined
      : input.stakingHype.isZero()
        ? safeBN(0)
        : input.hypeUsd?.times(input.stakingHype);
  const lend = input.lendSuppliedUsd;
  const total =
    vaults === undefined || staking === undefined || lend === undefined
      ? undefined
      : vaults.plus(staking).plus(lend);
  const stakingEarned =
    input.stakingRewardsHype === undefined
      ? undefined
      : input.stakingRewardsHype.isZero()
        ? safeBN(0)
        : input.hypeUsd?.times(input.stakingRewardsHype);
  const earned =
    input.vaultsAllTimePnlUsd === undefined ||
    stakingEarned === undefined ||
    input.lendEarnedUsd === undefined
      ? undefined
      : input.vaultsAllTimePnlUsd.plus(stakingEarned).plus(input.lendEarnedUsd);
  return { vaults, staking, lend, total, earned };
}
