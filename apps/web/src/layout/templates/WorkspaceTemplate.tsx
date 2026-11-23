import type { ReactNode } from "react";

import { cn } from "@sigla/uikit";

import { VIEWPORT_FILL, type TemplateMainProps } from "./templateProps";

interface WorkspaceTemplateProps extends TemplateMainProps {
  /** 多 pane dock：pane 平铺（`bg-card` 无圆角），pane 之间 1px `--border` 发丝线 */
  readonly children: ReactNode;
}

/**
 * Workspace 模板（ADR-0223 决策 7 + Addendum（2026-10-31））：交易页。视口定高、无页头；与其它页面
 * 同住一块 AppShell 面板，pane 贴边平铺、以 1px `--border` 发丝线分隔，面板圆角由其 overflow-clip 裁出。
 * pane 内密度规则（盘口 / 成交 / 表格 `caption` + `--row-dense`）归页面。
 */
export function WorkspaceTemplate({ children, ...props }: WorkspaceTemplateProps) {
  return (
    <main
      {...props}
      data-template="workspace"
      className={cn(VIEWPORT_FILL, "flex min-h-0 min-w-0 flex-col")}
    >
      {children}
    </main>
  );
}
