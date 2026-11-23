/**
 * HyperEVM 提现的提交前闸（ADR-0159 决策 9；funds CONTEXT.md「提现流程」）。
 *
 * HyperCore → HyperEVM 的 USDC 由 system tx 调 CoreDepositWallet `transfer(master, amount)` 入账，它在三种情况下
 * revert：CoreDepositWallet paused、原生 USDC paused、收款人被 Circle 拉黑。revert 后 HL 文档没有承诺退款，
 * system tx 的执行状态也从 RPC 观测不到（docs/spikes/hl-hyperevm-withdraw-shape/FINDINGS.md 结论 8–11）。
 * 所以三个值在提交前读一次（任何一个为 true 或读不到就不让签，fail closed），匹配到 system tx 后再复查一次。
 * 这是转账语义的一部分，不是 UI 装饰。
 */
import { WithdrawWriteError } from "./WithdrawError";

/** 三个 revert 条件的读数（`eth_call` latest）。 */
export interface HyperEvmWithdrawalGateReading {
  readonly coreDepositWalletPaused: boolean;
  readonly usdcPaused: boolean;
  readonly recipientBlacklisted: boolean;
}

/** 闸关着的原因：三个条件之一为 true，或读不到（`unreadable`）。 */
export type HyperEvmWithdrawalGateBlock =
  "coreDepositWalletPaused" | "usdcPaused" | "recipientBlacklisted" | "unreadable";

/** 闸开着返回 `null`；读数为 `null`（读不到）按关着处理。 */
export function hyperEvmWithdrawalGateBlock(
  reading: HyperEvmWithdrawalGateReading | null,
): HyperEvmWithdrawalGateBlock | null {
  if (reading === null) return "unreadable";
  if (reading.coreDepositWalletPaused) return "coreDepositWalletPaused";
  if (reading.usdcPaused) return "usdcPaused";
  if (reading.recipientBlacklisted) return "recipientBlacklisted";
  return null;
}

/** 提交前闸挡下的提现：确定没发出（`preDispatch`），`reason` 供表单说明原因。 */
export class HyperEvmWithdrawalBlockedError extends WithdrawWriteError {
  readonly reason: HyperEvmWithdrawalGateBlock;

  constructor(reason: HyperEvmWithdrawalGateBlock, options?: ErrorOptions) {
    super("preDispatch", `HyperEVM withdrawal blocked before signing: ${reason}`, options);
    this.reason = reason;
  }
}
