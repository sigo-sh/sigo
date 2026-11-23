import type BigNumber from "bignumber.js";

export interface BalanceConfirmationPolicy {
  readonly attempts: number;
  readonly delay: () => Promise<void>;
}

const DEFAULT_POLICY: BalanceConfirmationPolicy = {
  attempts: 30,
  delay: () => new Promise((resolve) => setTimeout(resolve, 2_000)),
};

/**
 * 轮询余额直到比 `before` 增加，交出观测到的新余额（调用方要按增量行事时用）；超时为 null。
 * 给 `minimumIncrease` 时须增量 ≥ 该值才算到账（防把无关的小额入账误当成目标产出）。
 */
export async function waitForIncreasedBalance(
  readBalance: () => Promise<BigNumber | null>,
  before: BigNumber,
  policy: BalanceConfirmationPolicy = DEFAULT_POLICY,
  minimumIncrease?: BigNumber,
): Promise<BigNumber | null> {
  for (let attempt = 0; attempt < policy.attempts; attempt += 1) {
    const current = await readBalance();
    const increased =
      minimumIncrease === undefined
        ? current?.isGreaterThan(before)
        : current?.minus(before).isGreaterThanOrEqualTo(minimumIncrease);
    if (current && increased) return current;
    if (attempt < policy.attempts - 1) await policy.delay();
  }
  return null;
}
