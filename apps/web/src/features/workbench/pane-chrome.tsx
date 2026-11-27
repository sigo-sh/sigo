import type { ControlHolder, InboxGroup, TerminalGrid } from "@sigo/terminals/contract";
import { CircleX, Smartphone } from "lucide-react";
import type { ReactNode } from "react";

import { Button, cn, Kbd, StatusDot } from "../../ui/index.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import {
  exitLabel,
  holderName,
  lostLabel,
  otherInputLabel,
  otherInputNoticeLabel,
  waitedLabel,
} from "./pane-status.ts";
import { shortcutHint } from "./shortcuts.ts";
import { useNow } from "./use-now.ts";

// 窗格标题栏的各项与等你回复条（MainCards 画板「窗格标题栏」「等你回复条」，路线文档 G3）。

/**
 * 标题栏左半：状态图标、标题、副标题（agent 名 · worktree，MainCards 画板 G3/F5）。进程已退出时状态图标换成
 * 红色叉（DeskStatePanes），电脑失联时换成空心圆、副标题写电脑名。
 */
export function PaneHeading({
  status,
  title,
  agent,
  worktree,
  condition,
}: {
  /** Inbox 分组；没上报过状态的终端按空闲画。 */
  status: InboxGroup;
  title: string;
  agent: string | null;
  /** 终端 cwd 所在的工作树目录名；没有仓库投影或不在工作树里时为 null。 */
  worktree: string | null;
  /** 异常态：`exited` 进程已退出，`lost` 带电脑名表示失联。 */
  condition?: { kind: "exited" } | { kind: "lost"; computer: string } | undefined;
}) {
  const subtitle =
    condition?.kind === "lost"
      ? condition.computer
      : [agent, worktree].filter((part): part is string => Boolean(part)).join(" · ");
  return (
    <span className="flex min-w-0 items-center gap-2">
      {condition?.kind === "exited" ? (
        <CircleX
          data-slot="pane-exited"
          aria-label="进程已退出"
          className="size-3 flex-none fill-danger text-surface-card"
        />
      ) : condition?.kind === "lost" ? (
        <span
          data-slot="pane-lost"
          aria-label="电脑失联"
          className="size-2 flex-none rounded-full border border-fg-subtle"
        />
      ) : (
        <StatusDot status={status} />
      )}
      <span data-slot="pane-title" className="truncate">
        {title}
      </span>
      {subtitle && (
        <span data-slot="pane-subtitle" className="truncate font-normal text-fg-subtle">
          {subtitle}
        </span>
      )}
    </span>
  );
}

/** core 实际的 `列×行`：只读时是别人定的尺寸，操作中是按本窗格算出并被 core 接受的尺寸。 */
export function PaneGrid({ grid }: { grid: TerminalGrid }) {
  return (
    <span
      data-slot="pane-grid"
      aria-label={`${grid.cols} 列 ${grid.rows} 行`}
      className="font-mono text-caption text-fg-subtle tabular-nums"
    >
      {grid.cols}×{grid.rows}
    </span>
  );
}

export type PaneConnection = "connecting" | "viewing" | "unavailable" | "closed" | "error";

/**
 * 控制状态：别处刚输入过时在标题栏用次要色写「<设备名> 刚输入过」；连接断开时给「重新连接」。
 * 没有接管按钮、只读标签和「本机操作中」。
 */
export function PaneControl({
  connection,
  otherInput,
  onRetry,
}: {
  connection: PaneConnection;
  /** 别的设备刚输入过；10 秒后由终端清空。 */
  otherInput: { holder: ControlHolder | undefined } | undefined;
  onRetry: () => void;
}) {
  const desktop = useDesktopBridge();
  if (connection === "closed" || connection === "error")
    return (
      <Button type="button" variant="secondary" size="small" onClick={onRetry}>
        重新连接终端
      </Button>
    );
  if (connection === "unavailable") return null;
  if (connection === "connecting")
    return (
      <span role="status" className="text-caption text-fg-subtle">
        正在打开…
      </span>
    );
  if (!otherInput) return null;
  return (
    <span data-slot="pane-other-input" className="text-caption text-fg-subtle">
      {otherInputLabel(holderName(otherInput.holder, Boolean(desktop)))}
    </span>
  );
}

/** 等你回复条：窗格底部，「等你回复 · N 分钟 / 还有 N 个在等你 / ⌘J 下一个」。 */
export function PaneAttentionBar({ since, others }: { since: number | null; others: number }) {
  const now = useNow();
  const waited = waitedLabel(since, now);
  return (
    <div
      data-slot="pane-attention"
      className="flex h-8.5 flex-none items-center gap-2.5 border-t border-line-hair bg-status-attention-dim px-3.5 text-label font-medium text-status-attention"
    >
      <span>{waited ? `等你回复 · ${waited}` : "等你回复"}</span>
      <span className="flex-1" />
      {others > 0 && <span className="font-normal text-fg-subtle">还有 {others} 个在等你</span>}
      <Kbd>{shortcutHint("next-attention")} 下一个</Kbd>
    </div>
  );
}

/**
 * 别处输入提示（DeskStatePanes「iPhone 17 Pro 刚在这个终端输入」）：本窗格持有输入时被别的设备输入，
 * 挂在标题栏下方；本机再输入或停留 10 秒后收起。没有「接回来」按钮和键位。
 */
export function TakeoverBanner({
  holder,
  undelivered,
}: {
  holder: ControlHolder | undefined;
  /** 被接管时没送达的那次输入；没有时不写这一句。 */
  undelivered: string | undefined;
}) {
  const desktop = useDesktopBridge();
  const name = holderName(holder, Boolean(desktop));
  return (
    <div
      role="alert"
      data-slot="pane-takeover"
      className="flex flex-none items-center gap-3 border-b border-line-hair bg-accent-dim px-3.5 py-2.5 text-body"
    >
      <Smartphone aria-hidden="true" className="size-4 flex-none text-accent" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{otherInputNoticeLabel(name)}</span>
        <span className="text-label text-fg-muted">
          {undelivered && (
            <>
              你最后按的 <kbd className="font-mono">{undelivered}</kbd> 没有送达。
            </>
          )}
          画面现在按对方的尺寸排版，在这里继续输入就切回本机尺寸。
        </span>
      </span>
    </div>
  );
}

/** 窗格底部的一条异常说明（退出、失联）：左边一句话，右边按钮，和等你回复条同高同位。 */
function PaneStateBar({
  slot,
  tone,
  role,
  children,
  actions,
}: {
  slot: string;
  tone: "danger" | "attention";
  role?: "status";
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div
      data-slot={slot}
      {...(role && { role })}
      className={cn(
        "flex h-10 flex-none items-center gap-2 border-t border-line-hair pr-2.5 pl-3.5",
        tone === "danger" ? "bg-danger/10" : "bg-status-attention-dim",
      )}
    >
      <span className="min-w-0 flex-1 truncate text-label text-fg">{children}</span>
      {actions}
    </div>
  );
}

/** 退出条（DeskStatePanes「进程已退出 · 代码 1 · 2 分钟前」）：「重新运行」起新进程，「关闭窗格」关掉。 */
export function PaneExitBar({
  code,
  at,
  rerunning,
  rerunError,
  onRerun,
  closeDisabled,
  onClose,
}: {
  code: number | null;
  at: number | null;
  rerunning: boolean;
  rerunError: boolean;
  onRerun: () => void;
  /** 终端页没有窗格可关时不给「关闭窗格」。 */
  closeDisabled?: boolean;
  onClose?: (() => void) | undefined;
}) {
  const now = useNow();
  return (
    <PaneStateBar
      slot="pane-exit"
      tone="danger"
      actions={
        <>
          <Button
            type="button"
            variant="outline"
            size="small"
            onClick={onRerun}
            disabled={rerunning}
            loading={rerunning}
          >
            重新运行
          </Button>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="small"
              disabled={closeDisabled}
              onClick={onClose}
            >
              关闭窗格
            </Button>
          )}
        </>
      }
    >
      {exitLabel(code, at, now)}
      {rerunError && <span className="text-danger"> · 没能重新运行，请重试</span>}
    </PaneStateBar>
  );
}

/** 失联条（DeskStatePanes「vps-tokyo 失联 3 分钟 · 这是失联前的画面」）：画面留着并调暗，「重试」重读电脑。 */
export function PaneLostBar({
  computer,
  since,
  retrying,
  onRetry,
}: {
  computer: string;
  since: number;
  retrying: boolean;
  onRetry: () => void;
}) {
  const now = useNow();
  return (
    <PaneStateBar
      slot="pane-lost-bar"
      tone="attention"
      role="status"
      actions={
        <Button
          type="button"
          variant="outline"
          size="small"
          onClick={onRetry}
          disabled={retrying}
          loading={retrying}
        >
          重试
        </Button>
      }
    >
      {lostLabel(computer, since, now)}
    </PaneStateBar>
  );
}
