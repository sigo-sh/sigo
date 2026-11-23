/** 统一账户下运行中的 spot/perp TWAP 母单表。 */
import { useEffect, useState, type JSX, type ReactNode } from "react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";
import { Trans } from "@lingui/react/macro";

import { useTerminateTwapActions } from "@sigla/perps";
import type { AccountActivityOrdering, AccountActivitySortColumns } from "@sigla/portfolio";
import { sortTwapActiveRows } from "@sigla/portfolio/shell";
import { useTerminateSpotTwapActions } from "@sigla/spot";
import { formatWriteError } from "@sigla/trading-kernel/headless";
import type { DataTableProps } from "@sigla/uikit";
import { cn } from "@sigla/uikit/lib/utils";
import { FlatButton } from "@sigla/uikit/ui/flat";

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
import { runWithWriteFeedback, type WriteFeedbackCopy } from "../../writeFeedback";
import { formatElapsedHms } from "../twapTime";
import type { TwapActiveRow } from "./twapActivityRows";

/** uikit 根未导出 `DataTableRowProps`，从 `getRowProps` 的返回类型取。 */
type DataTableRowProps = ReturnType<NonNullable<DataTableProps<ActiveRowVM>["getRowProps"]>>;

type ActiveRowVM = TwapActiveRow & {
  readonly elapsedSec: number;
  /** 行内终止动作；只读视角没有（也不渲染该列）。 */
  readonly terminate?: {
    readonly disabled: boolean;
    readonly pending: boolean;
    readonly run: () => void;
  };
};

function activeRowProps(row: ActiveRowVM): DataTableRowProps & { readonly "data-twap-id": number } {
  return { "data-twap-id": row.twapId };
}

type Column = AccountActivityColumn<ActiveRowVM>;

/** 可排序列头工厂；Reduce Only / Terminate 官方不可排，走纯文字列头。 */
type ActiveHeader = (
  label: ReactNode,
  column: AccountActivitySortColumns["twapActive"][number],
) => AccountActivityColumnHeader;

/** 给 td 挂 testid；`data-*` 不在 TdHTMLAttributes 里，经 Record 过弱类型检查。 */
const cellTestId =
  (testId: string): (() => Record<string, string>) =>
  () => ({ "data-testid": testId });

/** Terminate 必须是末列：只读视角靠 `slice(0, -1)` 去掉它。 */
const buildColumns = (header: ActiveHeader): Column[] => [
  {
    ...header(<Trans>Market</Trans>, "market"),
    id: "market",
    cellProps: cellTestId("twap-active-coin"),
    cell: (row) => (
      <>
        <div className={cn("font-semibold", row.isBuy ? "text-long" : "text-short")}>
          {row.marketName}
        </div>
      </>
    ),
  },
  {
    ...header(<Trans>Size</Trans>, "size"),
    id: "size",
    cellProps: cellTestId("twap-active-sz"),
    cell: (row) => (
      <>
        <div className={row.isBuy ? "text-long" : "text-short"}>
          {row.size}
          <span className="text-muted-foreground/70 ml-1">{row.baseLabel}</span>
        </div>
      </>
    ),
  },
  {
    ...header(<Trans>Executed Size</Trans>, "executedSize"),
    id: "executedSize",
    cellProps: cellTestId("twap-active-exec"),
    cell: (row) => (
      <>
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
      </>
    ),
  },
  {
    ...header(<Trans>Average Price</Trans>, "averagePrice"),
    id: "averagePrice",
    cell: (row) => (
      <>
        <div>{row.averagePrice}</div>
      </>
    ),
  },
  {
    ...header(<Trans>Running Time / Total</Trans>, "runningTime"),
    id: "runningTime",
    cell: (row) => (
      <>
        <div className="text-muted-foreground">
          {row.kind === "perp" && row.twap.isWaitingForTrigger ? (
            <Trans>Untriggered</Trans>
          ) : (
            `${formatElapsedHms(row.elapsedSec)} / ${formatElapsedHms(row.totalMinutes * 60)}`
          )}
        </div>
      </>
    ),
  },
  {
    ...header(<Trans>Trigger Price</Trans>, "triggerPrice"),
    id: "triggerPrice",
    cellProps: cellTestId("twap-active-trigger"),
    cell: (row) => (
      <>
        <div>{row.triggerPrice}</div>
      </>
    ),
  },
  {
    ...header(<Trans>Max/Min Price</Trans>, "maxMinPrice"),
    id: "maxMinPrice",
    cellProps: cellTestId("twap-active-max-min"),
    cell: (row) => (
      <>
        <div>{row.maxMinPrice}</div>
      </>
    ),
  },
  {
    id: "reduceOnly",
    header: <Trans>Reduce Only</Trans>,
    cell: (row) => (
      <>
        <div className="text-muted-foreground">
          {row.reduceOnly ? <Trans>Yes</Trans> : <Trans>No</Trans>}
        </div>
      </>
    ),
  },
  {
    ...header(<Trans>Creation Time</Trans>, "creationTime"),
    id: "creationTime",
    cell: (row) => (
      <>
        <div className="text-muted-foreground">
          <LocalDateTime ms={row.startTime} />
        </div>
      </>
    ),
  },
  {
    id: "terminate",
    header: <Trans>Terminate</Trans>,
    cell: (row) => (
      <>
        {row.terminate && (
          <FlatButton
            variant="ghost"
            size="small"
            className="text-muted-foreground hover:text-primary h-auto p-0 hover:bg-transparent"
            data-testid="twap-terminate-btn"
            disabled={row.terminate.disabled || row.terminate.pending}
            onClick={row.terminate.run}
          >
            {row.terminate.pending ? "..." : <Trans>Terminate</Trans>}
          </FlatButton>
        )}
      </>
    ),
  },
];

interface TwapActiveViewProps {
  /** 已筛选的可见行（`buildTwapActivityRows` → `projectAccountTwap`）。 */
  readonly rows: ReadonlyArray<TwapActiveRow>;
  readonly isLoading: boolean;
  /** 有记录但全被筛掉时的反馈（清除筛选入口）；缺省印空态。 */
  readonly filteredEmpty?: ReactNode;
  /** 第三方地址视角：无 Terminate 列。 */
  readonly readOnly?: boolean;
  /** 有效排序（会话内选择 ?? 官方表默认 Size 降序）。 */
  readonly ordering: AccountActivityOrdering;
  /** 点列头（同列升 ↔ 降、换列从升序起，由宿主算下一份排序）。 */
  readonly onOrderingChange: (column: string) => void;
}

/** 两种视角的表体输入：已排序的行 + 本视角的列。 */
interface TwapActiveBodyProps {
  readonly rows: ReadonlyArray<TwapActiveRow>;
  readonly isLoading: boolean;
  readonly filteredEmpty: ReactNode;
  readonly columns: Column[];
}

function useNowSec(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** 只读视角（第三方地址）：不碰任何写意图 / 签名 hook，也没有 Terminate 列。 */
function ReadOnlyTwapActiveView({
  rows,
  isLoading,
  filteredEmpty,
  columns,
}: TwapActiveBodyProps): JSX.Element {
  const nowSec = useNowSec();
  return (
    <TwapActiveTable
      rows={rows.map((row) => ({ ...row, elapsedSec: nowSec - Math.floor(row.startTime / 1000) }))}
      isLoading={isLoading}
      filteredEmpty={filteredEmpty}
      columns={columns}
    />
  );
}

function InteractiveTwapActiveView({
  rows,
  isLoading,
  filteredEmpty,
  columns,
}: TwapActiveBodyProps): JSX.Element {
  const { i18n } = useLingui();
  // 永续 / 现货两条腿同一套终止反馈：门挡下不报成功，失败透出 HL 原因。
  const terminateFeedback: WriteFeedbackCopy = {
    loading: i18n._(msg`Terminating TWAP`),
    success: i18n._(msg`TWAP terminated`),
    error: (error) =>
      formatWriteError(error, i18n, msg`The TWAP order couldn't be terminated. Please try again.`),
  };
  const nowSec = useNowSec();
  // 逐行终止动作：一次取门、按 twapId 现折（ADR-0108）。现货行的写动作归 SIGLA-448，
  // 但门与 pending 的折叠可以先共用同一个纯核——两条腿因此不会给出矛盾的按钮态。
  const terminatePerpActionFor = useTerminateTwapActions();
  const terminateSpotActionFor = useTerminateSpotTwapActions();

  const vms: ActiveRowVM[] = rows.map((row) => {
    const action =
      row.kind === "perp"
        ? terminatePerpActionFor({ twapId: row.twapId, market: row.perpMarket })
        : terminateSpotActionFor({ twapId: row.twapId, market: row.spotMarket });
    return {
      ...row,
      elapsedSec: nowSec - Math.floor(row.startTime / 1000),
      terminate: {
        disabled: action.disabled,
        pending: action.isPending,
        run: () => {
          void runWithWriteFeedback(action, terminateFeedback);
        },
      },
    };
  });

  return (
    <TwapActiveTable
      rows={vms}
      isLoading={isLoading}
      filteredEmpty={filteredEmpty}
      columns={columns}
    />
  );
}

function TwapActiveTable({
  rows,
  isLoading,
  filteredEmpty,
  columns,
}: {
  readonly rows: ActiveRowVM[];
  readonly isLoading: boolean;
  readonly filteredEmpty: ReactNode;
  readonly columns: Column[];
}): JSX.Element {
  if (rows.length === 0 && isLoading) return <PanelLoading testId="twap-active-loading" />;

  return (
    <div data-testid="twap-active-table">
      <AccountActivityTable<ActiveRowVM>
        data={rows}
        columns={columns}
        getRowKey={(row) => row.key}
        getRowProps={activeRowProps}
        emptyState={
          filteredEmpty ?? (
            <AccountActivityEmptyRows testId="twap-active-empty">
              <Trans>No TWAPs Yet</Trans>
            </AccountActivityEmptyRows>
          )
        }
        className="min-w-[1100px]"
      />
    </div>
  );
}

export function TwapActiveView({
  rows,
  isLoading,
  filteredEmpty,
  readOnly = false,
  ordering,
  onOrderingChange,
}: TwapActiveViewProps): JSX.Element {
  const sortedRows = sortTwapActiveRows(rows, ordering);
  const columns = buildColumns((label, column) =>
    sortableTableHeader(label, column, ordering, onOrderingChange),
  );
  const body = { rows: sortedRows, isLoading, filteredEmpty };
  return readOnly ? (
    // 只读视角去掉末列 Terminate。
    <ReadOnlyTwapActiveView {...body} columns={columns.slice(0, -1)} />
  ) : (
    <InteractiveTwapActiveView {...body} columns={columns} />
  );
}
