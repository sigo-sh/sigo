import { isChaseOrderAlreadyTerminalError } from "./chaseFailurePolicy";
import type { ChaseLeg } from "./ChaseRunner";

interface CancelChaseLegInput {
  readonly leg: ChaseLeg;
  readonly cancel: () => Promise<void>;
  readonly waitForTerminal: () => Promise<{ readonly remainingSize: string }>;
}

/** cancel 的幂等编排：目标已离簿即成功，其它情况仍须等待权威终态。 */
export async function cancelChaseLeg(
  input: CancelChaseLegInput,
): Promise<{ readonly remainingSize: string }> {
  try {
    await input.cancel();
  } catch (error) {
    if (!isChaseOrderAlreadyTerminalError(error)) throw error;
    // 迟到 fill 仍由 Runner 的 cloid 账本补扣；按当前未成交量继续，不把幂等 cancel 当失败。
    return { remainingSize: input.leg.size };
  }
  return input.waitForTerminal();
}
