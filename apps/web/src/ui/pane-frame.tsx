import type * as React from "react";

import { cn } from "./lib/utils.ts";

interface PaneFrameProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** 焦点窗格：描边和标题栏底色走 `pane-focus-*`；非焦点窗格内容暗化。 */
  focused: boolean;
  /** 标题栏左侧：终端名等。 */
  title: React.ReactNode;
  /** 标题栏右侧动作。 */
  actions?: React.ReactNode;
  /** 标题栏下方、铺满窗格宽度的一条提示（接管提示），不随非焦点暗化。 */
  notice?: React.ReactNode;
  /** 内容区下方、不随非焦点暗化的一条（等你回复条）。 */
  footer?: React.ReactNode;
}

/**
 * 工作台窗格框（MainCards 画板）：窗格平铺、无圆角，相邻窗格只隔一条发丝线；34px 标题栏 + 内容区。焦点窗格内描一圈 `line-pane-focus`、
 * 标题栏铺 `fill-pane-focus`；其余窗格内容 `opacity .6`，一眼能看出键盘在哪个窗格。
 */
function PaneFrame({
  focused,
  title,
  actions,
  notice,
  footer,
  className,
  children,
  ...props
}: PaneFrameProps) {
  return (
    // 先展开外来属性：作为右键菜单等触发器（asChild）时，自己的 data-slot 不被覆盖。
    <section
      {...props}
      data-slot="pane-frame"
      data-focused={focused}
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden bg-surface-card ring-1 ring-inset",
        focused ? "ring-line-pane-focus" : "ring-line-hair",
        className,
      )}
    >
      <header
        data-slot="pane-frame-head"
        className={cn(
          "flex min-h-8.5 flex-none flex-wrap items-center gap-2 border-b border-line-hair py-1 pr-2.5 pl-3.5 text-body",
          focused && "bg-fill-pane-focus",
        )}
      >
        <div
          className={cn(
            "min-w-0 flex-1 truncate font-medium",
            focused ? "text-fg" : "text-fg-muted",
          )}
        >
          {title}
        </div>
        {actions && <div className="flex max-w-full flex-wrap items-center gap-1">{actions}</div>}
      </header>
      {notice}
      <div
        data-slot="pane-frame-content"
        className={cn(
          "min-h-0 flex-1 p-3 transition-opacity",
          focused ? "opacity-100" : "opacity-60",
        )}
      >
        {children}
      </div>
      {footer}
    </section>
  );
}

export { PaneFrame };
export type { PaneFrameProps };
