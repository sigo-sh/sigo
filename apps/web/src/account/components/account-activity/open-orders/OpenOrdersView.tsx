/**
 * OpenOrdersView — 账户挂单表：永续 / 现货 / outcome 同一张表（对齐官方 HL：单一表格，靠 Type
 * 筛选区分，见 `docs/spikes/hl-account-panel-columns/FINDINGS.md`「Open Orders」）。
 *
 * 列：Time / Type / Market / Direction / Size / Original Size / Order Value / Price /
 *     Reduce Only / Trigger Conditions / TP/SL + 每行 Cancel。
 * - 行是 `@sigla/portfolio` 的 `AccountOpenOrderRow`：筛选与排序由共享头（AccountActivityView）
 *   投影后下传，本表按到达顺序渲染；每类行的逐格取值见 `perpOpenOrderCells`（perps）与
 *   `openOrderCells`（spot / outcome）。
 * - 前 8 列可排，排序键即列 id；Reduce Only / Trigger Conditions / TP/SL / Cancel 不可排。
 * - Cancel All 由调用方经 `cancelAllHeader` 注入末列表头（稿：同 Positions 的 Close All）。
 * - `ReadOnlyOpenOrdersView`（第三方地址视角）：同列同格式，去掉切市场 / 改单铅笔 / Cancel 列；
 *   TP/SL「View」是只读弹窗，保留。
 *
 * 落 apps/web 壳（ADR-0049 issue 04）：消费各 context `.` 门发布的语义撤单 action 与 entity，
 * 加上壳本地 useModifyOrder（toast 绑定）。
 */
import { useState, type JSX, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { useTradingWriteEntryAction } from "@sigla/account";
import { useCancelOutcomeOrderActions } from "@sigla/outcome";
import { useCancelOrderActions, type Order, type PerpMarket } from "@sigla/perps";
import { selectPerpMarket } from "@sigla/perps/shell";
import type { AccountActivityOrdering, AccountOpenOrderRow } from "@sigla/portfolio";
import { orderDmCardOf, shareDmCard } from "@sigla/social/shell";
import { useCancelSpotOrderActions, type SpotMarket, type SpotOpenOrder } from "@sigla/spot";
import { selectSpotMarket } from "@sigla/spot/shell";
import type { DataTableProps } from "@sigla/uikit";

import { useCancelOrderFeedback } from "@/account/components/account-activity/cancelModifyFeedback";

import {
  AccountActivityTable,
  type AccountActivityColumn,
  type AccountActivityColumnHeader,
} from "../AccountActivityTable";
import { sortableTableHeader } from "../buildSortableTableHeader";
import { AccountActivityEmptyRows } from "../panel/AccountActivityEmptyRows";
import {
  AccountActivityReadNotice,
  type AccountTableRead,
} from "../panel/AccountActivityReadNotice";
import { AttachedTpslDialog } from "./AttachedTpslCell";
import {
  outcomeOpenOrderCells,
  spotOpenOrderCells,
  type OpenOrderCells,
  type OpenOrderColumnId,
  type SpotOrderModifyActions,
} from "./openOrderCells";
import { perpOpenOrderCells, type EditField, type PerpOrderRowActions } from "./perpOpenOrderCells";
import { useModifyOrder } from "./useModifyOrder";
import { useModifySpotOrder } from "./useModifySpotOrder";

type DataTableRowProps = ReturnType<NonNullable<DataTableProps<OpenOrderTableRow>["getRowProps"]>>;

type PerpOpenOrderRow = Extract<AccountOpenOrderRow, { type: "perps" }>;

/** 表格行：身份 + 已按行类型取好的 12 格。 */
interface OpenOrderTableRow {
  readonly key: string;
  readonly oid: number;
  readonly cells: OpenOrderCells;
}

/** 按行类型取格；`onViewAttachedTpsl` 打开该行附带 TP/SL 的只读详情（只有 perps 行用得上）。 */
type OpenOrderCellsFor = (
  row: AccountOpenOrderRow,
  onViewAttachedTpsl: () => void,
) => OpenOrderCells;

function orderRowProps(
  row: OpenOrderTableRow,
): DataTableRowProps & { readonly "data-order-oid": number } {
  return { "data-order-oid": row.oid };
}

/** 卡片折叠态露出的三个关键字段（官方 Open Orders：Market / Type / Size）。 */
const CARD_SUMMARY_COLUMNS: ReadonlySet<OpenOrderColumnId> = new Set<OpenOrderColumnId>([
  "market",
  "type",
  "size",
]);

/** 按列取格：`<td>` 外壳与 testid 统一在这里给，三类行同一套。 */
function openOrderColumn(
  id: OpenOrderColumnId,
  header: AccountActivityColumnHeader,
  testId?: string,
): AccountActivityColumn<OpenOrderTableRow> {
  return {
    ...header,
    cardSummary: CARD_SUMMARY_COLUMNS.has(id),
    id,
    cell: (row) => row.cells[id],
    cellProps: () => ({ "data-testid": testId }),
  };
}

/**
 * 合表列定义（官方列序）。可排序列的排序键即列 id（与 `sortOpenOrderRows` 同名），不按下标映射；
 * `cancelHeader` 缺省 = 只读视角，不出 Cancel 列。
 */
function openOrderColumns(
  cancelHeader: ReactNode | undefined,
  ordering: AccountActivityOrdering | null,
  onOrderingChange: (column: string) => void,
): AccountActivityColumn<OpenOrderTableRow>[] {
  const sortable = (id: OpenOrderColumnId, label: ReactNode, testId: string) =>
    openOrderColumn(id, sortableTableHeader(label, id, ordering, onOrderingChange), testId);
  const plain = (id: OpenOrderColumnId, title: ReactNode, testId?: string) =>
    openOrderColumn(id, { header: title }, testId);
  return [
    sortable("time", <Trans>Time</Trans>, "order-time"),
    sortable("type", <Trans>Type</Trans>, "order-type"),
    sortable("market", <Trans>Market</Trans>, "order-coin"),
    sortable("direction", <Trans>Direction</Trans>, "order-side"),
    sortable("size", <Trans context="order-quantity">Size</Trans>, "order-sz"),
    sortable("originalSize", <Trans>Original Size</Trans>, "order-orig-sz"),
    sortable("orderValue", <Trans>Order Value</Trans>, "order-value"),
    sortable("price", <Trans>Price</Trans>, "order-px"),
    plain("reduceOnly", <Trans>Reduce Only</Trans>, "order-reduce"),
    plain("triggerConditions", <Trans>Trigger Conditions</Trans>, "order-trigger"),
    plain("tpsl", <Trans>TP/SL</Trans>, "order-tpsl"),
    // 列头是账户级 Cancel All：卡片里不能当标签复制到每张单卡，标签留空、批量动作走工具条。
    ...(cancelHeader === undefined
      ? []
      : [openOrderColumn("cancel", { header: cancelHeader, mobileHeader: "" })]),
  ];
}

interface OpenOrdersTableProps {
  readonly rows: ReadonlyArray<AccountOpenOrderRow>;
  /** 读状态（`@sigla/portfolio` 归约）：error → 表头下失败态 + Retry；degraded → 旧行 + 提示。loading 由上层给骨架。 */
  readonly read: AccountTableRead;
  /** 表头高亮的排序（null = 无高亮）；行序已由共享头按它排好。 */
  readonly ordering: AccountActivityOrdering | null;
  /** 点列头（同列升 ↔ 降、换列从升序起，由宿主算下一份排序）。 */
  readonly onOrderingChange: (column: string) => void;
}

/** 两种视角共用的表体：12 格按列取（只读视角无 Cancel 列），TP/SL 只读查看弹窗在这里挂。 */
function OpenOrdersTable({
  rows,
  read,
  cellsFor,
  cancelHeader,
  ordering,
  onOrderingChange,
}: {
  readonly rows: ReadonlyArray<AccountOpenOrderRow>;
  readonly read: AccountTableRead;
  readonly cellsFor: OpenOrderCellsFor;
  readonly cancelHeader?: ReactNode;
  readonly ordering: AccountActivityOrdering | null;
  readonly onOrderingChange: (column: string) => void;
}): JSX.Element {
  const [viewedAttachedTpslOid, updateViewedAttachedTpslOid] = useState<number | null>(null);

  const failed = read.kind === "error";
  const tableRows = (failed ? [] : rows).map((row): OpenOrderTableRow => ({
    key: `${row.type}:${String(row.order.oid)}`,
    oid: row.order.oid,
    cells: cellsFor(row, () => updateViewedAttachedTpslOid(row.order.oid)),
  }));
  const viewedAttachedTpslRow = rows.find(
    (row): row is PerpOpenOrderRow =>
      row.type === "perps" && row.order.oid === viewedAttachedTpslOid,
  );

  return (
    <div data-testid="orders-table">
      {read.kind === "degraded" && (
        <AccountActivityReadNotice
          read={read}
          title={<Trans>Open orders may be out of date</Trans>}
          testId="orders-degraded"
        />
      )}
      <AccountActivityTable<OpenOrderTableRow>
        data={tableRows}
        columns={openOrderColumns(cancelHeader, ordering, onOrderingChange)}
        emptyState={
          failed ? (
            <AccountActivityReadNotice
              read={read}
              title={<Trans>Open orders unavailable</Trans>}
              testId="orders-error"
            />
          ) : (
            <AccountActivityEmptyRows testId="orders-empty">
              <Trans>No open orders yet</Trans>
            </AccountActivityEmptyRows>
          )
        }
        getRowKey={(row) => row.key}
        cardToolbarActions={cancelHeader}
        getRowProps={orderRowProps}
        // overflow-x-visible：中和 uikit Table 默认 overflow-x-auto，让 sticky 表头冒泡到外层滚动容器固定。
        containerClassName="overflow-x-visible"
        headerRowClassName="bg-card"
        // 只读视角无 Cancel 列，按自身列算的最小宽度（vault 详情 1136px 容器不横滚，SIGLA-1308）；
        // 交易页（带 Cancel 列）维持 1270 不变。
        className={cancelHeader === undefined ? "min-w-[1100px]" : "min-w-[1270px]"}
      />
      <AttachedTpslDialog
        order={viewedAttachedTpslRow?.order}
        market={viewedAttachedTpslRow?.market}
        onClose={() => updateViewedAttachedTpslOid(null)}
      />
    </div>
  );
}

/** 只读视角的取格：三类行都不带写入口。 */
function readOnlyOpenOrderCells(
  row: AccountOpenOrderRow,
  onViewAttachedTpsl: () => void,
): OpenOrderCells {
  switch (row.type) {
    case "perps":
      return perpOpenOrderCells({ order: row.order, market: row.market, onViewAttachedTpsl });
    case "spot":
      return spotOpenOrderCells(row, undefined);
    case "outcomes":
      return outcomeOpenOrderCells(row, undefined);
  }
}

/** 第三方地址视角的挂单表：无切市场 / 改单 / 撤单入口。 */
export function ReadOnlyOpenOrdersView({
  rows,
  read,
  ordering,
  onOrderingChange,
}: OpenOrdersTableProps): JSX.Element {
  return (
    <OpenOrdersTable
      rows={rows}
      read={read}
      cellsFor={readOnlyOpenOrderCells}
      ordering={ordering}
      onOrderingChange={onOrderingChange}
    />
  );
}

interface OpenOrdersViewProps extends OpenOrdersTableProps {
  /** 末列表头的账户级 Cancel All 入口（稿位置）；不传则末列表头留空。 */
  readonly cancelAllHeader?: ReactNode;
}

export function OpenOrdersView({
  rows,
  read,
  ordering,
  onOrderingChange,
  cancelAllHeader,
}: OpenOrdersViewProps): JSX.Element {
  const entryAction = useTradingWriteEntryAction();
  const { submitCancelOrder } = useCancelOrderFeedback();
  const modify = useModifyOrder();
  const modifySpot = useModifySpotOrder();
  // 表级单一编辑态：哪一行（oid）的哪个字段（field）正在 inline 编辑（perps / spot 行可改单，共用一个编辑态）。
  const [editing, setEditing] = useState<{
    readonly oid: number;
    readonly field: EditField;
  } | null>(null);

  const pendingModifyOid = modify.pendingOid;
  // 逐行撤单动作：三个市场各一次取门、按行现折（ADR-0108）。壳不再自己拼 canAttempt × pending。
  const cancelPerpOrderFor = useCancelOrderActions();
  const cancelSpotOrderFor = useCancelSpotOrderActions();
  const cancelOutcomeOrderFor = useCancelOutcomeOrderActions();

  const perpRowActions = (order: Order, market: PerpMarket): PerpOrderRowActions => {
    const cancelAction = cancelPerpOrderFor({ market, oid: order.oid });
    return {
      cancelDisabled: cancelAction.disabled,
      cancelPending: cancelAction.isPending,
      onCancel: () => {
        void submitCancelOrder(cancelAction);
      },
      editingField: editing?.oid === order.oid ? editing.field : null,
      // 未确认（unknown 未收敛）与在飞同样锁住这一行的铅笔：那笔可能已经生效，
      // 再改一次就是把同一改动打第二遍（SIGLA-514）。
      modifyPending: pendingModifyOid === order.oid || modify.isAwaitingConfirmation(order.oid),
      onEdit: (field) => {
        void entryAction.run().then((outcome) => {
          if (outcome.ran) setEditing({ oid: order.oid, field });
        });
      },
      onSubmitEdit: (field, rawInput) => {
        modify.submit({ market, order, field, rawInput }, () => setEditing(null));
      },
      onCancelEdit: () => setEditing(null),
      onSelectMarket: () => selectPerpMarket(market.coin),
    };
  };

  const spotRowModify = (order: SpotOpenOrder, market: SpotMarket): SpotOrderModifyActions => ({
    editable: modifySpot.canModify(order),
    editingField: editing?.oid === order.oid ? editing.field : null,
    // 在飞与未确认（unknown 未收敛）同样锁住这一行（见 perpRowActions）。
    modifyPending:
      modifySpot.pendingOid === order.oid || modifySpot.isAwaitingConfirmation(order.oid),
    onEdit: (field) => {
      void entryAction.run().then((outcome) => {
        if (outcome.ran) setEditing({ oid: order.oid, field });
      });
    },
    onSubmitEdit: (field, rawInput) => {
      modifySpot.submit({ market, order, field, rawInput }, () => setEditing(null));
    },
    onCancelEdit: () => setEditing(null),
  });

  const cellsFor: OpenOrderCellsFor = (row, onViewAttachedTpsl) => {
    switch (row.type) {
      case "perps":
        return perpOpenOrderCells({
          order: row.order,
          market: row.market,
          actions: perpRowActions(row.order, row.market),
          onViewAttachedTpsl,
          onShare: () => {
            shareDmCard(
              orderDmCardOf({
                oid: row.order.oid,
                coin: row.order.coin,
                displayName: row.market.displayName,
                isBuy: row.order.isBuy,
                directionLabel: row.order.directionLabel,
                orderType: row.order.orderType,
                isChaseLeg: row.order.isChaseLeg,
                size: row.order.size.toFixed(),
                originalSize: row.order.originalSize.toFixed(),
                limitPrice: row.order.hasLimitPrice ? row.order.limitPrice.toFixed() : null,
                triggerPrice: row.order.isTrigger ? row.order.triggerPrice.toFixed() : null,
                isTrigger: row.order.isTrigger,
                isTrailingStop: row.order.isTrailingStop,
                reduceOnly: row.order.reduceOnly,
                closesEntirePosition: row.order.closesEntirePosition,
                now: new Date().toISOString(),
              }),
            );
          },
        });
      case "spot":
        return spotOpenOrderCells(
          row,
          cancelSpotOrderFor({ oid: row.order.oid, market: row.market }),
          spotRowModify(row.order, row.market),
          selectSpotMarket,
        );
      case "outcomes":
        return outcomeOpenOrderCells(
          row,
          cancelOutcomeOrderFor({
            oid: row.order.oid,
            market: row.market,
            outcomeSide: row.outcomeSide,
          }),
        );
    }
  };

  return (
    <OpenOrdersTable
      rows={rows}
      read={read}
      cellsFor={cellsFor}
      cancelHeader={cancelAllHeader ?? <span className="block" />}
      ordering={ordering}
      onOrderingChange={onOrderingChange}
    />
  );
}
