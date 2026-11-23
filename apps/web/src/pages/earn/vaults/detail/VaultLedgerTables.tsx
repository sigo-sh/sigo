// vault 详情独有的两张表（Deposits and Withdrawals / Depositors）：作为额外 tab 挂在共享账户活动面板的标准 tab
// 之后，表格原语与空态 / 加载态沿用面板同一套（AccountActivityTable / AccountActivityEmptyRows / PanelLoading）。
// 行模型由 `@sigla/vaults` 算好（vault 视角的账户价值变动、Depositors 排序与截断），这里只做格式化。
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { isExplorerTransactionHash } from "@sigla/shared-kernel";
import { cn, type DataTableColumn } from "@sigla/uikit";
import type {
  VaultActivityRead,
  VaultDepositorRow,
  VaultDepositorsView,
  VaultLedgerUpdateKind,
  VaultLedgerUpdateRow,
} from "@sigla/vaults";

import {
  AccountActivityEmptyRows,
  AccountActivityTable,
  PanelLoading,
  useProgressiveRows,
} from "@/account";
import { platformRuntime } from "@/boot/platformRuntime";
import { LocalDateTime } from "@/platform/i18n/LocalDateTime";

const LEDGER_ACTION_LABELS: Readonly<Record<VaultLedgerUpdateKind, ReactNode>> = {
  vaultCreate: <Trans>Create Vault</Trans>,
  vaultDeposit: <Trans>Vault Deposit</Trans>,
  vaultWithdraw: <Trans>Vault Withdrawal</Trans>,
  vaultDistribution: <Trans>Vault Distribution</Trans>,
};

const NO_VALUE = "--";

/** 官方只给 Account Value Change 着色（正绿负红）；Status / Action / Fee 与 Depositors 各列都不着色。 */
function valueChangeTone(row: VaultLedgerUpdateRow): string {
  // 先判零：`negated()` 出的 -0 也 isNegative()。
  if (row.valueChange.isZero()) return "";
  return row.valueChange.isNegative() ? "text-short" : "text-long";
}

export function VaultLedgerUpdatesTable({
  read,
}: {
  readonly read: VaultActivityRead<VaultLedgerUpdateRow>;
}): JSX.Element {
  // HLP 可达 2654 行（SIGLA-1308）：分批挂载，与其它不截断的历史表同一套机制（SIGLA-983 决策 4）。
  const { rows: mountedRows, hasMore, attachSentinel } = useProgressiveRows(read.rows);
  if (read.isLoading) return <PanelLoading testId="vault-ledger-loading" />;
  if (read.rows.length === 0)
    return (
      <AccountActivityEmptyRows testId="vault-ledger-empty">
        <Trans>No deposits or withdrawals</Trans>
      </AccountActivityEmptyRows>
    );
  const columns: DataTableColumn<VaultLedgerUpdateRow>[] = [
    {
      id: "time",
      header: <Trans>Time</Trans>,
      cell: (row) =>
        isExplorerTransactionHash(row.hash) ? (
          <a
            href={platformRuntime.network.getExplorerTxUrl(row.hash)}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground"
          >
            <LocalDateTime ms={row.time} />
          </a>
        ) : (
          <LocalDateTime ms={row.time} />
        ),
      cellProps: () => ({ className: "text-muted-foreground" }),
    },
    {
      id: "status",
      header: <Trans>Status</Trans>,
      // HL 账本只记已上链的变动：恒为 Completed。
      cell: () => <Trans>Completed</Trans>,
    },
    {
      id: "action",
      header: <Trans>Action</Trans>,
      cell: (row) => LEDGER_ACTION_LABELS[row.kind],
    },
    {
      id: "source",
      header: <Trans>Source</Trans>,
      cell: () => <Trans>Trading Account</Trans>,
    },
    {
      id: "destination",
      header: <Trans>Destination</Trans>,
      cell: () => <Trans>Trading Account</Trans>,
    },
    {
      id: "valueChange",
      header: <Trans>Account Value Change</Trans>,
      cell: (row) => row.valueChangeText,
      cellProps: (row) => ({ className: cn("tabular-nums", valueChangeTone(row)) }),
    },
    {
      id: "fee",
      header: <Trans>Fee</Trans>,
      // 官方对账本变动恒印占位符（SIGLA-1309）：D&W 的费用不进本仓展示口径。
      cell: () => NO_VALUE,
      cellProps: () => ({ className: "tabular-nums" }),
    },
  ];
  return (
    <>
      <AccountActivityTable
        data={[...mountedRows]}
        columns={columns}
        getRowKey={(row) => row.id}
        containerClassName="overflow-x-visible"
        className="min-w-[960px]"
      />
      {hasMore && <div ref={attachSentinel} className="h-px" data-testid="vault-ledger-more" />}
    </>
  );
}

export function VaultDepositorsTable({
  view,
}: {
  readonly view: VaultDepositorsView;
}): JSX.Element {
  if (view.rows.length === 0)
    return (
      <AccountActivityEmptyRows testId="vault-depositors-empty">
        <Trans>No depositor data available.</Trans>
      </AccountActivityEmptyRows>
    );
  const tabular = () => ({ className: "tabular-nums" });
  const columns: DataTableColumn<VaultDepositorRow>[] = [
    {
      id: "depositor",
      header: <Trans>Depositor</Trans>,
      cell: (row) => row.text.depositor,
    },
    {
      id: "vaultAmount",
      header: <Trans>Vault Amount</Trans>,
      cell: (row) => row.text.vaultAmount,
      cellProps: tabular,
    },
    {
      id: "unrealizedPnl",
      header: <Trans>Unrealized PNL</Trans>,
      cell: (row) => row.text.unrealizedPnl,
      cellProps: tabular,
    },
    {
      id: "allTimePnl",
      header: <Trans>All-time PNL</Trans>,
      cell: (row) => row.text.allTimePnl,
      cellProps: tabular,
    },
    {
      id: "daysFollowing",
      header: <Trans>Days Following</Trans>,
      cell: (row) => row.daysFollowing,
      cellProps: tabular,
    },
  ];
  return (
    <AccountActivityTable
      data={[...view.rows]}
      columns={columns}
      // followers 每人一行（`user` 唯一，含字面量 "Leader"）。
      getRowKey={(row) => row.user}
      containerClassName="overflow-x-visible"
      className="min-w-[820px]"
    />
  );
}
