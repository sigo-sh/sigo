import type * as React from "react";

import { cn } from "@sigla/uikit/lib/utils";

interface PageHeaderProps extends Omit<React.ComponentProps<"header">, "title"> {
  /** 页面标题：渲染为页面唯一的 h1（`title-lg` 600） */
  title: React.ReactNode;
  /** 标题左侧的头像 / 图标（线程页头的 Bot 头像） */
  leading?: React.ReactNode;
  /** 标题下一行小字（`label` 次要色，线程页头的 Routine 摘要）；有它时标题行内两行居中 */
  subtitle?: React.ReactNode;
  /** 标题行右侧动作（Button / 图标钮） */
  actions?: React.ReactNode;
  /** 副行：tab / FilterBar / 搜索，位于标题行下方 */
  toolbar?: React.ReactNode;
}

/**
 * 页头（ADR-0223 决策 6）：标题行高 `--page-header-h`、左边距 `--page-x`，下发 border；
 * 可选副行放 tab / FilterBar。Index / Dashboard / Settings / Conversation 模板共用。
 */
function PageHeader({
  title,
  leading,
  subtitle,
  actions,
  toolbar,
  className,
  ...props
}: PageHeaderProps) {
  return (
    <header data-slot="page-header" className={cn("flex flex-col", className)} {...props}>
      <div className="border-border h-page-header-h pr-panel-p pl-page-x flex shrink-0 items-center gap-2 border-b">
        {leading && (
          <span data-slot="page-header-leading" className="mr-1 flex shrink-0 items-center">
            {leading}
          </span>
        )}
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <h1 className="text-title-lg text-foreground truncate font-semibold">{title}</h1>
          {subtitle && (
            <p
              data-slot="page-header-subtitle"
              className="text-label text-muted-foreground truncate"
            >
              {subtitle}
            </p>
          )}
        </div>
        {actions && (
          <div data-slot="page-header-actions" className="flex shrink-0 items-center gap-2">
            {actions}
          </div>
        )}
      </div>
      {toolbar && (
        <div
          data-slot="page-header-toolbar"
          className="h-page-header-h px-page-x flex shrink-0 items-center gap-2"
        >
          {toolbar}
        </div>
      )}
    </header>
  );
}

export { PageHeader };
export type { PageHeaderProps };
