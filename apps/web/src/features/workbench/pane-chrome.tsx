import type { ControlHolder, InboxGroup, TerminalGrid } from "@sigo/terminals/contract";
import { CircleX, Keyboard, Smartphone } from "lucide-react";
import type { ReactNode } from "react";

import { Button, cn, Kbd, StatusDot } from "../../ui/index.ts";
import { useDesktopBridge } from "../desktop/use-desktop-bridge.ts";
import {
  exitLabel,
  holderName,
  lostLabel,
  otherControlLabel,
  takeoverLabel,
  waitedLabel,
} from "./pane-status.ts";
import { shortcutActive, shortcutHint } from "./shortcuts.ts";
import { useNow } from "./use-now.ts";

// 窗格标题栏的各项与等你回复条（Main 画板「窗格标题栏」「等你回复条」，路线文档 G3）。

/**
 * 标题栏左半：状态图标、标题、副标题（agent 名 · worktree，Main 画板 G3/F5）。进程已退出时状态图标换成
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
          className="size-3 flex-none fill-destructive text-card"
        />
      ) : condition?.kind === "lost" ? (
        <span
          data-slot="pane-lost"
          aria-label="电脑失联"
          className="size-2 flex-none rounded-full border border-text-3"
        />
      ) : (
        <StatusDot status={status} />
      )}
      <span data-slot="pane-title" className="truncate">
        {title}
      </span>
      {subtitle && (
        <span data-slot="pane-subtitle" className="truncate font-normal text-text-3">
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
      className="font-mono text-caption text-text-3 tabular-nums"
    >
      {grid.cols}×{grid.rows}
    </span>
  );
}

export type PaneConnection = "connecting" | "viewing" | "unavailable" | "closed" | "error";

/**
 * 控制胶囊：自己在操作时写「本机操作中」；别处在操作时写「<设备名> 操作中 · 只读」并给「接管」；
 * 没人在操作时写「只读」并给「接管」（画板里空闲窗格不画胶囊，接管入口需要留着，见票的偏差）。
 * 连接断开时给「重新连接」。状态文字是这个终端唯一的 `role="status"`。
 */
export function ControlPill({
  connection,
  writable,
  owner,
  holder,
  taking,
  onTake,
  onRetry,
}: {
  connection: PaneConnection;
  writable: boolean;
  owner: "none" | "self" | "other";
  holder: ControlHolder | undefined;
  taking: boolean;
  onTake: () => void;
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
      <span role="status" className="text-caption text-text-3">
        正在打开…
      </span>
    );
  if (writable)
    return (
      <span
        role="status"
        data-slot="control-pill"
        className="flex h-5.5 items-center gap-1 rounded-full bg-accent-dim px-2 text-caption font-medium text-accent"
      >
        <Keyboard aria-hidden="true" className="size-3" />
        本机操作中
      </span>
    );
  return (
    <>
      <span role="status" data-slot="control-pill" className="text-caption text-text-3">
        {owner === "other" ? otherControlLabel(holderName(holder, Boolean(desktop))) : "只读"}
      </span>
      <Button
        type="button"
        variant="secondary"
        size="small"
        onClick={onTake}
        disabled={taking}
        loading={taking}
      >
        {taking ? "接管中…" : "接管"}
      </Button>
    </>
  );
}

/** 等你回复条：窗格底部，「等你回复 · N 分钟 / 还有 N 个在等你 / ⌘J 下一个」。 */
export function PaneAttentionBar({ since, others }: { since: number | null; others: number }) {
  const now = useNow();
  const waited = waitedLabel(since, now);
  return (
    <div
      data-slot="pane-attention"
      className="flex h-8.5 flex-none items-center gap-2.5 border-t border-hair bg-status-attention-dim px-3.5 text-label font-medium text-status-attention"
    >
      <span>{waited ? `等你回复 · ${waited}` : "等你回复"}</span>
      <span className="flex-1" />
      {others > 0 && <span className="font-normal text-text-3">还有 {others} 个在等你</span>}
      <Kbd>{shortcutHint("next-attention")} 下一个</Kbd>
    </div>
  );
}

/**
 * 接管提示（DeskStatePanes「iPhone 17 Pro 刚接管了这个终端」）：本窗格在操作时被别处接管，挂在标题栏下方，
 * 接回或别处放手后消失。「接回来」后的键位只有桌面写（Web 上 ⌘⇧T 留给浏览器）。
 */
export function TakeoverBanner({
  holder,
  undelivered,
  reclaiming,
  onReclaim,
}: {
  holder: ControlHolder | undefined;
  /** 被接管时没送达的那次输入；没有时不写这一句。 */
  undelivered: string | undefined;
  reclaiming: boolean;
  onReclaim: () => void;
}) {
  const desktop = useDesktopBridge();
  const name = holderName(holder, Boolean(desktop));
  return (
    <div
      role="alert"
      data-slot="pane-takeover"
      className="flex flex-none items-center gap-3 border-b border-hair bg-accent-dim px-3.5 py-2.5 text-body"
    >
      <Smartphone aria-hidden="true" className="size-4 flex-none text-accent" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{takeoverLabel(name)}</span>
        <span className="text-text-2 text-label">
          {undelivered && (
            <>
              你最后按的 <kbd className="font-mono">{undelivered}</kbd> 没有送达。
            </>
          )}
          画面现在按对方的尺寸排版。
        </span>
      </span>
      <Button
        type="button"
        variant="primary"
        size="small"
        onClick={onReclaim}
        disabled={reclaiming}
        loading={reclaiming}
      >
        接回来
        {shortcutActive("reclaim-control", Boolean(desktop)) && (
          <span className="opacity-60">{shortcutHint("reclaim-control")}</span>
        )}
      </Button>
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
        "flex h-10 flex-none items-center gap-2 border-t border-hair pr-2.5 pl-3.5",
        tone === "danger" ? "bg-destructive/10" : "bg-status-attention-dim",
      )}
    >
      <span className="min-w-0 flex-1 truncate text-label text-foreground">{children}</span>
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
      {rerunError && <span className="text-destructive"> · 没能重新运行，请重试</span>}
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
