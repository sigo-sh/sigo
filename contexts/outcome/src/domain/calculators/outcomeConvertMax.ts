/**
 * Convert（Split / Merge Outcome / Merge Question / Negate Outcome）MAX 回填口径 + 到手预估。
 *
 * 官方实测（SIGLA-1384）：Split MAX = 可用 USDC 余额（读模型直取，无需派生，不入本文件）；
 * Negate MAX = 该 outcome 的可用 No 份额（同样直取）。真正需要派生的只有两处——合并动作
 * 必须「两侧都够」才有意义，派生公式归本文件（CLAUDE.md「派生归读模型」）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel";

import type { OutcomeQuestion } from "../entities/OutcomeQuestion";
import { outcomeSideIndex } from "../value-objects/OutcomeSide";

/**
 * Merge Outcome 实测手续费率（SIGLA-1384 testnet 实测：merge 10 → 到手 9.993，即 ×(1−0.0007)）。
 *
 * ⚠️ 官方文档（HIP-4 / `CONTEXT.md`「Outcome 市场性质」）仍写「测试期手续费 0%」，与本实测
 * 冲突——按 CLAUDE.md「文档没写明的边界写 spike 实测」，本费率以 wire 回执为准。
 * Merge Question 同费率（SIGLA-1562 实测：merge 1 → +0.9993 USDC）；Negate / Split 未见扣费（USDC 不变）。
 */
export const OUTCOME_MERGE_OUTCOME_FEE_RATE = new BigNumber("0.0007");

/** Merge Outcome MAX：一个 outcome 的 Yes/No 配对份额，取两侧可用量的较小者。 */
export function outcomeMergeOutcomeMax(yesAvailable: BigNumber, noAvailable: BigNumber): BigNumber {
  return BigNumber.minimum(yesAvailable, noAvailable);
}

/** Merge Outcome / Merge Question 到手 USDC 预估 = 输入份额 ×（1 − 实测费率）。 */
export function outcomeMergeOutcomeProceeds(amount: BigNumber): BigNumber {
  return amount.times(new BigNumber(1).minus(OUTCOME_MERGE_OUTCOME_FEE_RATE));
}

/** 表单金额版 {@link outcomeMergeOutcomeProceeds}：金额缺省 → undefined。 */
export function outcomeMergeProceedsOf(amount: Numeric | undefined): BigNumber | undefined {
  return amount === undefined ? undefined : outcomeMergeOutcomeProceeds(safeBN(amount));
}

/**
 * Merge Question MAX：question 名下每个 outcome 各出等量 Yes 才能合并，取各 outcome
 * Yes 可用份额的最小值；空 question（无 outcome）视为不可合并。
 *
 * 🔴 **fallback 腿参与**（SIGLA-1562 testnet 实测）：HL 的「each outcome associated to the same question」
 * 含 fallback outcome——named 腿 Yes 都有、fallback Yes 为 0 时 Merge Question 被拒
 * `Outcome error: Insufficient outcome balance`；fallback Yes 由 Negate Outcome 发放、被 Merge Question
 * 消耗。fallback 不进 `slots`（不可交易），故在此按 `fallbackOutcomeId` 单独计入。
 */
export function outcomeMergeQuestionMax(
  question: OutcomeQuestion,
  sharesAvailable: (tokenId: number) => BigNumber,
): BigNumber {
  if (question.slots.length === 0) return new BigNumber(0);
  const yesAvailableBySlot = [
    ...question.slots.map((slot) => slot.outcomeId),
    question.fallbackOutcomeId,
  ].map((outcomeId) => sharesAvailable(outcomeId * 10 + outcomeSideIndex("yes")));
  return yesAvailableBySlot.reduce((min, available) => BigNumber.minimum(min, available));
}
