import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { useTradingSigner, type TradingSigner } from "@sigla/account";
import { usePlatformRuntime } from "@sigla/runtime-registry";

import {
  submitLendingWriteForReceipt,
  type LendingOperation,
  type LendingOperationCommand,
  type LendingWriteCommand,
  type LendingWriteReceipt,
} from "../application/lendingWriteReceipt";
import { LendingCommandRepository } from "../infrastructure/LendingCommandRepository";
import type { LendingInfoReader } from "./lendingRuntime";
import { useLendingIsOnline, useLendingRepository } from "./lendingRuntimeSlot";
import { useLendingRefreshBlocked, useLendingRefreshGates } from "./stores/useLendingRefreshGates";

export interface LendingActionMutationState<TOperation extends LendingOperation> {
  /** 写口就绪且未被「回读失败」挡住。 */
  readonly canSubmit: boolean;
  readonly isPending: boolean;
  /** 最近一次回执（改输入即清；`unknown` 锁住 / 回读失败挡住期间保留）。 */
  readonly lastReceipt: LendingWriteReceipt | undefined;
  /** 上一笔结果不明（可能已生效）：锁提交，只给核实（ADR-0204 `verify`）。 */
  readonly awaitingConfirmation: boolean;
  /**
   * 本账户某笔已受理的写后权威回读失败：`retryRefresh()`（或任一次回读）成功前四个动作都不再提交（不在
   * 旧余额上再发一笔）。挡板按账户存在 context 级 store，关面重开 / 换动作都还在。
   */
  readonly refreshBlocked: boolean;
  readonly submit: (command: LendingOperationCommand<TOperation>) => Promise<LendingWriteReceipt>;
  readonly retryRefresh: () => Promise<boolean>;
  /** 编辑输入：清上一次回执；锁住 / 回读挡住期间不清（回执就是核实提示）。 */
  readonly reset: () => void;
  /** 关面重开（新一张票）：清回执与 `unknown` 锁；回读挡板不在这里，只由回读成功解。 */
  readonly release: () => void;
}

function createAuthoritativeRefresh(input: {
  readonly signer: TradingSigner | undefined;
  readonly lendingRepository: LendingInfoReader;
  readonly queryClient: QueryClient;
  readonly refreshSpotBalances: () => Promise<void>;
  /** 回读成功 ⇒ 解开该账户的挡板（不论是重试还是下一笔写顺带的回读）。 */
  readonly markFresh: (account: TradingSigner["accountAddress"]) => void;
}): () => Promise<boolean> {
  return async () => {
    const signer = input.signer;
    if (signer === undefined) return false;
    const accountKey = [
      "lending",
      "account",
      input.lendingRepository,
      signer.accountAddress,
    ] as const;
    const reservesKey = ["lending", "reserves", input.lendingRepository] as const;
    try {
      const [accountState, reserves] = await Promise.all([
        input.lendingRepository.getAccountState(signer.accountAddress),
        input.lendingRepository.getReserves(),
        input.refreshSpotBalances(),
      ]);
      input.queryClient.setQueryData(accountKey, accountState);
      input.queryClient.setQueryData(reservesKey, reserves);
      input.markFresh(signer.accountAddress);
      return true;
    } catch (error) {
      console.warn("[lending] authoritative refresh after write failed:", error);
      return false;
    }
  };
}

/**
 * 一个 borrowLend 动作的 headless mutation：提交与分类在 application `submitLendingWriteForReceipt`
 * （经 account `runTrackedWrite`），本 hook 只持有 in-flight 复用、`unknown` 锁与回读挡住三样状态。
 * ⚠️ 签名活路径——testnet QA 跑通方可上生产。
 */
export function useLendingActionMutation<TOperation extends LendingOperation>(input: {
  readonly operation: TOperation;
  readonly refreshSpotBalances: () => Promise<void>;
}): LendingActionMutationState<TOperation> {
  const signer = useTradingSigner();
  const { network } = usePlatformRuntime();
  const lendingRepository = useLendingRepository();
  const isOnline = useLendingIsOnline();
  const queryClient = useQueryClient();
  const inFlight = useRef<Promise<LendingWriteReceipt> | null>(null);
  const [awaitingConfirmation, setAwaitingConfirmation] = useState(false);
  const markStale = useLendingRefreshGates((state) => state.markStale);
  const markFresh = useLendingRefreshGates((state) => state.markFresh);
  const refreshBlocked = useLendingRefreshBlocked(signer?.accountAddress);
  // 网络级借款闸（ADR-0165 §5）：Earn Action Eligibility 已置灰入口，Borrow 写路径在这里再 fail closed 一次。
  const enabled = input.operation !== "borrow" || network.isManualBorrowEnabled();
  // repository 只随 signer 身份变：包进 useMemo 让身份稳定时构造一次（ADR-0131）。
  const submission = useMemo(
    () =>
      signer === undefined || !enabled
        ? undefined
        : new LendingCommandRepository(signer.exchange, signer.agentAddress),
    [signer, enabled],
  );
  const refreshAuthoritativeState = createAuthoritativeRefresh({
    signer,
    lendingRepository,
    queryClient,
    refreshSpotBalances: input.refreshSpotBalances,
    markFresh,
  });

  const mutation = useMutation<LendingWriteReceipt, Error, LendingOperationCommand<TOperation>>({
    mutationKey: ["lending", input.operation, signer?.accountAddress],
    mutationFn: async (command) => {
      // 挡板记在提交时的账户上（落地时 signer 可能已换号）。
      const account = signer?.accountAddress;
      const receipt = await submitLendingWriteForReceipt({
        command: { ...command, operation: input.operation } as LendingWriteCommand,
        isOnline,
        submission,
        refreshAuthoritativeState,
      });
      if (receipt.code === "lending.refreshFailed" && account !== undefined) markStale(account);
      return receipt;
    },
    onSuccess: (receipt) => {
      if (receipt.status === "unknown") setAwaitingConfirmation(true);
    },
  });
  const refreshMutation = useMutation({
    mutationKey: ["lending", `${input.operation}-refresh`, signer?.accountAddress],
    mutationFn: refreshAuthoritativeState,
    onSuccess: (refreshed) => {
      if (refreshed) mutation.reset();
    },
  });

  const submit = (command: LendingOperationCommand<TOperation>): Promise<LendingWriteReceipt> => {
    // 同一笔还在飞：复用同一个 promise，连点不重发（既有 in-flight 复用，ADR-0311 §5 保持原样）。
    if (inFlight.current !== null) return inFlight.current;
    const operation = mutation.mutateAsync(command).finally(() => {
      if (inFlight.current === operation) inFlight.current = null;
    });
    inFlight.current = operation;
    return operation;
  };

  return {
    canSubmit: submission !== undefined && !refreshBlocked,
    isPending: mutation.isPending || refreshMutation.isPending,
    lastReceipt: mutation.data,
    awaitingConfirmation,
    refreshBlocked,
    submit,
    retryRefresh: async () => await refreshMutation.mutateAsync(),
    reset: () => {
      if (!mutation.isPending && !awaitingConfirmation) mutation.reset();
    },
    release: () => {
      if (mutation.isPending) return;
      setAwaitingConfirmation(false);
      mutation.reset();
    },
  };
}
