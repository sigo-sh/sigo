import { CircleX } from "lucide-react";
import { useId } from "react";
import type * as React from "react";

import { cn } from "./lib/utils.ts";
import { StatusDot, type Status } from "./status-badge.tsx";

/** 卡片状态：Inbox 的四个分组，加上进程已退出。 */
type PaneCardStatus = Status | "exited";

/** 卡片主体：终端画布或对话视图（决策 0028，切换只换主体）。 */
type PaneCardView = "terminal" | "chat";

/** 没有对话记录时「对话」置灰的默认原因（ADR-0012「置灰写原因，不隐藏」）。 */
const CHAT_UNAVAILABLE_REASON = "普通终端没有对话记录";

interface PaneCardProps extends Omit<React.ComponentProps<"section">, "title"> {
  /** 状态图标；`attention` 时外加一圈 `status-attention-ring`，`exited` 时图标换红叉、标题变 `fg-muted`。 */
  status: PaneCardStatus;
  /** 焦点卡片：`surface-card` + `elevation-lift`；非焦点 `surface-card-dim` + `elevation-rest`，内容不降不透明度。 */
  focused: boolean;
  title: string;
  /** 副标题 `agent · worktree`；失联时是电脑名。空串不画。 */
  meta?: string;
  /** 电脑失联：图标换空心圆、标题变 `fg-muted`、`aria-label` 加「，电脑失联」。主体调暗由外层 `data-core="lost"` 样式做。 */
  offline?: boolean;
  /** 只有一个窗格：铺满，不做卡片（无圆角、阴影和描边）。 */
  solo?: boolean;
  /** 头部右侧：PTY `列×行`、`note`、窗格菜单等。 */
  actions?: React.ReactNode;
  /** 头部下方整宽的提示条（`TakeoverBanner`）。 */
  notice?: React.ReactNode;
  /** 底部条，三选一：等你回复条、退出条、失联条。对话视图里请求卡片取代等你回复条，调用方此时不传它。 */
  footer?: React.ReactNode;
  /** 头部最右侧的窗格菜单，排在 `终端 | 对话` 分段切换之后。 */
  menu?: React.ReactNode;
  /** 当前主体；传了才画 `终端 | 对话` 分段切换。 */
  view?: PaneCardView | undefined;
  /** 有对话记录可看；false 时「对话」置灰并写原因，主体留在终端。 */
  chatAvailable?: boolean;
  /** 「对话」置灰时的原因（悬停提示和读屏描述）。 */
  chatUnavailableReason?: string;
  /** 点分段切换；不传时切换只读。 */
  onView?: ((view: PaneCardView) => void) | undefined;
  /** 对话视图主体，一般是 `<ChatThread bare />`；`view="chat"` 且 `chatAvailable` 时换掉终端主体。 */
  chat?: React.ReactNode;
}

/**
 * 工作台窗格卡片（PaneCard 画板，决策 0021–0027）：圆角 10、1px 环（阴影 token 自带，不占布局），焦点靠表面和阴影区分，
 * 非焦点内容不降不透明度；等你处理加琥珀描边。34px 头部：状态图标、标题、副标题、弹性空白、`actions`。
 */
function PaneCard({
  status,
  focused,
  title,
  meta = "",
  offline = false,
  solo = false,
  actions,
  notice,
  footer,
  menu,
  view,
  chatAvailable = false,
  chatUnavailableReason = CHAT_UNAVAILABLE_REASON,
  onView,
  chat,
  className,
  children,
  ...props
}: PaneCardProps) {
  const showChat = view === "chat" && chatAvailable && chat !== undefined;
  const exited = status === "exited";
  const muted = exited || offline;
  const label = `${title} 终端${exited ? "，进程已退出" : ""}${offline ? "，电脑失联" : ""}`;
  return (
    // 先展开外来属性：作为右键菜单等触发器（asChild）时，自己的 data-slot 不被覆盖。
    <section
      {...props}
      aria-label={label}
      data-slot="pane-card"
      data-focused={focused}
      data-status={status}
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col overflow-hidden text-body text-fg",
        focused ? "z-1 bg-surface-card" : "bg-surface-card-dim",
        !solo && [
          "rounded-container",
          focused ? "shadow-lift" : "shadow-rest",
          status === "attention" && "ring-1 ring-status-attention-ring",
        ],
        className,
      )}
    >
      <header
        data-slot="pane-card-head"
        className="flex min-h-8.5 flex-none flex-wrap items-center gap-2 border-b border-line-hair py-1 pr-2 pl-3.5"
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <PaneStatusIcon status={status} offline={offline} />
          <button
            type="button"
            aria-pressed={focused}
            className="flex min-w-0 cursor-default items-baseline gap-2 border-0 bg-transparent p-0 text-left focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
          >
            <span
              data-slot="pane-title"
              className={cn(
                "max-w-full flex-none truncate font-medium",
                muted ? "text-fg-muted" : "text-fg",
              )}
            >
              {title}
            </span>
            {meta && (
              // 副标题先让位：窄卡片里先截副标题，标题最后才截。
              <span data-slot="pane-subtitle" className="min-w-0 truncate text-fg-subtle">
                {meta}
              </span>
            )}
          </button>
        </span>
        {(actions || view || menu) && (
          <div className="flex max-w-full flex-wrap items-center gap-1">
            {actions}
            {view && (
              <PaneViewSwitch
                view={showChat ? "chat" : "terminal"}
                chatAvailable={chatAvailable}
                reason={chatUnavailableReason}
                onView={onView}
              />
            )}
            {menu}
          </div>
        )}
      </header>
      {notice}
      {/* 切到对话时终端主体卸载而不是 display:none：隐藏的画布会量到 0×0，进而把 PTY 尺寸改小。 */}
      {!showChat && (
        <div data-slot="pane-card-content" className="min-h-0 flex-1 p-3">
          {children}
        </div>
      )}
      {showChat && (
        <div
          data-slot="pane-card-chat"
          className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]"
        >
          {chat}
        </div>
      )}
      {footer}
    </section>
  );
}

/** `终端 | 对话` 分段切换（高 22，`fill-segment` 井，选中项抬到 `fill-segment-on`）。 */
function PaneViewSwitch({
  view,
  chatAvailable,
  reason,
  onView,
}: {
  view: PaneCardView;
  chatAvailable: boolean;
  reason: string;
  onView: ((view: PaneCardView) => void) | undefined;
}) {
  const reasonId = useId();
  return (
    <div
      role="group"
      aria-label="视图"
      data-slot="pane-view-switch"
      title={chatAvailable ? undefined : reason}
      className="flex h-5.5 flex-none gap-0.5 rounded-control bg-fill-segment p-0.5"
    >
      <button
        type="button"
        aria-pressed={view === "terminal"}
        onClick={() => onView?.("terminal")}
        className={segment(view === "terminal", false)}
      >
        终端
      </button>
      <button
        type="button"
        aria-pressed={view === "chat"}
        aria-describedby={chatAvailable ? undefined : reasonId}
        disabled={!chatAvailable}
        onClick={() => onView?.("chat")}
        className={segment(view === "chat", !chatAvailable)}
      >
        对话
      </button>
      {!chatAvailable && (
        <span id={reasonId} className="sr-only">
          {reason}
        </span>
      )}
    </div>
  );
}

function segment(on: boolean, disabled: boolean) {
  return cn(
    "h-4.5 rounded px-2 text-caption font-medium focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none",
    on ? "bg-fill-segment-on text-fg ring-1 ring-line-hair" : "text-fg-muted",
    disabled && "cursor-not-allowed text-fg-subtle opacity-60",
  );
}

function PaneStatusIcon({ status, offline }: { status: PaneCardStatus; offline: boolean }) {
  if (status === "exited")
    return (
      <CircleX
        data-slot="pane-exited"
        aria-hidden="true"
        className="size-3 flex-none fill-danger text-surface-ground"
      />
    );
  if (offline)
    return (
      <span
        data-slot="pane-lost"
        aria-hidden="true"
        className="size-2 flex-none rounded-full border border-fg-subtle"
      />
    );
  return <StatusDot status={status} />;
}

export { PaneCard };
export type { PaneCardProps, PaneCardStatus, PaneCardView };
