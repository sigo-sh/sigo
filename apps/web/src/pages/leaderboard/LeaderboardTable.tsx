import { Trans, useLingui } from "@lingui/react/macro";

import type {
  LeaderboardOrdering,
  LeaderboardSortKey,
  WindowedLeaderboardRow,
} from "@sigla/leaderboard";
import {
  formatSignedOfficialUsd,
  formatSignedRatioPercent,
  valueSignTone,
  type Address,
} from "@sigla/shared-kernel";
import {
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  EmptyState,
  type DataTableColumn,
} from "@sigla/uikit";

import {
  LeaderboardCardSort,
  PNL_MESSAGE,
  ROI_MESSAGE,
  VOLUME_MESSAGE,
} from "./LeaderboardCardSort";
import { LEADERBOARD_TONE_CLASSES } from "./leaderboardToneClasses";
import { LeaderboardTrader } from "./LeaderboardTrader";
import {
  handleTraderRowKeyDown,
  isFromInteractiveDescendant,
  traderRowLabel,
} from "./leaderboardTraderNavigation";
import { useLeaderboardCards } from "./useLeaderboardCards";

export interface LeaderboardTableProps {
  readonly rows: readonly WindowedLeaderboardRow[];
  readonly ordering: LeaderboardOrdering;
  readonly onSort: (key: LeaderboardSortKey) => void;
  readonly windowLabel: string;
  /** 交易员页的本地化 href（嵌套名称链接用）。 */
  readonly traderHref: (address: Address) => string;
  /** 打开交易员页的唯一导航动作；整行 / 卡片 / 名称都走它。 */
  readonly onOpenTrader: (address: Address) => void;
}

type LeaderboardColumn = DataTableColumn<WindowedLeaderboardRow>;

export function LeaderboardTable({
  rows,
  ordering,
  onSort,
  windowLabel,
  traderHref,
  onOpenTrader,
}: LeaderboardTableProps) {
  const { i18n, t } = useLingui();
  const showCards = useLeaderboardCards();

  const sortable = (
    key: LeaderboardSortKey,
    label: string,
    cell: LeaderboardColumn["cell"],
    tone?: (row: WindowedLeaderboardRow) => string | undefined,
  ): LeaderboardColumn => ({
    id: key,
    header: (
      <DataTableSortButton
        direction={ordering.key === key ? ordering.direction : null}
        align="end"
        onClick={() => onSort(key)}
      >
        {label}
      </DataTableSortButton>
    ),
    mobileHeader: label,
    numeric: true,
    headerProps: { "aria-sort": dataTableAriaSort(ordering, key) },
    cell,
    ...(tone ? { cellProps: (row) => ({ className: tone(row) }) } : {}),
  });

  const columns: LeaderboardColumn[] = [
    { id: "rank", header: t`Rank`, className: "w-[8%]", cell: ({ rank }) => rank },
    {
      id: "trader",
      header: t`Trader`,
      className: "w-[24%]",
      cardHeader: true,
      cell: ({ row }) => (
        <LeaderboardTrader row={row} traderHref={traderHref} onOpenTrader={onOpenTrader} />
      ),
    },
    sortable("accountValue", t`Account Value`, ({ row }) =>
      formatSignedOfficialUsd(row.accountValue),
    ),
    sortable(
      "pnl",
      i18n._(PNL_MESSAGE.id, { windowLabel }, PNL_MESSAGE),
      ({ performance }) => formatSignedOfficialUsd(performance.pnl),
      ({ performance }) => LEADERBOARD_TONE_CLASSES[valueSignTone(performance.pnl)],
    ),
    sortable(
      "roi",
      i18n._(ROI_MESSAGE.id, { windowLabel }, ROI_MESSAGE),
      ({ performance }) => formatSignedRatioPercent(performance.roi),
      ({ performance }) => LEADERBOARD_TONE_CLASSES[valueSignTone(performance.roi)],
    ),
    sortable(
      "volume",
      i18n._(VOLUME_MESSAGE.id, { windowLabel }, VOLUME_MESSAGE),
      ({ performance }) => formatSignedOfficialUsd(performance.volume),
    ),
  ];

  const table = (
    <DataTable
      aria-label={t`Leaderboard`}
      inset="page"
      layout={showCards ? "card" : "table"}
      columns={columns}
      data={rows}
      emptyState={
        <EmptyState>
          <Trans>No traders match your search</Trans>
        </EmptyState>
      }
      getRowKey={({ row }) => row.address}
      getRowProps={({ row }) => ({
        tabIndex: 0,
        ...(showCards ? { role: "link" } : {}),
        "aria-label": traderRowLabel(i18n, row),
        onClick: (event) => {
          if (isFromInteractiveDescendant(event)) return;
          onOpenTrader(row.address);
        },
        onKeyDown: (event) => handleTraderRowKeyDown(event, () => onOpenTrader(row.address)),
      })}
      rowClassName="focus-visible:ring-ring cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-inset"
    />
  );

  // 窄屏（≤1000）改卡片：卡片没有表头，排序入口换成下拉（LeaderboardCardSort）。
  if (showCards)
    return (
      <div data-testid="leaderboard-cards" className="flex min-w-0 flex-col gap-2">
        <LeaderboardCardSort ordering={ordering} onSort={onSort} windowLabel={windowLabel} />
        {table}
      </div>
    );
  // 桌面表格出血到页边（Index 模板的内容区自带 `--page-x`），首末列由 `inset="page"` 缩回
  return (
    <div data-testid="leaderboard-table" className="-mx-page-x min-w-0">
      {table}
    </div>
  );
}
