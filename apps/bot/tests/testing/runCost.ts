// Run 花费断言（SIGLA-2004 起）：provider 替身的 `prompt_tokens` 按请求体估算（system prompt + tool 定义动辄上万），
// 随 prompt 改动而变，测试不能再写死花费字面量。改成「Run 记下的 token × 价目表」——价目表在这里手抄一份，
// 不读产品目录：验的是计价与记账，尺子不能是产品自己。金额全程 BigNumber（testing.md §4）。
import { expect } from "vitest";

import { safeBN } from "@sigla/shared-kernel/server";

/** 美元 / 百万 token（DeepSeek 官方价，同 `modelCatalog`）。 */
const PRICES: Readonly<Record<string, { input: string; cached: string; output: string }>> = {
  "deepseek-flash": { input: "0.3", cached: "0.006", output: "1.2" },
  "deepseek-v4-pro": { input: "1.32", cached: "0.044", output: "3.96" },
  // 托管 OpenCode Go 的影子价（ADR-0312 §3）= DeepSeek 官方 deepseek-flash 价。只有托管 Run 用得上（BYOK Go 的花费是 null，不进这里）。
  "deepseek-v4.1-flash": { input: "0.3", cached: "0.006", output: "1.2" },
};

/** free 档每日额度（美元）。 */
const FREE_DAILY_USD = "0.1";

interface PricedRun {
  readonly modelId: string | null;
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly costEstimateUsd: string | null;
}

/** 按 Run 记下的用量现算的花费（美元，十进制字符串）。 */
export function expectedCostUsd(run: PricedRun): string {
  const price = PRICES[run.modelId ?? ""];
  if (price === undefined) throw new Error(`no test price for ${String(run.modelId)}`);
  const uncached = safeBN(run.inputTokens).minus(run.cachedTokens);
  return uncached
    .times(price.input)
    .plus(safeBN(run.cachedTokens).times(price.cached))
    .plus(safeBN(run.outputTokens).times(price.output))
    .div(1_000_000)
    .toString();
}

/** Run 的花费 = 用量 × 价目（十进制精确相等）。返回花费，供后续额度比例断言。 */
export function expectPricedRun(run: PricedRun | undefined): string {
  expect(run?.costEstimateUsd).toMatch(/^\d+\.\d+$/);
  const expected = expectedCostUsd(run!);
  expect(safeBN(run!.costEstimateUsd!).toString()).toBe(expected);
  return expected;
}

/** free 档已用比例 = 花费 / $0.10（比例按展示精度取舍，容差 1e-6）。 */
export function expectFreeUsedRatio(usedRatio: string, costUsd: string): void {
  const expected = safeBN(costUsd).div(FREE_DAILY_USD);
  expect(
    safeBN(usedRatio).minus(expected).abs().lte("0.000001"),
    `${usedRatio} ≈ ${expected.toString()}`,
  ).toBe(true);
}
