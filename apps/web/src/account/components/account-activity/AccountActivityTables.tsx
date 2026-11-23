import { useState, type JSX, type ReactNode } from "react";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";

import type {
  AccountActivityOrdering,
  AccountFillRow,
  AccountFillTableRow,
  AccountFundingRow,
  AccountFundingTableRow,
  AccountHistoricalOrderRow,
  AccountHistoricalOrderTableRow,
  AccountHistoricalOrderTableView,
  AccountOpenOrderRow,
  HistoricalOrderStatus,
} from "@sigla/portfolio";
import {
  orderStatusLabel,
  orderStatusReason,
  presentAccountFillTableRows,
  presentAccountFundingTableRows,
  presentAccountHistoricalOrderTableRows,
} from "@sigla/portfolio/shell";
import { isExplorerTransactionHash } from "@sigla/shared-kernel";
import { maskBalance } from "@sigla/trade-settings";
import { Tooltip } from "@sigla/uikit/ui/tooltip";

import { platformRuntime } from "@/boot/platformRuntime";
import { LocalDateTime } from "@/platform/i18n/LocalDateTime";

import { useMaskBalances } from "../../balance-privacy/useMaskBalances";
import {
  AccountActivityHeaderTip,
  AccountActivityTable,
  ClosedPnlHeaderTip,
  type AccountActivityColumn,
} from "./AccountActivityTable";
import { sortableTableHeader } from "./buildSortableTableHeader";
import { MarketNavigationButton } from "./MarketNavigationButton";
import { AccountCancelAllOrdersButton } from "./open-orders/AccountCancelAllOrdersButton";
import { AttachedTpslCell, AttachedTpslDialog } from "./open-orders/AttachedTpslCell";
import { OpenOrdersView, ReadOnlyOpenOrdersView } from "./open-orders/OpenOrdersView";
import { OrderTypeCell } from "./open-orders/OrderTypeCell";
import { AccountActivityEmptyRows } from "./panel/AccountActivityEmptyRows";
import {
  AccountActivityReadNotice,
  type AccountTableRead,
} from "./panel/AccountActivityReadNotice";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "./panel/accountActivityTableFormatting";
import { AccountActivityFilteredEmpty } from "./panel/AccountActivityWindow";
import {
  isFilteredEmpty,
  type AccountActivityWindowModel,
} from "./panel/accountActivityWindowModel";
import { AccountHistoryPager } from "./panel/AccountHistoryPager";
import { usePagedRows } from "./panel/usePagedRows";
import { useProgressiveRows } from "./panel/useProgressiveRows";
import { PanelLoading } from "./PanelLoading";
import { useSelectActivityMarket } from "./useSelectActivityMarket";

/** 买卖方向着色（Market / Direction / Side 列）。 */
const SIDE_TONE = { buy: "text-long", sell: "text-short" } as const;

/**
 * 内核发布的正负 tone（`useAccount*TableRows` 的 `view`，与 mobile / Portfolio 同源）→ 语义色。
 * `neutral` 由调用方给：Closed PNL 的 0 走 muted，Payment 的 0 保持前景色（稿 tone(0)=foreground）。
 */
function toneClass(tone: "up" | "down" | "neutral", neutral: string): string {
  return tone === "up" ? "text-long" : tone === "down" ? "text-short" : neutral;
}

/** 历史订单状态着色（稿：Filled 前景色、Open 涨色、其余 muted）；与文案吃同一份内核投影。 */
function orderStatusClass(status: HistoricalOrderStatus): string {
  if (status === "Filled" || status === "Partially Filled") return "text-foreground";
  if (status === "Open") return "text-long";
  return "text-muted-foreground";
}

/**
 * Status 单元格：官方主文案；带细分原因的行点状下划线 + hover tooltip（SIGLA-1243，
 * 对齐官方 `hse`，同 `AccountActivityHeaderTip` 的写法）。
 */
function OrderStatusCell({ view }: { view: AccountHistoricalOrderTableView }): ReactNode {
  const { i18n } = useLingui();
  const { status, statusReason: reason } = view;
  const label = orderStatusLabel(status, i18n);
  return reason === null ? (
    label
  ) : (
    <Tooltip content={orderStatusReason(reason, i18n)} side="top" delayDuration={0}>
      <span className="cursor-help underline decoration-dotted underline-offset-2">{label}</span>
    </Tooltip>
  );
}

/**
 * 历史表 Market 格：perps / spot 行是切市场入口（官方同为链接）；outcome 行没有对应的 `/trade/<coin>` 落点
 * 取证结论前保守维持纯文本（SIGLA-1245）。
 */
function HistoryMarketCell({
  row,
  label,
  tone,
}: {
  readonly row: AccountFillRow | AccountHistoricalOrderRow | AccountFundingRow;
  /** 表格 Market 格口径（内核行视图 `view.marketLabel`）。 */
  readonly label: string;
  readonly tone?: "long" | "short" | undefined;
}): JSX.Element {
  const selectActivityMarket = useSelectActivityMarket();
  switch (row.type) {
    case "perps":
      return (
        <MarketNavigationButton
          displayName={label}
          tone={tone}
          onSelect={() => selectActivityMarket(row.market.coin)}
        />
      );
    case "spot":
      return (
        <MarketNavigationButton
          displayName={label}
          tone={tone}
          // displayName 非唯一（撞车）：按 wsCoin 导航，reconciler 再规范成显示名 URL（同 Open Orders）。
          onSelect={() => selectActivityMarket(row.market.wsCoin)}
        />
      );
    case "outcomes":
      return (
        <span
          className={tone === undefined ? undefined : tone === "long" ? "text-long" : "text-short"}
        >
          {label}
        </span>
      );
  }
}

/** 历史单行 key：同 oid 会有多条状态行，须带 status + 时间戳。 */
function historicalOrderRowKey(row: AccountHistoricalOrderRow): string {
  return `${row.type}-${String(row.order.oid)}-${row.order.status}-${String(row.order.statusTimestamp)}`;
}

/** Order Value 格：按内核发布的三态印值（触发市价单 = `Market`，同 Open Orders 表，SIGLA-1118）。 */
function OrderHistoryValue({ view }: { view: AccountHistoricalOrderTableView }): ReactNode {
  const cell = view.orderValue;
  switch (cell.kind) {
    case "value":
      return `${cell.value} ${view.quoteAsset}`;
    case "market":
      return <Trans context="order-type">Market</Trans>;
    case "none":
      return MISSING_ACCOUNT_ACTIVITY_VALUE;
  }
}

/**
 * 历史表无数据时表头下的空态（官方：空表照常出表头）：筛完零命中给清除入口，账户真没有就印
 * 该表的空态文案（两者区分见 `isFilteredEmpty`）。
 */
function historyEmptyState(
  windowModel: AccountActivityWindowModel,
  testIdPrefix: string,
  emptyText: ReactNode,
): ReactNode {
  return isFilteredEmpty(windowModel) ? (
    <AccountActivityFilteredEmpty model={windowModel} testId={`${testIdPrefix}-filtered-empty`} />
  ) : (
    <AccountActivityEmptyRows testId={`${testIdPrefix}-empty`}>
      {emptyText}
    </AccountActivityEmptyRows>
  );
}

export function AccountOpenOrdersView({
  rows,
  read,
  ordering,
  onOrderingChange,
  readOnly = false,
}: {
  readonly rows: ReadonlyArray<AccountOpenOrderRow>;
  /** 读状态（`@sigla/portfolio` 归约）：见 `AccountActivityReadNotice`。 */
  readonly read: AccountTableRead;
  readonly ordering: AccountActivityOrdering | null;
  readonly onOrderingChange: (column: string) => void;
  /** 第三方地址视角：无 Cancel / Cancel All / 改单 / 切市场入口。 */
  readonly readOnly?: boolean;
}): JSX.Element {
  if (read.kind === "loading" && rows.length === 0) {
    return <PanelLoading testId="orders-loading" />;
  }

  // 永续 / 现货 / outcome 同一张表（对齐官方 HL），行序即上游排好的顺序；无挂单时表头照出、
  // 空态在表头下（表内给），Cancel All 零行置灰。
  if (readOnly)
    return (
      <ReadOnlyOpenOrdersView
        rows={rows}
        read={read}
        ordering={ordering}
        onOrderingChange={onOrderingChange}
      />
    );
  // 稿把 Cancel All 放在挂单表末列表头（同 Positions 的 Close All）；它撤的是本 tab 全部可见行
  // （跨 perps / spot / outcome）。
  return (
    <OpenOrdersView
      rows={rows}
      read={read}
      ordering={ordering}
      onOrderingChange={onOrderingChange}
      cancelAllHeader={
        <AccountCancelAllOrdersButton
          rows={rows}
          disabled={read.kind === "loading" || read.kind === "error"}
        />
      }
    />
  );
}

export function AccountTradeHistoryTable({
  rows,
  read,
  ordering,
  onOrderingChange,
  window: windowModel,
  footer,
  pageSize,
}: {
  readonly rows: ReadonlyArray<AccountFillRow>;
  /** 读状态（`@sigla/portfolio` 归约）：见 `AccountActivityReadNotice`。 */
  readonly read: AccountTableRead;
  readonly ordering: AccountActivityOrdering | null;
  readonly onOrderingChange: (column: string) => void;
  readonly window: AccountActivityWindowModel;
  /** 表格下方的底部链接（`AccountHistoryFooter`）；无数据时不出。 */
  readonly footer?: ReactNode;
  /** 分页页长（Portfolio）；缺省不分页。 */
  readonly pageSize?: number | undefined;
}): JSX.Element {
  const maskBalances = useMaskBalances();
  // 不截断窗口时（vault 详情，HLP 合并后数千行）：分批挂载，滚到表底再追加。
  const { rows: pageRows, pager } = usePagedRows(rows, pageSize);
  const { rows: mountedRows, hasMore, attachSentinel } = useProgressiveRows(pageRows);
  // 单元格文本只给挂载中的行投影（内核行视图，与 CSV 导出同源）。
  const tableRows = presentAccountFillTableRows(mountedRows);
  if (read.kind === "loading") return <PanelLoading testId="fills-loading" />;
  const columns: AccountActivityColumn<AccountFillTableRow>[] = [
    {
      id: "time",
      ...sortableTableHeader(<Trans>Time</Trans>, "time", ordering, onOrderingChange),
      // 官方 Time 单元格链到该成交的 explorer tx；全 0 占位 hash（TWAP 子单等）不可链。
      cell: (row) =>
        isExplorerTransactionHash(row.fill.hash) ? (
          <a
            href={platformRuntime.network.getExplorerTxUrl(row.fill.hash)}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground"
          >
            <LocalDateTime ms={row.fill.timestamp} />
          </a>
        ) : (
          <LocalDateTime ms={row.fill.timestamp} />
        ),
      cellProps: () => ({ className: "text-muted-foreground" }),
    },
    {
      id: "market",
      ...sortableTableHeader(<Trans>Market</Trans>, "market", ordering, onOrderingChange),
      cell: (row) => (
        <HistoryMarketCell
          row={row}
          label={row.view.marketLabel}
          tone={row.side === "buy" ? "long" : "short"}
        />
      ),
    },
    {
      id: "direction",
      ...sortableTableHeader(<Trans>Direction</Trans>, "direction", ordering, onOrderingChange),
      cell: (row) => row.fill.directionLabel,
      cellProps: (row) => ({ className: row.side === "buy" ? "text-long" : "text-short" }),
    },
    {
      id: "price",
      ...sortableTableHeader(<Trans>Price</Trans>, "price", ordering, onOrderingChange),
      cell: (row) => row.view.price,
    },
    {
      id: "size",
      ...sortableTableHeader(
        <Trans context="order-quantity">Size</Trans>,
        "size",
        ordering,
        onOrderingChange,
      ),
      cell: (row) => row.view.size,
    },
    {
      id: "tradeValue",
      ...sortableTableHeader(<Trans>Trade Value</Trans>, "tradeValue", ordering, onOrderingChange),
      cell: (row) => maskBalance(row.view.tradeValue, maskBalances),
    },
    {
      id: "fee",
      ...sortableTableHeader(<Trans>Fee</Trans>, "fee", ordering, onOrderingChange),
      cell: (row) => maskBalance(row.view.fee, maskBalances),
    },
    {
      id: "closedPnl",
      ...sortableTableHeader(<ClosedPnlHeaderTip />, "closedPnl", ordering, onOrderingChange),
      cell: (row) => maskBalance(row.view.closedPnl, maskBalances),
      cellProps: (row) => ({
        // 隐私模式去涨跌色：颜色本身会泄露盈亏方向。
        className: maskBalances
          ? undefined
          : toneClass(row.view.closedPnlTone, "text-muted-foreground"),
      }),
    },
  ];
  return (
    <>
      {read.kind === "degraded" && (
        <AccountActivityReadNotice
          read={read}
          title={<Trans>Trade history may be out of date</Trans>}
          testId="fills-degraded"
        />
      )}
      <AccountActivityTable
        data={read.kind === "error" ? [] : [...tableRows]}
        columns={columns}
        getRowKey={(row) => `${row.type}-${String(row.fill.tid)}`}
        emptyState={
          read.kind === "error" ? (
            <AccountActivityReadNotice
              read={read}
              title={<Trans>Trade history unavailable</Trans>}
              testId="fills-error"
            />
          ) : (
            historyEmptyState(windowModel, "fills", <Trans>No trades yet</Trans>)
          )
        }
        containerClassName="overflow-x-visible"
        className="min-w-[1040px]"
      />
      {hasMore && <div ref={attachSentinel} className="h-px" data-testid="fills-more" />}
      {pager && read.kind !== "error" && <AccountHistoryPager pager={pager} testId="fills-pager" />}
      {rows.length > 0 && read.kind !== "error" && footer}
    </>
  );
}

export function AccountOrderHistoryTable({
  rows,
  read,
  ordering,
  onOrderingChange,
  window: windowModel,
  footer,
  readOnly = false,
  emptyText,
  pageSize,
}: {
  readonly rows: ReadonlyArray<AccountHistoricalOrderRow>;
  /** 读状态（`@sigla/portfolio` 归约）：见 `AccountActivityReadNotice`。 */
  readonly read: AccountTableRead;
  readonly ordering: AccountActivityOrdering | null;
  readonly onOrderingChange: (column: string) => void;
  readonly window: AccountActivityWindowModel;
  /** 表格下方的底部链接（`AccountHistoryFooter`）；无数据时不出。 */
  readonly footer?: ReactNode;
  /** 第三方地址视角：列同交互视角，按自身列给更窄的最小宽度（vault 详情 1136px 容器不横滚，SIGLA-1308）。 */
  readonly readOnly?: boolean;
  /** 账户本来就没有订单历史时的空态文案覆盖（调用方经 `AccountActivityConfig` 注入）；缺省 `No data yet`。 */
  readonly emptyText?: ReactNode;
  /** 分页页长（Portfolio）；缺省不分页。 */
  readonly pageSize?: number | undefined;
}): JSX.Element {
  // 不截断窗口时（vault 详情）可达上万行：分批挂载，滚到表底再追加。
  const { rows: pageRows, pager } = usePagedRows(rows, pageSize);
  const { rows: mountedRows, hasMore, attachSentinel } = useProgressiveRows(pageRows);
  // 单元格文本只给挂载中的行投影（内核行视图）。
  const tableRows = presentAccountHistoricalOrderTableRows(mountedRows);
  // 被查看随单腿的行：同 oid 多状态行，按整行 key 定位，不能只认 oid。
  const [viewedAttachedTpslKey, updateViewedAttachedTpslKey] = useState<string | null>(null);
  const viewedAttachedTpslRow =
    viewedAttachedTpslKey === null
      ? undefined
      : rows.find(
          (row) => row.type === "perps" && historicalOrderRowKey(row) === viewedAttachedTpslKey,
        );
  if (read.kind === "loading") return <PanelLoading testId="ohist-loading" />;
  const columns: AccountActivityColumn<AccountHistoricalOrderTableRow>[] = [
    {
      id: "time",
      ...sortableTableHeader(<Trans>Time</Trans>, "time", ordering, onOrderingChange),
      cell: (row) => <LocalDateTime ms={row.order.statusTimestamp} />,
      cellProps: () => ({ className: "text-muted-foreground" }),
    },
    {
      id: "type",
      ...sortableTableHeader(<Trans>Type</Trans>, "type", ordering, onOrderingChange),
      cell: (row) => <OrderTypeCell orderType={row.order.orderType} />,
    },
    {
      id: "market",
      ...sortableTableHeader(<Trans>Market</Trans>, "market", ordering, onOrderingChange),
      cell: (row) => (
        <HistoryMarketCell
          row={row}
          label={row.view.marketLabel}
          tone={row.side === "buy" ? "long" : "short"}
        />
      ),
    },
    {
      id: "direction",
      ...sortableTableHeader(<Trans>Direction</Trans>, "direction", ordering, onOrderingChange),
      // perps 走仓位语义（Long / Close Short …，官方同文，与 Open Orders 一致）；
      // spot / outcome 没有仓位概念，退到买卖。
      cell: (row) =>
        row.type === "perps" ? (
          row.order.directionLabel
        ) : row.side === "buy" ? (
          <Trans>Buy</Trans>
        ) : (
          <Trans>Sell</Trans>
        ),
      cellProps: (row) => ({ className: row.side === "buy" ? "text-long" : "text-short" }),
    },
    {
      id: "size",
      ...sortableTableHeader(
        <Trans context="order-quantity">Size</Trans>,
        "size",
        ordering,
        onOrderingChange,
      ),
      cell: (row) => row.view.size,
      cellProps: () => ({ "data-testid": "account-ohist-size" }),
    },
    {
      id: "filledSize",
      ...sortableTableHeader(
        <AccountActivityHeaderTip
          label={<Trans>Filled Size</Trans>}
          tip={<Trans>Also includes rejected size for reduce only orders.</Trans>}
        />,
        "filledSize",
        ordering,
        onOrderingChange,
      ),
      cell: (row) => row.view.filledSize,
      cellProps: () => ({ "data-testid": "account-ohist-filled-size" }),
    },
    {
      id: "orderValue",
      ...sortableTableHeader(<Trans>Order Value</Trans>, "orderValue", ordering, onOrderingChange),
      cell: (row) => <OrderHistoryValue view={row.view} />,
      cellProps: () => ({ "data-testid": "account-ohist-value" }),
    },
    {
      id: "price",
      ...sortableTableHeader(<Trans>Price</Trans>, "price", ordering, onOrderingChange),
      cell: (row) => row.view.price,
    },
    {
      id: "reduceOnly",
      header: <Trans>Reduce Only</Trans>,
      cell: (row) => {
        const value = row.view.reduceOnly;
        return value === null ? (
          MISSING_ACCOUNT_ACTIVITY_VALUE
        ) : value ? (
          <Trans>Yes</Trans>
        ) : (
          <Trans>No</Trans>
        );
      },
      cellProps: () => ({ "data-testid": "account-ohist-reduce-only" }),
    },
    {
      id: "triggerConditions",
      header: <Trans>Trigger Conditions</Trans>,
      // 三类都直出 wire 值（非触发单 HL 回 "N/A"，官方原样印）。
      cell: (row) => row.order.triggerCondition,
      cellProps: () => ({ "data-testid": "account-ohist-trigger" }),
    },
    {
      id: "tpsl",
      header: <Trans>TP/SL</Trans>,
      // children 只出现在 perps 历史单；spot / outcome 与无随单腿的行恒 `--`（同 Open Orders）。
      cell: (row) =>
        row.type === "perps" ? (
          <AttachedTpslCell
            order={row.order}
            onView={() => updateViewedAttachedTpslKey(historicalOrderRowKey(row))}
          />
        ) : (
          MISSING_ACCOUNT_ACTIVITY_VALUE
        ),
    },
    {
      id: "status",
      ...sortableTableHeader(<Trans>Status</Trans>, "status", ordering, onOrderingChange),
      cell: (row) => <OrderStatusCell view={row.view} />,
      cellProps: (row) => ({
        "data-testid": "ohist-status",
        className: orderStatusClass(row.view.status),
      }),
    },
    {
      id: "orderId",
      ...sortableTableHeader(<Trans>Order ID</Trans>, "orderId", ordering, onOrderingChange),
      cell: (row) => row.order.oid,
      cellProps: () => ({ className: "text-muted-foreground" }),
    },
  ];
  return (
    <>
      {read.kind === "degraded" && (
        <AccountActivityReadNotice
          read={read}
          title={<Trans>Order history may be out of date</Trans>}
          testId="ohist-degraded"
        />
      )}
      <AccountActivityTable
        data={read.kind === "error" ? [] : [...tableRows]}
        columns={columns}
        getRowKey={historicalOrderRowKey}
        emptyState={
          read.kind === "error" ? (
            <AccountActivityReadNotice
              read={read}
              title={<Trans>Order history unavailable</Trans>}
              testId="ohist-error"
            />
          ) : (
            historyEmptyState(windowModel, "ohist", emptyText ?? <Trans>No data yet</Trans>)
          )
        }
        containerClassName="overflow-x-visible"
        // 只读视角 13 列同交互视角一字不改，nowrap 下自然内容宽已超容器：放开换行让列宽真正
        // 自适应容器（AC「列宽自适应容器」），不是靠猜一个够窄的 px floor 顶住。行高 / 行距同时
        // 放开（`uikit` 表体行的固定 `h-12` + `leading-1` 配 nowrap 单行用，换行成两行会被固定行高
        // 裁掉、行距挤到糊在一起）。
        className={
          readOnly
            ? "min-w-[1100px] [&_tbody_tr>*]:!h-auto [&_tbody_tr>*]:!py-2 [&_tbody_tr>*]:!leading-normal [&_td]:!whitespace-normal [&_th]:!whitespace-normal"
            : "min-w-[1250px]"
        }
      />
      <AttachedTpslDialog
        order={viewedAttachedTpslRow?.type === "perps" ? viewedAttachedTpslRow.order : undefined}
        market={viewedAttachedTpslRow?.type === "perps" ? viewedAttachedTpslRow.market : undefined}
        onClose={() => updateViewedAttachedTpslKey(null)}
      />
      {hasMore && <div ref={attachSentinel} className="h-px" data-testid="ohist-more" />}
      {pager && read.kind !== "error" && <AccountHistoryPager pager={pager} testId="ohist-pager" />}
      {rows.length > 0 && read.kind !== "error" && footer}
    </>
  );
}

export function AccountFundingHistoryTable({
  rows,
  read,
  ordering,
  onOrderingChange,
  window: windowModel,
  footer,
  emptyText,
  pageSize,
}: {
  readonly rows: ReadonlyArray<AccountFundingRow>;
  /** 读状态（`@sigla/portfolio` 归约）：见 `AccountActivityReadNotice`。 */
  readonly read: AccountTableRead;
  readonly ordering: AccountActivityOrdering | null;
  readonly onOrderingChange: (column: string) => void;
  readonly window: AccountActivityWindowModel;
  /** 表格下方的底部链接（`AccountHistoryFooter`）；无数据时不出。 */
  readonly footer?: ReactNode;
  /** 账户本来就没有资金费记录时的空态文案覆盖（调用方经 `AccountActivityConfig` 注入）；缺省 `No data yet`。 */
  readonly emptyText?: ReactNode;
  /** 分页页长（Portfolio）；缺省不分页。 */
  readonly pageSize?: number | undefined;
}): JSX.Element {
  const maskBalances = useMaskBalances();
  // 同上：vault 详情不截断，分批挂载。
  const { rows: pageRows, pager } = usePagedRows(rows, pageSize);
  const { rows: mountedRows, hasMore, attachSentinel } = useProgressiveRows(pageRows);
  // 单元格文本只给挂载中的行投影（内核行视图，与 CSV 导出同源）。
  const tableRows = presentAccountFundingTableRows(mountedRows);
  if (read.kind === "loading") return <PanelLoading testId="funding-loading" />;
  const columns: AccountActivityColumn<AccountFundingTableRow>[] = [
    {
      id: "time",
      ...sortableTableHeader(<Trans>Time</Trans>, "time", ordering, onOrderingChange),
      cell: (row) => <LocalDateTime ms={row.event.time} />,
      cellProps: () => ({ className: "text-muted-foreground" }),
    },
    {
      id: "market",
      ...sortableTableHeader(<Trans>Market</Trans>, "market", ordering, onOrderingChange),
      cell: (row) => <HistoryMarketCell row={row} label={row.view.marketLabel} />,
    },
    {
      id: "size",
      ...sortableTableHeader(
        <Trans context="order-quantity">Size</Trans>,
        "size",
        ordering,
        onOrderingChange,
      ),
      cell: (row) => row.view.size,
    },
    {
      id: "side",
      ...sortableTableHeader(<Trans>Side</Trans>, "side", ordering, onOrderingChange),
      cell: (row) => row.event.positionSide,
      cellProps: (row) => ({ className: SIDE_TONE[row.event.tradeSide] }),
    },
    {
      id: "payment",
      ...sortableTableHeader(<Trans>Payment</Trans>, "payment", ordering, onOrderingChange),
      cell: (row) =>
        maskBalances ? (
          maskBalance(row.view.payment, maskBalances)
        ) : (
          <>
            {row.view.payment} <Trans>USDC</Trans>
          </>
        ),
      cellProps: (row) => ({
        className: maskBalances ? undefined : toneClass(row.view.paymentTone, ""),
      }),
    },
    {
      id: "rate",
      ...sortableTableHeader(<Trans>Rate</Trans>, "rate", ordering, onOrderingChange),
      cell: (row) => row.view.rate,
    },
  ];
  return (
    <>
      {read.kind === "degraded" && (
        <AccountActivityReadNotice
          read={read}
          title={<Trans>Funding history may be out of date</Trans>}
          testId="funding-degraded"
        />
      )}
      <AccountActivityTable
        data={read.kind === "error" ? [] : [...tableRows]}
        columns={columns}
        getRowKey={(row) => row.id}
        emptyState={
          read.kind === "error" ? (
            <AccountActivityReadNotice
              read={read}
              title={<Trans>Funding history unavailable</Trans>}
              testId="funding-error"
            />
          ) : (
            historyEmptyState(windowModel, "funding", emptyText ?? <Trans>No data yet</Trans>)
          )
        }
        containerClassName="overflow-x-visible"
        className="min-w-[870px]"
      />
      {hasMore && <div ref={attachSentinel} className="h-px" data-testid="funding-more" />}
      {pager && read.kind !== "error" && (
        <AccountHistoryPager pager={pager} testId="funding-pager" />
      )}
      {rows.length > 0 && read.kind !== "error" && footer}
    </>
  );
}
