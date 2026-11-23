// 模式组件层（ADR-0223 决策 6）：无领域逻辑、跨页面复用的组合件，只用角色字号 / 四档圆角 / fill / 布局 token。
// 总览板（canvas `web-kit-theme`）是视觉判官；经 canvas bundle 以 `Sigla.*` 挂在稿上。
export { DataTable, DataTableSortButton, dataTableAriaSort } from "./data-table";
export type {
  DataTableCardCollapse,
  DataTableCellProps,
  DataTableColumn,
  DataTableProps,
  DataTableRowElement,
  DataTableRowProps,
  DataTableSortButtonProps,
} from "./data-table";
export { EmptyState } from "./empty-state";
export type { EmptyStateProps } from "./empty-state";
export { FilterBar, FilterBarItem } from "./filter-bar";
export type { FilterBarProps } from "./filter-bar";
export { ListRow, ListRowGroup } from "./list-row";
export type { ListRowProps } from "./list-row";
export { PageHeader } from "./page-header";
export type { PageHeaderProps } from "./page-header";
export { Panel } from "./panel";
export type { PanelProps } from "./panel";
export { SettingsGroup, SettingsRow, SettingsSection } from "./settings";
export type { SettingsRowProps, SettingsSectionProps } from "./settings";
export { StatTile, StatTileGroup } from "./stat-tile";
export type { StatTileProps } from "./stat-tile";
