/**
 * 账户内划转的到账匹配（ADR-0238；docs/spikes/hl-core-evm-transfer-system-tx/FINDINGS.md）。
 *
 * - Spot→EVM：读源按 Flow 的资产解码出的 system tx 入账（`CoreEvmTransferSystemTxRecord`），按
 *   「system address + 收款人 + 金额 + 时间下限 + 去重」关联——system tx 不带 HL nonce。
 *   复查结论 `reverts` 的记录照样认领（它确实是本笔），但 Flow 停在 `unverified`。
 * - EVM→Spot：HL 账本 `spotTransfer`，`user` = 该资产 system address、`destination` = master、
 *   `token` = L1 名、金额 = 提交额（FINDINGS 结论 6，与 ADR-0158 USDC 入金同构）。账本 hash 去重。
 *
 * 多条候选时取最早的一条：单名额下本笔一定先于后续同额划转。
 */
import { safeBNNullable } from "@sigla/shared-kernel";

import type { FundsLedgerEntry } from "../ledger/FundsLedgerEntry";
import {
  CORE_EVM_TRANSFER_CLOCK_SKEW_MS,
  coreEvmTransferFlowAwaitingArrival,
  type CoreEvmTransferArrival,
  type CoreEvmTransferFlow,
} from "./CoreEvmTransferFlow";

/** HyperEVM 上解码出的一笔 Spot→EVM 入账（infrastructure 读源产出）。地址小写。 */
export interface CoreEvmTransferSystemTxRecord {
  readonly txHash: `0x${string}`;
  /** system tx 的 `from`（资产 system address）。 */
  readonly from: string;
  readonly recipient: string;
  /** human 单位。 */
  readonly amount: string;
  /** 区块时间（ms）。 */
  readonly time: number;
  /**
   * 匹配后以 system address 为 `from` 对 `latest` 再模拟同一调用的结论（FINDINGS 结论 5）：
   * `clear` = 不会 revert（或无需模拟，如 HYPE 原生转账）；`reverts` = 会 revert，到账不能宣称。
   */
  readonly check: "clear" | "reverts";
}

export type CoreEvmTransferArrivalMatch =
  | { readonly kind: "arrived"; readonly arrival: CoreEvmTransferArrival }
  | { readonly kind: "held"; readonly arrival: CoreEvmTransferArrival };

function sameAmount(a: string, b: string): boolean {
  const left = safeBNNullable(a);
  const right = safeBNNullable(b);
  return left !== null && right !== null && left.isEqualTo(right);
}

function awaitingArrival(flow: CoreEvmTransferFlow) {
  return coreEvmTransferFlowAwaitingArrival(flow) ? flow : null;
}

/** Spot→EVM：拿 system tx 入账认领本 Flow。 */
export function matchCoreEvmTransferSystemTx(
  flow: CoreEvmTransferFlow,
  records: readonly CoreEvmTransferSystemTxRecord[],
  claimed: readonly string[],
): CoreEvmTransferArrivalMatch | null {
  const waiting = awaitingArrival(flow);
  if (waiting === null || waiting.direction !== "coreToEvm") return null;
  const floor = waiting.submittedAt - CORE_EVM_TRANSFER_CLOCK_SKEW_MS;
  const candidate = records
    .filter(
      (record) =>
        record.from.toLowerCase() === waiting.asset.systemAddress &&
        record.recipient.toLowerCase() === waiting.master &&
        record.time >= floor &&
        !claimed.includes(record.txHash.toLowerCase()) &&
        sameAmount(record.amount, waiting.amount),
    )
    .sort((a, b) => a.time - b.time)[0];
  if (candidate === undefined) return null;
  const arrival: CoreEvmTransferArrival = {
    txHash: candidate.txHash.toLowerCase(),
    time: candidate.time,
    claimKey: candidate.txHash.toLowerCase(),
  };
  return { kind: candidate.check === "clear" ? "arrived" : "held", arrival };
}

/** EVM→Spot：拿 HL 账本条目认领本 Flow。 */
export function matchCoreEvmTransferLedgerCredit(
  flow: CoreEvmTransferFlow,
  entries: readonly FundsLedgerEntry[],
  claimed: readonly string[],
): CoreEvmTransferArrival | null {
  const waiting = awaitingArrival(flow);
  if (waiting === null || waiting.direction !== "evmToCore") return null;
  const floor = waiting.submittedAt - CORE_EVM_TRANSFER_CLOCK_SKEW_MS;
  const candidate = entries
    .filter((entry) => {
      const delta = entry.delta;
      return (
        delta.type === "spotTransfer" &&
        delta.user.toLowerCase() === waiting.asset.systemAddress &&
        delta.destination.toLowerCase() === waiting.master &&
        delta.token === waiting.asset.name &&
        entry.time >= floor &&
        !claimed.includes(entry.hash.toLowerCase()) &&
        sameAmount(delta.amount, waiting.amount)
      );
    })
    .sort((a, b) => a.time - b.time)[0];
  if (candidate === undefined) return null;
  return {
    txHash: candidate.hash.toLowerCase(),
    time: candidate.time,
    claimKey: candidate.hash.toLowerCase(),
  };
}
