import type { ReactNode } from "react";

import { cn, PageHeader } from "@sigla/uikit";

import type { PageHeaderSlots, TemplateMainProps } from "./templateProps";

interface DashboardTemplateProps extends PageHeaderSlots, TemplateMainProps {
  /** StatTile 行（`StatTileGroup`）；未登录等无数据态可省 */
  readonly stats?: ReactNode;
  /** stat 行之下、表格之上的 tab */
  readonly tabs?: ReactNode;
  /** 当前 tab 的主体（DataTable 等） */
  readonly children: ReactNode;
}

/** Dashboard 模板（ADR-0223 决策 7）：Portfolio、Earn（含 Vaults / Staking 详情）。`PageHeader` + `StatTile` 行 + tab + 表。 */
export function DashboardTemplate({
  title,
  actions,
  toolbar,
  stats,
  tabs,
  children,
  ...props
}: DashboardTemplateProps) {
  return (
    <main {...props} data-template="dashboard" className="flex min-w-0 flex-1 flex-col">
      <PageHeader title={title} actions={actions} toolbar={toolbar} />
      {/* 带副行（toolbar 自带 48 高）时副行（48 高、控件居中）自带下沿留白 ~11，顶部只补 4 ≈ 16，免得与 stat 行之间空出 ~40px */}
      <div
        className={cn(
          "px-page-x pb-section-gap gap-section-gap flex min-w-0 flex-1 flex-col",
          toolbar ? "pt-1" : "pt-section-gap",
        )}
      >
        {stats}
        <div className="flex min-w-0 flex-col gap-4">
          {tabs}
          {children}
        </div>
      </div>
    </main>
  );
}
