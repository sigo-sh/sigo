// Templates 组（ADR-0223 决策 7）：AppShell + 五个页面模板的静态骨架。
// 真实实现在 apps/web/src/layout/（uikit 不能引用 apps），这里用 patterns + token 类按同样几何手搭：
// 侧栏 + `--card` 底 `rounded-surface` 内嵌面板、四周 `--shell-gap`、`--card-edge` 外缘。
import type * as React from "react";

import type { ComponentCard } from "../card";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { Tabs, TabsList, TabsTrigger } from "../ui/tabs";
import { DataTable, type DataTableColumn } from "./data-table";
import { FilterBar, FilterBarItem } from "./filter-bar";
import { PageHeader } from "./page-header";
import { Panel } from "./panel";
import { SettingsGroup, SettingsRow, SettingsSection } from "./settings";
import { StatTile, StatTileGroup } from "./stat-tile";

/** 卡内容区高度（card height 减去外框 border + p-4 = 34） */
const SHELL_H = 526;
const CARD_H = SHELL_H + 34;

const NAV = ["Trade", "Portfolio", "Earn", "Markets", "Bot"] as const;

/** AppShell 外壳：侧栏 + 内嵌内容面板。`active` 是侧栏选中项；面板内放模板。 */
function shell(active: (typeof NAV)[number], panel: React.ReactNode) {
  return (
    <div
      data-slot="app-shell"
      className="rounded-container bg-background flex overflow-hidden"
      style={{ height: SHELL_H }}
    >
      <nav aria-label="Sidebar" className="flex w-56 shrink-0 flex-col gap-0.5 p-2">
        <div className="mb-2 flex h-8.5 items-center gap-2 px-2.5">
          <span className="bg-foreground size-5 rounded-full" />
          <span className="text-body font-semibold">Sigla</span>
        </div>
        {NAV.map((label) => (
          <span
            key={label}
            className={`h-row rounded-control text-body flex items-center gap-2 px-2.5 ${
              label === active ? "bg-fill text-foreground font-medium" : "text-muted-foreground"
            }`}
          >
            <span className="rounded-control bg-fill-2 size-4" />
            {label}
          </span>
        ))}
      </nav>
      <div
        data-slot="app-shell-panel"
        className="m-shell-gap rounded-surface bg-card ring-card-edge flex min-w-0 flex-1 flex-col overflow-clip ring-1"
      >
        {panel}
      </div>
    </div>
  );
}

interface Row {
  coin: string;
  px: string;
  chg: string;
  up: boolean;
  vol: string;
}
const ROWS: readonly Row[] = [
  { coin: "BTC", px: "97,412.5", chg: "+2.41%", up: true, vol: "$1.82B" },
  { coin: "ETH", px: "3,418.20", chg: "−0.87%", up: false, vol: "$912.4M" },
  { coin: "SOL", px: "182.34", chg: "+5.12%", up: true, vol: "$402.7M" },
  { coin: "HYPE", px: "28.917", chg: "−1.03%", up: false, vol: "$186.3M" },
];
const COLUMNS: readonly DataTableColumn<Row>[] = [
  { id: "coin", header: "Market", cell: (r) => <span className="font-medium">{r.coin}</span> },
  { id: "px", header: "Last price", numeric: true, cell: (r) => r.px },
  {
    id: "chg",
    header: "24h change",
    numeric: true,
    cell: (r) => <span className={r.up ? "text-long" : "text-short"}>{r.chg}</span>,
  },
  { id: "vol", header: "Volume", numeric: true, cell: (r) => r.vol },
];
const table = (label: string) => (
  <DataTable
    aria-label={label}
    columns={COLUMNS}
    data={ROWS}
    getRowKey={(r) => r.coin}
    inset="page"
  />
);

/** Workspace 的 pane：flat、1px 发丝线分隔（ADR-0223 Addendum 2026-10-31） */
const pane = (title: string, className?: string) => (
  <div className={`bg-card flex flex-col ${className ?? ""}`}>
    <span className="type-caption text-muted-foreground flex h-7 items-center px-3">{title}</span>
    <div className="rounded-control bg-fill-2 m-3 mt-0 flex-1" />
  </div>
);

const bubble = (self: boolean, text: string) => (
  <div
    className={`text-body rounded-container max-w-[70%] px-3 py-2 ${
      self ? "bg-fill-2 self-end" : "text-foreground self-start"
    }`}
  >
    {text}
  </div>
);

export const cards: readonly ComponentCard[] = [
  {
    name: "AppShell",
    group: "Templates",
    height: CARD_H,
    render: () =>
      shell(
        "Trade",
        <div className="rounded-container border-border text-body text-muted-foreground m-6 flex flex-1 items-center justify-center border border-dashed">
          Route renders here — every page picks one template
        </div>,
      ),
  },
  {
    name: "WorkspaceTemplate",
    group: "Templates",
    height: CARD_H,
    render: () =>
      shell(
        "Trade",
        <div className="bg-border grid flex-1 grid-cols-[1fr_220px_280px] grid-rows-[1fr_160px] gap-px">
          {pane("Chart")}
          {pane("Order book")}
          {pane("Order", "row-span-2")}
          {pane("Positions", "col-span-2")}
        </div>,
      ),
  },
  {
    name: "IndexTemplate",
    group: "Templates",
    height: CARD_H,
    render: () =>
      shell(
        "Markets",
        <main className="flex min-w-0 flex-1 flex-col">
          <PageHeader
            title="Markets"
            toolbar={
              <FilterBar
                aria-label="Market filter"
                value="All"
                onValueChange={() => undefined}
                end={
                  <div className="w-55">
                    <Input size="sm" placeholder="Search markets" aria-label="Search markets" />
                  </div>
                }
              >
                {["Favorites", "All", "Crypto", "Spot"].map((f) => (
                  <FilterBarItem key={f} value={f}>
                    {f}
                  </FilterBarItem>
                ))}
              </FilterBar>
            }
          />
          <div className="pt-4">{table("Markets")}</div>
        </main>,
      ),
  },
  {
    name: "DashboardTemplate",
    group: "Templates",
    height: CARD_H,
    render: () =>
      shell(
        "Portfolio",
        <main className="flex min-w-0 flex-1 flex-col">
          <PageHeader
            title="Portfolio"
            actions={
              <>
                <Button variant="outline" size="small">
                  Transfer
                </Button>
                <Button size="small">Deposit</Button>
              </>
            }
          />
          <div className="px-page-x flex flex-col gap-4 py-4">
            <StatTileGroup>
              <StatTile
                size="primary"
                label="Account value"
                value="$24,816.03"
                change="+$412.80 (1.69%)"
                tone="long"
              />
              <StatTile label="Unrealized PnL" value="+$1,204.55" change="Across 3 positions" />
              <StatTile label="Margin used" value="$6,102.40" change="24.6% of equity" />
            </StatTileGroup>
            <Tabs defaultValue="positions">
              <TabsList>
                <TabsTrigger value="positions">Positions</TabsTrigger>
                <TabsTrigger value="orders">Orders</TabsTrigger>
                <TabsTrigger value="history">History</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {table("Positions")}
        </main>,
      ),
  },
  {
    name: "SettingsTemplate",
    group: "Templates",
    height: CARD_H,
    render: () =>
      shell(
        "Bot",
        <main className="flex min-w-0 flex-1 flex-col">
          <PageHeader title="Settings" />
          <div className="gap-section-gap px-page-x py-section-gap mx-auto flex w-full max-w-180 flex-col">
            <SettingsSection title="Trading" description="Applies to every market.">
              <SettingsGroup>
                <SettingsRow
                  label="Confirm before placing orders"
                  description="Show a summary dialog for every order."
                >
                  <Switch defaultChecked />
                </SettingsRow>
                <SettingsRow label="Default leverage" description="Applied to new markets.">
                  <span>10x</span>
                </SettingsRow>
              </SettingsGroup>
            </SettingsSection>
            <SettingsSection title="Notifications">
              <SettingsGroup>
                <SettingsRow label="Show fills as notifications">
                  <Switch />
                </SettingsRow>
              </SettingsGroup>
            </SettingsSection>
          </div>
        </main>,
      ),
  },
  {
    name: "ConversationTemplate",
    group: "Templates",
    height: CARD_H,
    render: () =>
      shell(
        "Bot",
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          <PageHeader
            title="Momentum scout"
            subtitle="Routine · every 4h · next run in 1h 12m"
            leading={<span className="bg-fill size-7 rounded-full" />}
            actions={
              <Button variant="outline" size="small">
                Pause
              </Button>
            }
          />
          <div className="px-page-x mx-auto flex min-h-0 w-full max-w-180 flex-1 flex-col gap-3 py-4">
            {bubble(true, "Watch BTC 4h breakouts and ping me before opening anything.")}
            {bubble(false, "Done. I will check every 4 hours and ask you to confirm each order.")}
            <Panel title="Proposed order" className="self-start">
              <span className="text-body text-muted-foreground">
                Long BTC · 0.05 · limit 97,200
              </span>
            </Panel>
          </div>
          <div className="px-page-x mx-auto w-full max-w-180 pb-4">
            <Input placeholder="Message Momentum scout" aria-label="Message" />
          </div>
        </main>,
      ),
  },
];
