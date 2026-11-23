import type { ComponentCard } from "../card";
import {
  DataTable,
  dataTableAriaSort,
  DataTableSortButton,
  type DataTableColumn,
} from "./data-table";

interface MarketRow {
  coin: string;
  lev: string;
  px: string;
  chg: string;
  up: boolean;
  funding: string;
  vol: string;
  oi: string;
}

const ROWS: readonly MarketRow[] = [
  {
    coin: "BTC",
    lev: "40x",
    px: "97,412.5",
    chg: "+2.41%",
    up: true,
    funding: "0.0100%",
    vol: "$1.82B",
    oi: "$3.04B",
  },
  {
    coin: "ETH",
    lev: "25x",
    px: "3,418.20",
    chg: "−0.87%",
    up: false,
    funding: "0.0081%",
    vol: "$912.4M",
    oi: "$1.21B",
  },
  {
    coin: "SOL",
    lev: "20x",
    px: "182.34",
    chg: "+5.12%",
    up: true,
    funding: "0.0125%",
    vol: "$402.7M",
    oi: "$488.1M",
  },
  {
    coin: "HYPE",
    lev: "10x",
    px: "28.917",
    chg: "−1.03%",
    up: false,
    funding: "−0.0032%",
    vol: "$186.3M",
    oi: "$402.0M",
  },
];

type SortKey = "px" | "chg";
const SORT = { key: "px", direction: "desc" } as const;

// 函数包一层：构建时 Node 经 tsx 加载卡片，模块顶层不能有 JSX（classic 运行时没有 React）
const makeColumns = (): readonly DataTableColumn<MarketRow>[] => [
  {
    id: "market",
    header: "Market",
    cell: (r) => (
      <span className="flex items-center gap-2">
        <span className="bg-fill size-4 shrink-0 rounded-full" />
        <span className="font-medium">{r.coin}</span>
        <span className="type-caption rounded-control bg-fill-2 text-muted-foreground px-1">
          {r.lev}
        </span>
      </span>
    ),
  },
  {
    id: "px",
    header: (
      <DataTableSortButton direction={SORT.direction} align="end">
        Last price
      </DataTableSortButton>
    ),
    headerProps: { "aria-sort": dataTableAriaSort<SortKey>(SORT, "px") },
    numeric: true,
    cell: (r) => r.px,
  },
  {
    id: "chg",
    header: (
      <DataTableSortButton direction={null} align="end">
        24h change
      </DataTableSortButton>
    ),
    headerProps: { "aria-sort": dataTableAriaSort<SortKey>(SORT, "chg") },
    numeric: true,
    cell: (r) => <span className={r.up ? "text-long" : "text-short"}>{r.chg}</span>,
  },
  {
    id: "funding",
    header: "8h funding",
    numeric: true,
    cell: (r) => <span className="text-muted-foreground">{r.funding}</span>,
  },
  { id: "vol", header: "Volume", numeric: true, cell: (r) => r.vol },
  { id: "oi", header: "Open interest", numeric: true, cell: (r) => r.oi },
];

const getRowKey = (r: MarketRow) => r.coin;

const frame = "overflow-hidden rounded-container border border-border";

export const card: ComponentCard = {
  name: "DataTable",
  group: "Patterns",
  height: 440,
  render: () => (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <span className="type-caption text-muted-foreground">
          default · numeric columns right-aligned · sortable header
        </span>
        <div className={frame}>
          <DataTable
            aria-label="Markets"
            columns={makeColumns()}
            data={ROWS}
            getRowKey={getRowKey}
            inset="panel"
          />
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="type-caption text-muted-foreground">density=dense</span>
        <div className={frame}>
          <DataTable
            aria-label="Markets dense"
            columns={makeColumns()}
            data={ROWS.slice(0, 3)}
            getRowKey={getRowKey}
            density="dense"
            inset="panel"
          />
        </div>
      </div>
    </div>
  ),
};
