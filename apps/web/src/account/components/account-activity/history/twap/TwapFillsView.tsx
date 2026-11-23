/** 统一账户下 spot/perp TWAP 子单成交表。 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { AccountActivityOrdering, AccountActivitySortColumns } from "@sigla/portfolio";
import { sortTwapFillRows } from "@sigla/portfolio/shell";
import { BALANCE_MASK, maskBalance } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit/lib/utils";

import { LocalDateTime } from "@/platform/i18n/LocalDateTime";

import { useMaskBalances } from "../../../../balance-privacy/useMaskBalances";
import {
  AccountActivityTable,
  ClosedPnlHeaderTip,
  type AccountActivityColumn,
  type AccountActivityColumnHeader,
} from "../../AccountActivityTable";
import { sortableTableHeader } from "../../buildSortableTableHeader";
import { AccountActivityEmptyRows } from "../../panel/AccountActivityEmptyRows";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../../panel/accountActivityTableFormatting";
import { PanelLoading } from "../../PanelLoading";
import type { TwapFillRow } from "./twapActivityRows";

type FillRowVM = TwapFillRow;

type FillHeader = (
  label: ReactNode,
  column: AccountActivitySortColumns["twapFills"][number],
) => AccountActivityColumnHeader;

/** 隐私模式下金额格（Trade Value / Fee / Closed PNL）整格换掩码，单位与涨跌色一并不出。 */
const maskedCell = (): JSX.Element => <div>{BALANCE_MASK}</div>;

/** 官方 Fill History 各列均可排；`maskBalances` = 隐私模式（金额列打码）。 */
const buildColumns = (
  header: FillHeader,
  maskBalances: boolean,
): AccountActivityColumn<FillRowVM>[] => {
  // 「没数据」占位（`--`）不遮：经 `maskBalance` 的统一规则判定，分清藏起来与没加载。
  const masks = (text: string): boolean => maskBalance(text, maskBalances) !== text;
  return [
    {
      ...header(<Trans>Time</Trans>, "time"),
      id: "time",
      cell: (row) => (
        <div className="text-muted-foreground">
          <LocalDateTime ms={row.timestamp} />
        </div>
      ),
    },
    {
      ...header(<Trans>Market</Trans>, "market"),
      id: "market",
      cell: (row) => <div className="font-semibold">{row.marketName}</div>,
    },
    {
      ...header(<Trans>Direction</Trans>, "direction"),
      id: "direction",
      cell: (row) => (
        <div className={cn("font-medium", row.isBuy ? "text-long" : "text-short")}>
          {row.direction ?? (row.isBuy ? <Trans>Buy</Trans> : <Trans>Sell</Trans>)}
        </div>
      ),
    },
    {
      ...header(<Trans>Price</Trans>, "price"),
      id: "price",
      cell: (row) => <div>{row.price}</div>,
    },
    {
      ...header(<Trans context="order-quantity">Size</Trans>, "size"),
      id: "size",
      cell: (row) => (
        <div className="text-muted-foreground">
          {row.size}
          <span className="text-muted-foreground/70 ml-1">{row.baseLabel}</span>
        </div>
      ),
    },
    {
      ...header(<Trans>Trade Value</Trans>, "tradeValue"),
      id: "tradeValue",
      cell: (row) =>
        masks(row.tradeValue) ? (
          maskedCell()
        ) : (
          <div>
            {row.tradeValue}
            <span className="text-muted-foreground ml-1">{row.quoteLabel}</span>
          </div>
        ),
    },
    {
      ...header(<Trans>Fee</Trans>, "fee"),
      id: "fee",
      cell: (row) =>
        masks(row.fee) ? (
          maskedCell()
        ) : (
          <div className="text-muted-foreground">
            {row.fee}
            <span className="text-muted-foreground/70 ml-1">{row.feeLabel}</span>
          </div>
        ),
    },
    {
      ...header(<ClosedPnlHeaderTip />, "closedPnl"),
      id: "closedPnl",
      cell: (row) =>
        masks(row.closedPnl) ? (
          maskedCell()
        ) : (
          <div
            className={cn(
              row.closedPnl === MISSING_ACCOUNT_ACTIVITY_VALUE
                ? "text-muted-foreground"
                : row.pnlIsNegative
                  ? "text-short"
                  : "text-long",
            )}
          >
            {row.closedPnl}
            {row.closedPnl === MISSING_ACCOUNT_ACTIVITY_VALUE ? null : (
              <span className="text-muted-foreground ml-1">
                <Trans>USDC</Trans>
              </span>
            )}
          </div>
        ),
    },
  ];
};

interface TwapFillsViewProps {
  /** 已筛选的可见行（`buildTwapActivityRows` → `projectAccountTwap`）。 */
  readonly rows: ReadonlyArray<TwapFillRow>;
  readonly isLoading: boolean;
  /** 有记录但全被筛掉时的反馈（清除筛选入口）；缺省印空态。 */
  readonly filteredEmpty?: ReactNode;
  /** 有效排序（会话内选择 ?? 官方表默认 Time 降序）。 */
  readonly ordering: AccountActivityOrdering;
  /** 点列头（同列升 ↔ 降、换列从升序起，由宿主算下一份排序）。 */
  readonly onOrderingChange: (column: string) => void;
}

export function TwapFillsView({
  rows,
  isLoading,
  filteredEmpty,
  ordering,
  onOrderingChange,
}: TwapFillsViewProps): JSX.Element {
  const sortedRows = sortTwapFillRows(rows, ordering);
  const maskBalances = useMaskBalances();
  if (rows.length === 0 && isLoading) return <PanelLoading testId="twap-fill-loading" />;
  return (
    <div data-testid="twap-fill-table">
      <AccountActivityTable<FillRowVM>
        data={[...sortedRows]}
        columns={buildColumns(
          (label, column) => sortableTableHeader(label, column, ordering, onOrderingChange),
          maskBalances,
        )}
        getRowKey={(row) => row.key}
        emptyState={
          filteredEmpty ?? (
            <AccountActivityEmptyRows testId="twap-fill-empty">
              <Trans>No trades yet</Trans>
            </AccountActivityEmptyRows>
          )
        }
        containerClassName="overflow-x-visible"
        className="min-w-[940px]"
      />
    </div>
  );
}
