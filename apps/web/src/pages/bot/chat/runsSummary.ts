// 检查栏 Runs 页顶部的「今天」合计：token 数是整数计数，花费是金额（BigNumber 内累加，估不出价的 Run 不计入）。
import type BigNumber from "bignumber.js";

import type { RunView } from "@sigla/bot";
import { parseRunCost } from "@sigla/bot/shell";
import { safeBN } from "@sigla/shared-kernel";

export interface RunsToday {
  readonly tokens: number;
  /** 估得出价的 Run 的花费合计；一个都没有 → null。 */
  readonly cost: BigNumber | null;
}

/** `startedAt` 落在本机时区「今天」的 Run 的 token（输入 + 输出）与花费合计。 */
export function runsToday(runs: readonly RunView[], now: number): RunsToday {
  const today = new Date(now).toDateString();
  let tokens = 0;
  let cost: BigNumber | null = null;
  for (const run of runs) {
    if (new Date(Date.parse(run.startedAt)).toDateString() !== today) continue;
    tokens += run.inputTokens + run.outputTokens;
    const one = parseRunCost(run.costEstimateUsd);
    if (one !== null) cost = (cost ?? safeBN(0)).plus(one);
  }
  return { tokens, cost };
}
