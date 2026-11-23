import {
  writeReceiptDisposition,
  type TradingWriteReceiptStatus,
  type WriteReceiptDisposition,
} from "../../domain/trading-write/tradingWriteReceipt";

/**
 * 写回执处置（ADR-0204 决策 1）的可空读法（两壳共用，经 `/shell`）：当前回执 → close / retry / verify；没有回执 = undefined。
 * 处置由 status 唯一决定，壳只执行不判定。
 */
export function writeReceiptDispositionOf(
  status: TradingWriteReceiptStatus | undefined,
): WriteReceiptDisposition | undefined {
  return status === undefined ? undefined : writeReceiptDisposition(status);
}
