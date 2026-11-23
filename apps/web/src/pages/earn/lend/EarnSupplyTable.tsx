import { useState, type ReactNode } from "react";
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";

import type {
  EarnSupplyDisplayRow,
  EarnTableOrdering,
  SupplyTableColumn,
  SupplyTableRow,
} from "@sigla/lending";
import {
  earnSupplyDisplayRows,
  formatEarnLiquidationPrice,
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
import { EarnActionLink, EarnAssetName, NotApplicable } from "./EarnTableCells";
import { earnTableColumns } from "./earnTableColumns";
import {
  EARN_CARD_LAYOUT_QUERY,
  earnTableClassNames,
  nextOrdering,
  NO_TRADE_COIN,
} from "./earnTableFormat";

interface EarnSupplyTableProps {
  readonly rows: ReadonlyArray<SupplyTableRow>;
  /** 列集由 `projectEarnTables` 决定（Portfolio Margin 隐藏利息列）。 */
  readonly columns: ReadonlyArray<SupplyTableColumn>;
  /** 签名门；逐行资格另由 `row.actions` 裁定。 */
  readonly actionsEnabled?: boolean;
  /** token → 可跳转的 spot 交易 coin（无 BASE/USDC 市场 ⇒ undefined，资产名不可点）。 */
  readonly tradeCoinFor?: (token: number) => string | undefined;
  readonly onSupply?: (token: number) => void;
  readonly onWithdraw?: (token: number) => void;
}

function columnLabel(i18n: I18n, column: SupplyTableColumn): string {
  const labels: Record<SupplyTableColumn, string> = {
    asset: i18n._(msg`Asset`),
    ltv: i18n._(msg`LTV`),
    apy: i18n._(msg`APY`),
    oraclePrice: i18n._(msg`Oracle Price`),
    liquidationPrice: i18n._(msg`Liquidation Price`),
    yourSupplied: i18n._(msg`Your Supplied`),
    yourInterestEarned: i18n._(msg`Your Interest Earned`),
    totalSupplied: i18n._(msg`Total Supplied`),
    action: i18n._(msg`Action`),
  };
  return labels[column];
}

export function EarnSupplyTable({
  rows,
  columns,
  actionsEnabled = false,
  tradeCoinFor = NO_TRADE_COIN,
  onSupply,
  onWithdraw,
}: EarnSupplyTableProps) {
  const { i18n, t } = useLingui();
  const cardLayout = useMediaQuery(EARN_CARD_LAYOUT_QUERY);
  const maskBalances = useMaskBalances();
  const [ordering, setOrdering] = useState<EarnTableOrdering<SupplyTableColumn>>({
    key: "asset",
    direction: "asc",
  });
  const [collapsedTokens, setCollapsedTokens] = useState<ReadonlySet<number>>(new Set());
  const label = (column: SupplyTableColumn) => columnLabel(i18n, column);

  const cell: Record<SupplyTableColumn, (row: EarnSupplyDisplayRow) => ReactNode> = {
    asset: (row) => <EarnAssetName asset={row.asset} tradeCoin={tradeCoinFor(row.token)} />,
    ltv: (row) =>
      row.role === "quote" ? (
        <NotApplicable hint={<Trans>This asset is only borrowable</Trans>} />
      ) : (
        formatEarnRate(row.ltv)
      ),
    apy: (row) => <span className="text-success">{formatEarnRate(row.apy)}</span>,
    oraclePrice: (row) => formatEarnOraclePrice(row.oraclePrice),
    liquidationPrice: (row) => formatEarnLiquidationPrice(row.liquidationPrice, row.szDecimals),
    yourSupplied: (row) => maskBalance(row.quantityText.yourSupplied, maskBalances),
    yourInterestEarned: (row) =>
      row.quantityText.yourInterestEarned === undefined ? (
        <NotApplicable hint={<Trans>This asset does not earn interest</Trans>} />
      ) : (
        maskBalance(row.quantityText.yourInterestEarned, maskBalances)
      ),
    totalSupplied: (row) => row.quantityText.totalSupplied,
    action: (row) => (
      <div className="flex gap-4">
        <EarnActionLink
          label={<Trans>Supply</Trans>}
          accessibleName={t({ message: `Supply ${row.asset}` })}
          testId={`supply-action-${String(row.token)}`}
          token={row.supplyIntent.token}
          disabled={!actionsEnabled || !row.actions.supply.enabled}
          disabledReason={disabledReasonMessage(row.disabledReason.supply)}
          onClick={onSupply && (() => onSupply(row.supplyIntent.token))}
        />
        <EarnActionLink
          label={<Trans>Withdraw</Trans>}
          accessibleName={t({ message: `Withdraw ${row.asset}` })}
          testId={`withdraw-action-${String(row.token)}`}
          token={row.withdrawIntent.token}
          disabled={!actionsEnabled || !row.actions.withdraw.enabled}
          disabledReason={disabledReasonMessage(row.disabledReason.withdraw)}
          onClick={onWithdraw && (() => onWithdraw(row.withdrawIntent.token))}
        />
      </div>
    ),
  };

  // 官方 390px 卡片字段集：Collateral 卡 Liq. Price / Your Supplied / LTV / Oracle Price / Total Supplied；
  // Quote 卡 APY / Your Supplied / Oracle Price / Your Interest Earned（PM 隐藏）/ Total Supplied。
  // 折叠态只留前两项（primary）：对齐官方 Asset + Liq. Price/APY + Your Supplied。
  const field = (
    column: SupplyTableColumn,
    row: EarnSupplyDisplayRow,
    primary?: true,
  ): EarnCardField => ({
    key: column,
    label: label(column),
    value: cell[column](row),
    ...(primary ? { primary } : {}),
  });
  const cardFields = (row: EarnSupplyDisplayRow): ReadonlyArray<EarnCardField> =>
    row.role === "collateral"
      ? [
          {
            key: "liq",
            label: <Trans>Liq. Price</Trans>,
            value: cell.liquidationPrice(row),
            primary: true,
          },
          field("yourSupplied", row, true),
          field("ltv", row),
          field("oraclePrice", row),
          field("totalSupplied", row),
        ]
      : [
          field("apy", row, true),
          field("yourSupplied", row, true),
          field("oraclePrice", row),
          ...(columns.includes("yourInterestEarned") ? [field("yourInterestEarned", row)] : []),
          field("totalSupplied", row),
        ];

  const sortedRows = earnSupplyDisplayRows(rows, ordering);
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
    <section aria-label={t`Supply`} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between">
        <h2 className="text-body font-semibold">
          <Trans>Supply</Trans>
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
        columns={earnTableColumns<EarnSupplyDisplayRow, SupplyTableColumn>({
          cardLayout,
          columns,
          assetColumn: "asset",
          assetTestId: "lending-asset",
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
