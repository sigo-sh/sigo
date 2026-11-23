import * as React from "react";

import { cn } from "@sigla/uikit/lib/utils";

interface PanelProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** 标题栏标题（`title` 600，h2：Dashboard 里紧跟 PageHeader 的 h1）；不传则无标题栏 */
  title?: React.ReactNode;
  /** 标题栏右侧动作 */
  actions?: React.ReactNode;
  /** 体内去掉 `--panel-p` 内边距：放 DataTable / 列表这类自带边距的内容 */
  flush?: boolean;
  bodyClassName?: string;
}

/**
 * 面板（ADR-0223 决策 6）：`--card` 底、`container` 圆角、描边；可选标题栏高 `--row-comfy`、下发 border，
 * 体内边距 `--panel-p`。有标题时以标题为名暴露为 region。
 */
function Panel({
  title,
  actions,
  flush = false,
  className,
  bodyClassName,
  children,
  ...props
}: PanelProps) {
  const titleId = React.useId();
  const hasHeader = title !== undefined;
  return (
    <section
      data-slot="panel"
      aria-labelledby={hasHeader ? titleId : undefined}
      className={cn(
        "bg-card border-border rounded-container flex min-w-0 flex-col overflow-hidden border",
        className,
      )}
      {...props}
    >
      {hasHeader && (
        <div
          data-slot="panel-header"
          className="border-border h-row-comfy px-panel-p flex shrink-0 items-center gap-2 border-b"
        >
          <h2
            id={titleId}
            className="text-title text-foreground min-w-0 flex-1 truncate font-semibold"
          >
            {title}
          </h2>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      <div
        data-slot="panel-body"
        className={cn("flex min-h-0 flex-1 flex-col", !flush && "p-panel-p", bodyClassName)}
      >
        {children}
      </div>
    </section>
  );
}

export { Panel };
export type { PanelProps };
