import { useState, type JSX, type ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useChaseOrderRows,
  useChaseRunner,
  useChaseSessions,
  type ChaseId,
  type ChaseOrder,
  type PerpMarket,
} from "@sigla/perps";
import type { AccountActivitySortColumns } from "@sigla/portfolio";
import { sortChaseActiveRows, sortChaseHistoryRows } from "@sigla/portfolio/shell";
import { formatPercent, withThousands, type Numeric } from "@sigla/shared-kernel";
import { useSpotChaseRunner, useSpotChaseSessions, type SpotMarket } from "@sigla/spot";
import type { ChaseSession } from "@sigla/trading-kernel";
import { Button } from "@sigla/uikit/ui/button";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { LocalDateTime } from "@/platform/i18n/LocalDateTime";

import type { AccountActivityTableSorting } from "../accountActivitySorting";
import {
  AccountActivityTable,
  type AccountActivityColumn,
  type AccountActivityColumnHeader,
} from "../AccountActivityTable";
import { sortableTableHeader } from "../buildSortableTableHeader";
import { AccountActivityEmptyRows } from "../panel/AccountActivityEmptyRows";
import { MISSING_ACCOUNT_ACTIVITY_VALUE } from "../panel/accountActivityTableFormatting";

type ChaseSessionMarket = PerpMarket | SpotMarket;

interface ChaseRow {
  readonly session: ChaseSession<ChaseSessionMarket>;
  readonly order: ChaseOrder;
  readonly terminating: boolean;
  readonly onTerminate: () => void;
}

type Column = AccountActivityColumn<ChaseRow>;

type ColumnHeader<C extends string> = (label: ReactNode, column: C) => AccountActivityColumnHeader;

function sortableHeader<C extends string>(sorting: AccountActivityTableSorting): ColumnHeader<C> {
  return (label, column) =>
    sortableTableHeader(label, column, sorting.ordering, sorting.onOrderingChange);
}

/** Market 格与其它账户活动表同口径：perps 只印 coin（SIGLA-992），spot 仍 `BASE/QUOTE`。 */
function marketLabel(market: ChaseSessionMarket): string {
  return market.marketType === "spot" ? market.displayName : market.coin;
}

function marketSizeUnit(market: ChaseSessionMarket): string {
  return market.marketType === "spot" ? market.baseDisplayName : market.coin;
}

function formatSize(row: ChaseRow, size: Numeric): string {
  return `${row.session.market.formatSizeFormatted(size)} ${marketSizeUnit(row.session.market)}`;
}

/** 官方价格格式（保留尾零，参考价取价格自身）；无值印缺值。 */
function formatPrice(market: ChaseSessionMarket, price: Numeric | null): string {
  return price
    ? market.formatOfficialPriceFormattedForDisplay(price, price)
    : MISSING_ACCOUNT_ACTIVITY_VALUE;
}

function formatRuntime(runtimeMs: number | null): string {
  if (runtimeMs === null) return MISSING_ACCOUNT_ACTIVITY_VALUE;
  const totalSeconds = Math.floor(runtimeMs / 1_000);
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((value) => String(value).padStart(2, "0")).join(":");
}

/** Active：Terminate 官方不可排。 */
const buildActiveColumns = (
  header: ColumnHeader<AccountActivitySortColumns["chaseActive"][number]>,
): Column[] => [
  {
    ...header(<Trans>Market</Trans>, "market"),
    id: "market",
    cell: ({ session }) => <>{marketLabel(session.market)}</>,
    cellProps: () => ({ className: "font-semibold" }),
  },
  {
    ...header(<Trans>Size</Trans>, "size"),
    id: "size",
    cell: (row) => formatSize(row, row.order.totalSize),
  },
  {
    ...header(<Trans>Executed Size</Trans>, "executedSize"),
    id: "executedSize",
    cell: (row) => formatSize(row, row.order.filledSize),
  },
  {
    ...header(<Trans>Average Price</Trans>, "averagePrice"),
    id: "averagePrice",
    cell: ({ session, order }) => formatPrice(session.market, order.averageFillPrice),
  },
  {
    ...header(<Trans context="chase-history-column">Max Distance</Trans>, "maxDistance"),
    id: "maxDistance",
    cell: ({ session }) => formatPrice(session.market, session.boundaryPrice),
  },
  {
    ...header(<Trans>% Completed</Trans>, "completed"),
    id: "completed",
    cell: ({ order }) => <>{withThousands(formatPercent(order.completionPercent, 2))}%</>,
  },
  {
    ...header(<Trans>Reduce Only</Trans>, "reduceOnly"),
    id: "reduceOnly",
    cell: ({ session }) => (session.reduceOnly ? <Trans>Yes</Trans> : <Trans>No</Trans>),
  },
  {
    ...header(<Trans>Creation Time</Trans>, "creationTime"),
    id: "creationTime",
    cell: ({ session }) => (
      <>
        <LocalDateTime ms={session.createdAt} />
      </>
    ),
    cellProps: () => ({ className: "text-muted-foreground" }),
  },
  {
    id: "terminate",
    header: <Trans>Terminate</Trans>,
    cell: ({ terminating, onTerminate }) => (
      <Button
        variant="destructive"
        size="small"
        loading={terminating}
        data-testid="chase-terminate-btn"
        onClick={onTerminate}
      >
        <Trans>Terminate</Trans>
      </Button>
    ),
  },
];

const buildHistoryColumns = (
  header: ColumnHeader<AccountActivitySortColumns["chaseHistory"][number]>,
): Column[] => [
  {
    ...header(<Trans>Time</Trans>, "time"),
    id: "time",
    cell: ({ session }) => (
      <>
        <LocalDateTime ms={session.createdAt} />
      </>
    ),
    cellProps: () => ({ className: "text-muted-foreground" }),
  },
  {
    ...header(<Trans>Market</Trans>, "market"),
    id: "market",
    cell: ({ session }) => <>{marketLabel(session.market)}</>,
    cellProps: () => ({ className: "font-semibold" }),
  },
  {
    ...header(<Trans>Total Size</Trans>, "totalSize"),
    id: "totalSize",
    cell: (row) => formatSize(row, row.order.totalSize),
  },
  {
    ...header(<Trans>Executed Size</Trans>, "executedSize"),
    id: "executedSize",
    cell: (row) => formatSize(row, row.order.filledSize),
  },
  {
    ...header(<Trans>Average Price</Trans>, "averagePrice"),
    id: "averagePrice",
    cell: ({ session, order }) => formatPrice(session.market, order.averageFillPrice),
  },
  {
    ...header(<Trans>Total Runtime</Trans>, "totalRuntime"),
    id: "totalRuntime",
    cell: ({ order }) => <>{formatRuntime(order.totalRuntimeMs)}</>,
    cellProps: () => ({ className: "text-muted-foreground" }),
  },
  {
    ...header(<Trans>Reduce Only</Trans>, "reduceOnly"),
    id: "reduceOnly",
    cell: ({ session }) => (session.reduceOnly ? <Trans>Yes</Trans> : <Trans>No</Trans>),
  },
  {
    ...header(<Trans>Status</Trans>, "status"),
    id: "status",
    cell: ({ order }) => (order.isCompleted ? <Trans>Finished</Trans> : <Trans>Terminated</Trans>),
  },
];

function ChaseTable({
  columns,
  rows,
  emptyState,
}: {
  readonly columns: Column[];
  readonly rows: ReadonlyArray<ChaseRow>;
  readonly emptyState?: ReactNode;
}) {
  return (
    <AccountActivityTable<ChaseRow>
      data={[...rows]}
      columns={columns}
      emptyState={emptyState}
      getRowKey={(row) => row.session.chaseId}
      containerClassName="overflow-x-visible"
      className="min-w-[1040px]"
    />
  );
}

interface ChaseViewProps {
  /** 两子表各自的表头排序（宿主会话内状态，不持久化）。 */
  readonly sorting: {
    readonly active: AccountActivityTableSorting;
    readonly history: AccountActivityTableSorting;
  };
}

export function ChaseView({ sorting }: ChaseViewProps): JSX.Element {
  const { t } = useLingui();
  const runner = useChaseRunner();
  const spotRunner = useSpotChaseRunner();
  const sessions: ChaseSession<ChaseSessionMarket>[] = [
    ...useChaseSessions(),
    ...useSpotChaseSessions(),
  ];
  const [terminating, setTerminating] = useState<ReadonlySet<ChaseId>>(() => new Set<ChaseId>());
  const chaseOrders = useChaseOrderRows(sessions);

  const terminate = (chaseId: ChaseId): void => {
    const session = sessions.find((candidate) => candidate.chaseId === chaseId);
    const targetRunner = session?.market.marketType === "spot" ? spotRunner : runner;
    if (!targetRunner) return;
    setTerminating((current) => new Set(current).add(chaseId));
    void submitToast({
      loading: t`Terminating chase order.`,
      run: () => targetRunner.terminate(chaseId),
      resolve: () => ({ tone: "success", message: t`Chase order terminated.` }),
      resolveError: () => t`The chase order couldn't be terminated. Please try again.`,
    }).finally(() => {
      setTerminating((current) => {
        const next = new Set(current);
        next.delete(chaseId);
        return next;
      });
    });
  };

  const rows: ChaseRow[] = chaseOrders.map(({ session, order }) => ({
    session,
    order,
    terminating: terminating.has(session.chaseId),
    onTerminate: () => void terminate(session.chaseId),
  }));
  const activeRows = sortChaseActiveRows(
    rows.filter(({ order }) => order.isActive),
    sorting.active.ordering,
  );
  const historyRows = sortChaseHistoryRows(
    rows.filter(({ order }) => !order.isActive),
    sorting.history.ordering,
  );

  return (
    <div data-testid="chase-view">
      <Tabs defaultValue="active" className="gap-0">
        <TabsList variant="third" className="px-3 py-2">
          <TabsTrigger value="active" data-testid="chase-active-tab">
            <Trans>Active</Trans>
          </TabsTrigger>
          <TabsTrigger value="history" data-testid="chase-history-tab">
            <Trans>History</Trans>
          </TabsTrigger>
        </TabsList>
        <TabsContent value="active" data-testid="chase-active-panel">
          <ChaseTable
            rows={activeRows}
            columns={buildActiveColumns(sortableHeader(sorting.active))}
            emptyState={
              <AccountActivityEmptyRows testId="chase-active-empty">
                <Trans>No chases yet</Trans>
              </AccountActivityEmptyRows>
            }
          />
        </TabsContent>
        <TabsContent value="history" data-testid="chase-history-panel">
          <ChaseTable
            rows={historyRows}
            columns={buildHistoryColumns(sortableHeader(sorting.history))}
            emptyState={
              <AccountActivityEmptyRows testId="chase-history-empty">
                <Trans>No chase history</Trans>
              </AccountActivityEmptyRows>
            }
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
