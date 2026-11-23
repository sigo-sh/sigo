/**
 * 统一账户下 spot/perp TWAP 历史表。列序对齐官方：… | Total Runtime | Trigger Price | Max/Min Price |
 * Reduce Only | Randomize | Status。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { AccountActivityOrdering, AccountActivitySortColumns } from "@sigla/portfolio";
import { sortTwapHistoryRows } from "@sigla/portfolio/shell";
import { cn } from "@sigla/uikit/lib/utils";

import { LocalDateTime } from "@/platform/i18n/LocalDateTime";

import {
  AccountActivityTable,
  type AccountActivityColumn,
  type AccountActivityColumnHeader,
} from "../../AccountActivityTable";
import { sortableTableHeader } from "../../buildSortableTableHeader";
import { AccountActivityEmptyRows } from "../../panel/AccountActivityEmptyRows";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../../panel/accountActivityTableFormatting";
import { PanelLoading } from "../../PanelLoading";
import type { TwapHistoryRow } from "./twapActivityRows";

type HistoryRowVM = TwapHistoryRow;

type HistoryHeader = (
  label: ReactNode,
  column: AccountActivitySortColumns["twapHistory"][number],
) => AccountActivityColumnHeader;

/** 官方 History 各列均可排。 */
const buildColumns = (header: HistoryHeader): AccountActivityColumn<HistoryRowVM>[] => [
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
    cell: (row) => (
      <div className={cn("font-semibold", row.isBuy ? "text-long" : "text-short")}>
        {row.marketName}
      </div>
    ),
  },
  {
    ...header(<Trans>Total Size</Trans>, "totalSize"),
    id: "totalSize",
    cell: (row) => (
      <div className={row.isBuy ? "text-long" : "text-short"}>
        {row.size}
        <span className="text-muted-foreground/70 ml-1">{row.baseLabel}</span>
      </div>
    ),
  },
  {
    ...header(<Trans>Executed Size</Trans>, "executedSize"),
    id: "executedSize",
    cell: (row) => (
      <div>
        {row.executedSize === MISSING_ACCOUNT_ACTIVITY_VALUE ? (
          MISSING_ACCOUNT_ACTIVITY_VALUE
        ) : (
          <>
            {row.executedSize}
            <span className="text-muted-foreground/70 ml-1">{row.baseLabel}</span>
          </>
        )}
      </div>
    ),
  },
  {
    ...header(<Trans>Average Price</Trans>, "averagePrice"),
    id: "averagePrice",
    cell: (row) => <div>{row.averagePrice}</div>,
  },
  {
    ...header(<Trans>Total Runtime</Trans>, "totalRuntime"),
    id: "totalRuntime",
    cellProps: () => ({ "data-testid": "twap-hist-runtime" }),
    cell: (row) => <div className="text-muted-foreground">{row.totalRuntime}</div>,
  },
  {
    ...header(<Trans>Trigger Price</Trans>, "triggerPrice"),
    id: "triggerPrice",
    cellProps: () => ({ "data-testid": "twap-hist-trigger" }),
    cell: (row) => <div>{row.triggerPrice}</div>,
  },
  {
    ...header(<Trans>Max/Min Price</Trans>, "maxMinPrice"),
    id: "maxMinPrice",
    cellProps: () => ({ "data-testid": "twap-hist-max-min" }),
    cell: (row) => <div>{row.maxMinPrice}</div>,
  },
  {
    ...header(<Trans>Reduce Only</Trans>, "reduceOnly"),
    id: "reduceOnly",
    cell: (row) => (
      <div className="text-muted-foreground">
        {row.reduceOnly ? <Trans>Yes</Trans> : <Trans>No</Trans>}
      </div>
    ),
  },
  {
    ...header(<Trans>Randomize</Trans>, "randomize"),
    id: "randomize",
    cell: (row) => (
      <div className="text-muted-foreground">
        {row.randomize ? <Trans>Yes</Trans> : <Trans>No</Trans>}
      </div>
    ),
  },
  {
    ...header(<Trans>Status</Trans>, "status"),
    id: "status",
    cell: (row) => (
      <div
        className={cn(
          row.status === "error"
            ? "text-short"
            : row.status === "terminated"
              ? "text-muted-foreground"
              : "text-foreground",
        )}
        title={row.errorDescription}
      >
        {row.statusLabel}
      </div>
    ),
  },
];

interface TwapHistoryViewProps {
  /** 已筛选的可见行（`buildTwapActivityRows` → `projectAccountTwap`）。 */
  readonly rows: ReadonlyArray<TwapHistoryRow>;
  readonly isLoading: boolean;
  /** 有记录但全被筛掉时的反馈（清除筛选入口）；缺省印空态。 */
  readonly filteredEmpty?: ReactNode;
  /** 有效排序（会话内选择 ?? 官方表默认 Time 降序）。 */
  readonly ordering: AccountActivityOrdering;
  /** 点列头（同列升 ↔ 降、换列从升序起，由宿主算下一份排序）。 */
  readonly onOrderingChange: (column: string) => void;
  /** 第三方地址视角：列同交互视角，给更窄的最小宽度（vault 详情 1136px 容器不横滚，SIGLA-1308）。 */
  readonly readOnly?: boolean;
}

export function TwapHistoryView({
  rows,
  isLoading,
  filteredEmpty,
  ordering,
  onOrderingChange,
  readOnly = false,
}: TwapHistoryViewProps): JSX.Element {
  const sortedRows = sortTwapHistoryRows(rows, ordering);
  if (rows.length === 0 && isLoading) return <PanelLoading testId="twap-hist-loading" />;
  return (
    <div data-testid="twap-hist-table">
      <AccountActivityTable<HistoryRowVM>
        data={[...sortedRows]}
        columns={buildColumns((label, column) =>
          sortableTableHeader(label, column, ordering, onOrderingChange),
        )}
        getRowKey={(row) => row.key}
        emptyState={
          filteredEmpty ?? (
            <AccountActivityEmptyRows testId="twap-hist-empty">
              <Trans>No TWAPs Yet</Trans>
            </AccountActivityEmptyRows>
          )
        }
        containerClassName="overflow-x-visible"
        // 同 Order History：放开换行让列宽自适应容器，不靠猜 px floor；行高 / 行距同时放开
        // （`uikit` 表体行的固定 `h-12` + `leading-1` 配 nowrap 单行用，换行成两行会被固定行高
        // 裁掉、行距挤到糊在一起，SIGLA-1308）。
        className={
          readOnly
            ? "min-w-[1100px] [&_tbody_tr>*]:!h-auto [&_tbody_tr>*]:!py-2 [&_tbody_tr>*]:!leading-normal [&_td]:!whitespace-normal [&_th]:!whitespace-normal"
            : "min-w-[1240px]"
        }
      />
    </div>
  );
}
