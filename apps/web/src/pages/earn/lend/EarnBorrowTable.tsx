import { useState, type ReactNode } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type {
  BorrowTableColumn,
  BorrowTableRow,
  EarnBorrowDisplayRow,
  EarnTableOrdering,
} from "@sigla/lending";
import {
  EARN_NOT_APPLICABLE,
  earnBorrowDisplayRows,
  formatEarnOraclePrice,
  formatEarnRate,
} from "@sigla/lending/shell";
import { maskBalance } from "@sigla/trade-settings";
import { DataTable } from "@sigla/uikit";
import { useMediaQuery } from "@sigla/uikit/hooks/use-media-query";
import { Button } from "@sigla/uikit/ui/button";

import { useMaskBalances } from "@/account";

import { disabledReasonMessage } from "./earnActionReason";
import { EarnCardFields, type EarnCardField } from "./EarnCardFields";
import { EarnActionLink, EarnAssetName } from "./EarnTableCells";
import { earnTableColumns } from "./earnTableColumns";
import {
  EARN_CARD_LAYOUT_QUERY,
  earnTableClassNames,
  nextOrdering,
  NO_TRADE_COIN,
} from "./earnTableFormat";

interface EarnBorrowTableProps {
  readonly rows: ReadonlyArray<BorrowTableRow>;
  /** 列集由 `projectEarnTables` 决定（Portfolio Margin 隐藏利息列）。 */
  readonly columns: ReadonlyArray<BorrowTableColumn>;
  /** 签名门；逐行资格另由 `row.actions` 裁定。 */
  readonly actionsEnabled?: boolean;
  readonly tradeCoinFor?: (token: number) => string | undefined;
  /** 不传 ⇒ 按钮置灰（只读展示，如单测）。 */
  readonly onBorrow?: (token: number) => void;
  readonly onRepay?: (token: number) => void;
}

function columnLabel(i18n: I18n, column: BorrowTableColumn): string {
  const labels: Record<BorrowTableColumn, string> = {
    asset: i18n._(msg`Asset`),
    ltv: i18n._(msg`LTV`),
    apy: i18n._(msg`APY`),
    oraclePrice: i18n._(msg`Oracle Price`),
    yourBorrowed: i18n._(msg`Your Borrowed`),
    yourInterestOwed: i18n._(msg`Your Interest Owed`),
    totalBorrowed: i18n._(msg`Total Borrowed`),
    action: i18n._(msg`Action`),
  };
  return labels[column];
}

export function EarnBorrowTable({
  rows,
  columns,
  actionsEnabled = false,
  tradeCoinFor = NO_TRADE_COIN,
  onBorrow,
  onRepay,
}: EarnBorrowTableProps) {
  const { i18n, t } = useLingui();
  const cardLayout = useMediaQuery(EARN_CARD_LAYOUT_QUERY);
  const maskBalances = useMaskBalances();
  const [ordering, setOrdering] = useState<EarnTableOrdering<BorrowTableColumn>>({
    key: "asset",
    direction: "asc",
  });
  const [collapsedTokens, setCollapsedTokens] = useState<ReadonlySet<number>>(new Set());
  const label = (column: BorrowTableColumn) => columnLabel(i18n, column);

  const cell: Record<BorrowTableColumn, (row: EarnBorrowDisplayRow) => ReactNode> = {
    asset: (row) => <EarnAssetName asset={row.asset} tradeCoin={tradeCoinFor(row.token)} />,
    // Quote Reserve 不贡献可借额度，官方纯 N/A（无 tooltip）。
    ltv: (row) => (row.role === "quote" ? EARN_NOT_APPLICABLE : formatEarnRate(row.ltv)),
    apy: (row) => <span className="text-success">{formatEarnRate(row.apy)}</span>,
    oraclePrice: (row) => formatEarnOraclePrice(row.oraclePrice),
    yourBorrowed: (row) => maskBalance(row.quantityText.yourBorrowed, maskBalances),
    yourInterestOwed: (row) => maskBalance(row.quantityText.yourInterestOwed, maskBalances),
    totalBorrowed: (row) => row.quantityText.totalBorrowed,
    action: (row) => (
      <div className="flex gap-4">
        <EarnActionLink
          label={<Trans>Borrow</Trans>}
          accessibleName={t({ message: `Borrow ${row.asset}` })}
          testId={`borrow-action-${String(row.token)}`}
          token={row.token}
          disabled={!actionsEnabled || !row.actions.borrow.enabled}
          disabledReason={disabledReasonMessage(row.disabledReason.borrow)}
          onClick={onBorrow && (() => onBorrow(row.token))}
        />
        <EarnActionLink
          label={<Trans>Repay</Trans>}
          accessibleName={t({ message: `Repay ${row.asset}` })}
          testId={`repay-action-${String(row.token)}`}
          token={row.token}
          disabled={!actionsEnabled || !row.actions.repay.enabled}
          disabledReason={disabledReasonMessage(row.disabledReason.repay)}
          onClick={onRepay && (() => onRepay(row.token))}
        />
      </div>
    ),
  };

  // 官方 390px 借款卡：APY / Your Borrowed / Oracle Price / Your Interest（PM 隐藏）/ Total Borrowed。
  // 折叠态只留前两项（primary）：对齐官方 Asset + APY + Your Borrowed。
  const field = (
    column: BorrowTableColumn,
    row: EarnBorrowDisplayRow,
    primary?: true,
  ): EarnCardField => ({
    key: column,
    label: label(column),
    value: cell[column](row),
    ...(primary ? { primary } : {}),
  });
  const cardFields = (row: EarnBorrowDisplayRow): ReadonlyArray<EarnCardField> => [
    field("apy", row, true),
    field("yourBorrowed", row, true),
    field("oraclePrice", row),
    ...(columns.includes("yourInterestOwed")
      ? [
          {
            key: "interest",
            label: <Trans>Your Interest</Trans>,
            value: cell.yourInterestOwed(row),
          },
        ]
      : []),
    field("totalBorrowed", row),
  ];

  const sortedRows = earnBorrowDisplayRows(rows, ordering);
  const allCollapsed =
    cardLayout &&
    sortedRows.length > 0 &&
    sortedRows.every((row) => collapsedTokens.has(row.token));
  const toggleCollapsed = (token: number) =>
    setCollapsedTokens((current) => {
      const next = new Set(current);
      if (next.has(token)) next.delete(token);
      else next.add(token);
      return next;
    });

  return (
    <section aria-label={t`Borrow`} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-body font-semibold">
          <Trans>Borrow</Trans>
        </h2>
        {cardLayout && (
          <Button
            type="button"
            variant="ghost"
            size="small"
            onClick={() =>
              setCollapsedTokens(
                allCollapsed ? new Set() : new Set(sortedRows.map((row) => row.token)),
              )
            }
          >
            {allCollapsed ? <Trans>Expand All</Trans> : <Trans>Collapse All</Trans>}
          </Button>
        )}
      </div>
      <DataTable
        data={sortedRows}
        columns={earnTableColumns<EarnBorrowDisplayRow, BorrowTableColumn>({
          cardLayout,
          columns,
          assetColumn: "asset",
          assetTestId: "borrow-asset",
          ordering,
          onSort: (key) => setOrdering((current) => nextOrdering(current, key)),
          label,
          cell: (column, row) => cell[column](row),
        })}
        getRowKey={(row) => row.token}
        {...earnTableClassNames}
        layout={cardLayout ? "card" : "table"}
        cardFooter={(row) => (
          <EarnCardFields
            fields={cardFields(row)}
            actions={cell.action(row)}
            collapsed={collapsedTokens.has(row.token)}
            onToggleCollapsed={() => toggleCollapsed(row.token)}
          />
        )}
      />
    </section>
  );
}
