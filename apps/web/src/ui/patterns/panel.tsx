import * as React from "react";

import { cn } from "../lib/utils.js";

interface PanelProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** 标题栏标题（`title` 600，h2）；不传则无标题栏 */
  title?: React.ReactNode;
  /** 标题栏右侧动作 */
  actions?: React.ReactNode;
  /** 体内去掉 `--panel-p` 内边距：放 DataTable / 列表这类自带边距的内容 */
  flush?: boolean;
  bodyClassName?: string;
}

/**
 * 面板：`--card` 底、`container` 圆角、描边；可选标题栏高 `--row-comfy`、下发 border，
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
        "flex min-w-0 flex-col overflow-hidden rounded-container border border-border bg-card",
        className,
      )}
      {...props}
    >
      {hasHeader && (
        <div
          data-slot="panel-header"
          className="flex h-row-comfy shrink-0 items-center gap-2 border-b border-border px-panel-p"
        >
          <h2
            id={titleId}
            className="min-w-0 flex-1 truncate text-title font-semibold text-foreground"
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
