/**
 * withdrawDispatch — 提现写调用的落地口径分类（`WithdrawExecutor` 与 `UnitWithdrawExecutor`
 * 共用）。分类判据已上移到 shared-kernel `dispatchUserSignedWrite`（SIGLA-1398 包 A，funds /
 * staking / vaults 同一份实现）；这里只负责：
 * - 注入 funds 自己的「钱包拒签 / 切链失败」判据（`classifyFundingError`）；
 * - 把结果改标成提现专用的 {@link WithdrawWriteError}（带 `settledSpotToPerpUsdc`）。
 */
import { dispatchUserSignedWrite, UserSignedWriteError } from "@sigla/shared-kernel";

import { classifyFundingError } from "../../application/fundingError";
import { WithdrawWriteError } from "../../domain/withdraw/WithdrawError";

export function isFundingPreDispatchFailure(error: unknown): boolean {
  const kind = classifyFundingError(error);
  return kind === "userRejected" || kind === "chainSwitchFailed";
}

/**
 * 把一次 wire 调用的失败标注成落地口径并重新抛出 {@link WithdrawWriteError}。
 *
 * `settledSpotToPerpUsdc` 带上本次失败前已经落地的第一腿——它让「提现没提交」与「账户状态没被
 * 动过」两件事不再被混为一谈（见 {@link WithdrawWriteError}）。
 */
export async function dispatchWithdrawWrite<T>(
  call: () => Promise<T>,
  settledSpotToPerpUsdc: string | null = null,
): Promise<T> {
  try {
    return await dispatchUserSignedWrite(call, {
      isPreDispatchFailure: isFundingPreDispatchFailure,
    });
  } catch (error) {
    if (error instanceof UserSignedWriteError) {
      throw new WithdrawWriteError(error.kind, error.message, {
        cause: error.cause,
        settledSpotToPerpUsdc,
      });
    }
    throw error;
  }
}
