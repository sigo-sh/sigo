import { useTradingWriteIntent, type TradingWriteAction } from "@sigla/account";
import { createTradingWriteAction } from "@sigla/account/server";

import type {
  LendingOperation,
  LendingOperationCommand,
  LendingWriteReceipt,
} from "../../application/lendingWriteReceipt";
import {
  useLendingActionMutation,
  type LendingActionMutationState,
} from "../useLendingActionMutation";

/**
 * 写动作的挡回原因：命令不合法 / 写口未就绪（含回读失败挡住）/ 上一笔结果不明（可能已生效，锁提交
 * 只给核实，ADR-0204 `verify`）。
 */
export type LendingWriteBlocker = "invalidIntent" | "unavailable" | "awaitingConfirmation";

/** 打开 Supply / Withdraw 编辑器的受限入口；壳在 ran 后只负责展示平台 UI。 */
export function useLendingWriteEntryAction(
  available: boolean,
): TradingWriteAction<void, LendingWriteBlocker> {
  const intent = useTradingWriteIntent();
  return createTradingWriteAction({
    gateKind: intent.gateKind,
    guard: intent.guard,
    captureReadiness: intent.captureReadiness,
    verdict: available
      ? { canRun: true, run: () => Promise.resolve() }
      : { canRun: false, reason: "unavailable", unavailable: true },
    isPending: false,
  });
}

export type SubmitLendingSupplyInput = LendingOperationCommand<"supply">;
export type SubmitLendingWithdrawInput = LendingOperationCommand<"withdraw">;
export type SubmitLendingBorrowInput = LendingOperationCommand<"borrow">;
export type SubmitLendingRepayInput = LendingOperationCommand<"repay">;

/**
 * 一个 borrowLend 动作的成品写动作工厂（ADR-0108）：`actions({ command })` 出本次的写动作，`run()`
 * 落地 `LendingWriteReceipt`（ADR-0311：壳只按 code 出文案、按 `writeReceiptDisposition` 关 / 留窗）。
 */
interface LendingActionFactory<TCommand> {
  (input: {
    readonly command: TCommand | undefined;
  }): TradingWriteAction<LendingWriteReceipt, LendingWriteBlocker>;
  readonly available: boolean;
  readonly isPending: boolean;
  readonly lastReceipt: LendingWriteReceipt | undefined;
  readonly refreshBlocked: boolean;
  readonly retryRefresh: () => Promise<boolean>;
  readonly reset: () => void;
  readonly release: () => void;
}

function useLendingActions<TOperation extends LendingOperation>(input: {
  readonly operation: TOperation;
  readonly refreshSpotBalances: () => Promise<void>;
}): LendingActionFactory<LendingOperationCommand<TOperation>> {
  const intent = useTradingWriteIntent();
  const mutation: LendingActionMutationState<TOperation> = useLendingActionMutation(input);
  const actionFor = ({
    command,
  }: {
    readonly command: LendingOperationCommand<TOperation> | undefined;
  }) =>
    createTradingWriteAction<LendingWriteReceipt, LendingWriteBlocker>({
      gateKind: intent.gateKind,
      guard: intent.guard,
      captureReadiness: intent.captureReadiness,
      verdict: !mutation.canSubmit
        ? { canRun: false, reason: "unavailable", unavailable: true }
        : // 结果不明的写压过命令裁决：可能已生效，再发就是同一笔第二遍。
          mutation.awaitingConfirmation
          ? { canRun: false, reason: "awaitingConfirmation" }
          : command === undefined
            ? { canRun: false, reason: "invalidIntent", attemptable: true }
            : { canRun: true, run: () => mutation.submit(command) },
      isPending: mutation.isPending,
    });

  return Object.assign(actionFor, {
    available: mutation.canSubmit,
    isPending: mutation.isPending,
    lastReceipt: mutation.lastReceipt,
    refreshBlocked: mutation.refreshBlocked,
    retryRefresh: mutation.retryRefresh,
    reset: mutation.reset,
    release: mutation.release,
  });
}

export function useLendingSupplyActions(input: {
  readonly refreshSpotBalances: () => Promise<void>;
}): LendingActionFactory<SubmitLendingSupplyInput> {
  return useLendingActions({ operation: "supply", ...input });
}

export function useLendingWithdrawActions(input: {
  readonly refreshSpotBalances: () => Promise<void>;
}): LendingActionFactory<SubmitLendingWithdrawInput> {
  return useLendingActions({ operation: "withdraw", ...input });
}

export function useLendingBorrowActions(input: {
  readonly refreshSpotBalances: () => Promise<void>;
}): LendingActionFactory<SubmitLendingBorrowInput> {
  return useLendingActions({ operation: "borrow", ...input });
}

/** Earn 页与 Trade 页 spot 行共用同一 Repay 写动作（同一 Repay Amount Model / payload / expiry）。 */
export function useLendingRepayActions(input: {
  readonly refreshSpotBalances: () => Promise<void>;
}): LendingActionFactory<SubmitLendingRepayInput> {
  return useLendingActions({ operation: "repay", ...input });
}

export type { LendingActionFactory };
