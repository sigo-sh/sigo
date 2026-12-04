import type * as React from "react";

import { cn } from "./lib/utils.ts";

/** 终端的四种 agent 状态：等你处理 / 进行中 / 已完成 / 空闲。 */
type Status = "attention" | "active" | "done" | "idle";

// 状态色只经这张表取：各平台的色值差异在 token mode 里，这里只引用语义槽。
const TONE = {
  attention: "text-status-attention",
  active: "text-status-active",
  done: "text-status-done",
  idle: "text-status-idle",
} satisfies Record<Status, string>;

const LABEL = {
  attention: "等你处理",
  active: "进行中",
  done: "已完成",
  idle: "空闲",
} satisfies Record<Status, string>;

/** 状态的文字色 class；给需要跟状态同色的其他件用（`bg-current` 圆点、角标等）。 */
function statusTone(status: Status) {
  return TONE[status];
}

/** 状态的中文名（Inbox 分组标题等）。 */
function statusLabel(status: Status) {
  return LABEL[status];
}

interface StatusDotProps extends Omit<React.ComponentProps<"span">, "children"> {
  status: Status;
  /**
   * `glyph`：MainCards 画板 Inbox 行首的 14px 状态图形（空心环点 / 进度弧 / 实心勾 / 小圆点）；
   * `dot`：6px 实心圆点（helper 行）。
   */
  variant?: "glyph" | "dot";
}

/** 状态图形：纯装饰，读屏靠所在分组或 StatusLabel。 */
function StatusDot({ status, variant = "glyph", className, ...props }: StatusDotProps) {
  if (variant === "dot")
    return (
      <span
        data-slot="status-dot"
        data-tone={status}
        aria-hidden="true"
        className={cn("size-1.5 flex-none rounded-capsule bg-current", TONE[status], className)}
        {...props}
      />
    );
  return (
    <span
      data-slot="status-dot"
      data-tone={status}
      aria-hidden="true"
      className={cn("grid h-4.5 w-4 flex-none place-items-center", TONE[status], className)}
      {...props}
    >
      <svg width="14" height="14" viewBox="0 0 16 16">
        {status === "attention" && (
          <>
            <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <circle cx="8" cy="8" r="2.6" fill="currentColor" />
          </>
        )}
        {status === "active" && (
          <>
            <circle
              cx="8"
              cy="8"
              r="6"
              fill="none"
              className="stroke-line-hair"
              strokeWidth="1.6"
            />
            <path
              d="M8 2a6 6 0 0 1 6 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        )}
        {status === "done" && (
          <>
            <circle cx="8" cy="8" r="6.5" fill="currentColor" />
            <path
              d="M5.3 8.2l1.8 1.8 3.6-3.8"
              fill="none"
              className="stroke-surface-canvas"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
        {status === "idle" && <circle cx="8" cy="8" r="3" fill="currentColor" />}
      </svg>
    </span>
  );
}

interface StatusLabelProps extends React.ComponentProps<"span"> {
  status: Status;
}

/** 状态文字：默认显示状态中文名，可用 children 换成别的文案（仍按状态着色）。 */
function StatusLabel({ status, className, children, ...props }: StatusLabelProps) {
  return (
    <span
      data-slot="status-label"
      data-tone={status}
      className={cn(TONE[status], className)}
      {...props}
    >
      {children ?? LABEL[status]}
    </span>
  );
}

export { StatusDot, StatusLabel, statusLabel, statusTone };
export type { Status, StatusDotProps, StatusLabelProps };
