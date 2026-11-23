import { useUnresolvedWriteAttemptStore, type TradingSigner } from "@sigla/account";

import type { OutcomeCloseUnresolvedTracking } from "../../../application/order/outcomeUnresolvedAttempt";
import { useOutcomeRuntime } from "../../providers/outcomeRuntimeSlot";

/**
 * 平仓接入未决写尝试（ADR-0204）：当前会话账本 + 按本次交易账户读权威态的读口（后台补查用）。
 * 无签名者即无读口——只登记，等用户核实。
 */
export function useOutcomeCloseUnresolvedTracking(
  signer: TradingSigner | undefined,
): OutcomeCloseUnresolvedTracking {
  const ledger = useUnresolvedWriteAttemptStore();
  const { info } = useOutcomeRuntime();
  return {
    ledger,
    readAuthority: signer
      ? (cloid, signal) => info.getOrderAuthority(signer.accountAddress, cloid, signal)
      : undefined,
  };
}
