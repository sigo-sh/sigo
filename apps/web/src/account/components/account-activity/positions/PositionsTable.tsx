/**
 * PositionsTable —— 持仓表体（两种视角共用）：加载态 / 表体 / 空态（官方：无持仓也出表头，空态在表头下；
 * 宿主给了「筛到零行」的空态就用它替代 `No open positions`）。
 *
 * 列定义与单元格在 `PositionsView`、行序在 `sortPositionRows`；本文件只认行的公共形状
 * {@link PositionsTableRow}。
 */
import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { VisiblePosition } from "@sigla/perps";
import type { DataTableRowProps } from "@sigla/uikit";

import { AccountActivityTable, type AccountActivityColumn } from "../AccountActivityTable";
import { AccountActivityEmptyRows } from "../panel/AccountActivityEmptyRows";
import {
  AccountActivityReadNotice,
  type AccountTableRead,
} from "../panel/AccountActivityReadNotice";
import { PanelLoading } from "../PanelLoading";

/**
 * 表体与排序只认的行形状（持仓行视图模型的公共部分）：持仓 + 市场 + 所属 DEX 账户切片
 * （HIP-3 行的保证金视图对着自己 DEX 算，SIGLA-1076）。
 */
export type PositionsTableRow = VisiblePosition;

function positionRowProps(row: PositionsTableRow): DataTableRowProps & {
  readonly "data-position-coin": string;
} {
  return { "data-position-coin": row.position.coin };
}

export function PositionsTable<R extends PositionsTableRow>({
  rows,
  columns,
  read,
  filteredEmpty,
  // 「账户真没有持仓」时的空态文案覆盖（区别于 filteredEmpty 的筛完零命中）；缺省官方交易页文案。
  emptyText,
  // 只读视角少 Close All / TP·SL 两列，按自身列给更窄的最小宽度（vault 详情 1136px 容器不横滚，
  // SIGLA-1308）；交易页（带操作列）维持 1280（`min-w-320`）不变。
  tableClassName = "min-w-320",
  cardToolbarActions,
}: {
  readonly rows: R[];
  readonly columns: AccountActivityColumn<R>[];
  /** 读状态（`@sigla/portfolio` 归约）：loading → 骨架；error → 表头下失败态 + Retry；degraded → 旧行 + 提示。 */
  readonly read: AccountTableRead;
  readonly filteredEmpty: ReactNode;
  readonly emptyText?: ReactNode;
  readonly tableClassName?: string;
  /** 卡片态工具条里的批量动作（Close All）。 */
  readonly cardToolbarActions?: ReactNode;
}): JSX.Element {
  if (read.kind === "loading") return <PanelLoading testId="positions-loading" />;
  // 读失败（无快照）不能说成「没有持仓」：金融账户「没有」与「读不到」语义完全不同。
  const failed = read.kind === "error";
  return (
    <>
      {read.kind === "degraded" && (
        <AccountActivityReadNotice
          read={read}
          title={<Trans>Positions may be out of date</Trans>}
          testId="positions-degraded"
        />
      )}
      <AccountActivityTable<R>
        data={failed ? [] : rows}
        columns={columns}
        getRowKey={(r) => r.position.coin}
        cardToolbarActions={cardToolbarActions}
        getRowProps={positionRowProps}
        // 官方：无持仓也出表头，空态在表头下。
        emptyState={
          failed ? (
            <AccountActivityReadNotice
              read={read}
              title={<Trans>Positions unavailable</Trans>}
              testId="positions-error"
            />
          ) : (
            (filteredEmpty ?? (
              <AccountActivityEmptyRows testId="positions-empty">
                {emptyText ?? <Trans>No open positions</Trans>}
              </AccountActivityEmptyRows>
            ))
          )
        }
        // overflow-x-visible：中和 uikit DataTable 默认 overflow-x-auto，让 sticky 表头冒泡到外层滚动容器固定。
        containerClassName="overflow-x-visible"
        className={tableClassName}
      />
    </>
  );
}
