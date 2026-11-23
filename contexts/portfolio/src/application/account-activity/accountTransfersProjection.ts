// Deposits & Withdrawals 的 Action 筛选投影（SIGLA-833）—— 与三张历史表同一条原则：筛选谓词
// 与「筛没了 vs 账户本来就空」的判据归内核，壳只喂偏好、画结果。
//
// 不走 `projectAccountHistoryTable`：ledger 行来自 `usePortfolioActivity`（已按时间倒序、已截窗），
// 没有逐表读状态与市场 / 方向身份，套历史表管线只会带进一堆恒为空的轴。
import type { PortfolioTransferActionKind } from "../../domain/PortfolioActivity";
import type { AccountActivityTransferActionFilter } from "./accountActivityPreferences";

export interface AccountTransfersProjection<T> {
  readonly visibleRows: ReadonlyArray<T>;
  /** 有记录但全被 Action 筛掉——壳据此印 filtered-empty + 清空入口，而不是「账户无转账」。 */
  readonly isFilteredEmpty: boolean;
}

export function projectAccountTransfers<
  T extends { readonly actionKind: PortfolioTransferActionKind },
>(
  rows: ReadonlyArray<T>,
  action: AccountActivityTransferActionFilter,
): AccountTransfersProjection<T> {
  const visibleRows = action === "all" ? rows : rows.filter((row) => row.actionKind === action);
  return { visibleRows, isFilteredEmpty: rows.length > 0 && visibleRows.length === 0 };
}
