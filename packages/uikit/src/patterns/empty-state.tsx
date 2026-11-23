import type * as React from "react";

import { cn } from "@sigla/uikit/lib/utils";

interface EmptyStateProps extends React.ComponentProps<"div"> {
  /** 装饰图标（lucide 20），放进 `--fill-2` 圆底 */
  icon?: React.ReactNode;
  /** 可选动作（secondary sm Button） */
  action?: React.ReactNode;
}

/**
 * 空状态（ADR-0223 决策 6）：图标 + 一句说明（`body` muted）+ 可选动作，居中；不另加卡，
 * 由宿主（Panel / DataTable / 页面）给容器。说明写在 children 里，一句话。
 */
function EmptyState({ icon, action, className, children, ...props }: EmptyStateProps) {
  return (
    <div
      data-slot="empty-state"
      className={cn(
        "p-panel-p flex min-w-0 flex-col items-center justify-center gap-3 text-center",
        className,
      )}
      {...props}
    >
      {icon && (
        <span
          data-slot="empty-state-icon"
          aria-hidden="true"
          className="bg-fill-2 text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-full [&_svg:not([class*='size-'])]:size-5"
        >
          {icon}
        </span>
      )}
      <p className="text-body text-muted-foreground max-w-sm text-balance">{children}</p>
      {action}
    </div>
  );
}

export { EmptyState };
export type { EmptyStateProps };
