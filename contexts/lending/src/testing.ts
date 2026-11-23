/**
 * @sigla/lending/testing —— Lending context 测试摆设（壳测试与跨 context 测试用，生产代码不得 import）。
 *
 * 壳测试不再 `vi.mock("@sigla/lending")`（ADR-0323 §5）：渲染时包 `RuntimeRegistryProvider`，把
 * `createTestLendingRuntime(...)` 绑到 `lendingRuntimeSlot`，真 hook 经假读口算出与生产同口径的值。
 */
import type { Address } from "@sigla/shared-kernel";

import type { EarnAction } from "./domain/EarnAction";
import type { EarnInterestRecord } from "./domain/EarnInterest";
import { LendingAccountState, type LendingReserve } from "./domain/LendingModels";
import type { LendingRuntime } from "./headless/lendingRuntime";
import { useLendingRefreshGates } from "./headless/stores/useLendingRefreshGates";

export { EarnAction } from "./domain/EarnAction";
export { EarnInterestRecord } from "./domain/EarnInterest";
export {
  LendingAccountPosition,
  LendingAccountState,
  LendingReserve,
} from "./domain/LendingModels";
/** HL 拒单原文归类（测试手摆 `lending.rejected` 回执时补 `params.rejectReason`，与生产分类同一实现）。 */
export { classifyBorrowLendReject } from "./infrastructure/borrowLendCommandError";
/** 单 token Repay 选项投影（Trade 页 Repay 弹窗测试摆选项用；生产经 `/shell` 的 `lendingRepayEntryView` 取）。 */
export { projectRepayDialogOption } from "./application/earnTables";

/** 一份读口返回：直接给数据，或给函数（可按地址分派、抛错 / 挂起以摆 error / loading 态）。 */
type Source<T, TArg = void> = T | ((arg: TArg) => T | Promise<T>);

export interface TestLendingRuntimeOptions {
  /** 缺省空表。 */
  readonly reserves?: Source<ReadonlyArray<LendingReserve>>;
  /** 缺省「无任何头寸」的账户状态。 */
  readonly accountState?: Source<LendingAccountState, Address>;
  /** 缺省空历史（新→旧）。 */
  readonly interest?: Source<ReadonlyArray<EarnInterestRecord>, Address> | undefined;
  /** 缺省空账本（新→旧）。 */
  readonly earnActions?: Source<ReadonlyArray<EarnAction>, Address> | undefined;
  /** 账本 WS 增量：测试拿到 `emit` 后可推帧；缺省不推。 */
  readonly onLedgerSubscribe?: (user: Address, emit: (actions: EarnAction[]) => void) => void;
  /** 缺省在线。 */
  readonly isOnline?: () => boolean;
}

function read<T, TArg>(source: Source<T, TArg>, arg: TArg): Promise<T> {
  return Promise.resolve(
    typeof source === "function" ? (source as (arg: TArg) => T | Promise<T>)(arg) : source,
  );
}

/** 假 Lending runtime：读口按 options 回数据（不碰 HL transport），与生产 `createLendingRuntime` 同形。 */
export function createTestLendingRuntime(options: TestLendingRuntimeOptions = {}): LendingRuntime {
  return {
    info: {
      getReserves: () => read(options.reserves ?? [], undefined),
      getAccountState: (address) =>
        read(options.accountState ?? new LendingAccountState([]), address),
      getInterestHistory: (user) => read(options.interest ?? [], user),
    },
    ledger: {
      read: async (user) => [...(await read(options.earnActions ?? [], user))],
      subscribe: (user, onActions) => {
        options.onLedgerSubscribe?.(user, onActions);
        return () => undefined;
      },
    },
    isOnline: options.isOnline ?? (() => true),
  };
}

/**
 * 清空「写后回读失败」挡板（context 级 zustand 单例，跨测试存活）：走真写动作的壳测试在 `beforeEach` 调，
 * 避免上一条用例的 `lending.refreshFailed` 挡住下一条的提交。
 */
export function resetLendingRefreshGates(): void {
  useLendingRefreshGates.setState({ staleAccounts: {} });
}
