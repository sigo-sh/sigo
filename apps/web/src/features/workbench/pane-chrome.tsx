import type { ControlHolder, TerminalGrid } from "@sigo/terminals/contract";
import { Smartphone } from "lucide-react";
import type { ReactNode } from "react";

import { Button, Kbd } from "../../ui/index.ts";
import {
  exitLabel,
  holderName,
  lostLabel,
  otherInputLabel,
  otherInputNoticeLabel,
  waitedLabel,
} from "./pane-status.ts";
import { useShortcutHint } from "./shortcuts.ts";
import { useNow } from "./use-now.ts";
import { useWorkbench } from "./workbench-context.ts";

// 窗格卡片（PaneCard）头部右侧的各项、提示条和底部条（PaneCard 画板，路线文档 G3）。

/**
 * core 实际的 `列×行`：只读时是别人定的尺寸，操作中是按本窗格算出并被 core 接受的尺寸。
 * 窗格标题栏对齐 Herdr App 不显示它，只留给读屏；单个终端页仍然可见。
 */
export function PaneGrid({ grid, hidden = false }: { grid: TerminalGrid; hidden?: boolean }) {
  return (
    <span
      data-slot="pane-grid"
      aria-label={`${grid.cols} columns, ${grid.rows} rows`}
      className={hidden ? "sr-only" : "font-mono text-caption text-fg-subtle tabular-nums"}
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
  const onThisComputer = useWorkbench().localEnvironmentId !== undefined;
  if (connection === "closed" || connection === "error")
    return (
      <Button type="button" variant="secondary" size="small" onClick={onRetry}>
        Reconnect terminal
      </Button>
    );
  if (connection === "unavailable") return null;
  if (connection === "connecting")
    return (
      <span role="status" className="text-caption text-fg-subtle">
        Opening…
      </span>
    );
  if (!otherInput) return null;
  const label = otherInputLabel(holderName(otherInput.holder, onThisComputer));
  return (
    <span data-slot="pane-other-input" title={label} className="text-caption text-fg-subtle">
      {label}
    </span>
  );
}

/** 等你回复条：窗格底部，「等你回复 · N 分钟 / 还有 N 个在等你 / ⌘J 下一个」。 */
export function PaneAttentionBar({ since, others }: { since: number | null; others: number }) {
  const now = useNow();
  const desktop = useWorkbench().host;
  const nextHint = useShortcutHint("next-attention", desktop);
  const waited = waitedLabel(since, now);
  return (
    <div
      data-slot="pane-attention"
      className="flex h-8.5 flex-none items-center gap-2.5 border-t border-line-hair bg-status-attention-dim px-3.5 text-label font-medium text-status-attention"
    >
      <span>{waited ? `Waiting for reply · ${waited}` : "Waiting for reply"}</span>
      <span className="flex-1" />
      {others > 0 && (
        <span className="font-normal text-fg-subtle">
          {others === 1 ? "1 more needs you" : `${others} more need you`}
        </span>
      )}
      {nextHint && <Kbd>{nextHint} Next</Kbd>}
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
  undelivered?: string | undefined;
}) {
  const name = holderName(holder, useWorkbench().localEnvironmentId !== undefined);
  return (
    <div
      role="alert"
      data-slot="pane-takeover"
      className="flex flex-none items-start gap-2.5 border-b border-line-hair bg-fill-segment px-3.5 py-2.5 text-body"
    >
      <Smartphone aria-hidden="true" className="mt-px size-4 flex-none text-fg-muted" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{otherInputNoticeLabel(name)}</span>
        <span className="text-label text-fg-muted">
          {undelivered && (
            <>
              Your last keypress <kbd className="font-mono">{undelivered}</kbd> was not
              delivered.{" "}
            </>
          )}
          The view now lays out at the other device&apos;s size; type here to switch back to this
          computer&apos;s size.
        </span>
      </span>
    </div>
  );
}

/** 窗格底部的一条异常说明（退出、失联）：左边一句话，右边按钮，`fill-segment` 底，和等你回复条同位。 */
function PaneStateBar({
  slot,
  role,
  scope,
  target,
  state,
  children,
  actions,
}: {
  slot: string;
  role?: "status";
  scope?: string | undefined;
  target?: string | undefined;
  state?: string | undefined;
  children: ReactNode;
  actions: ReactNode;
}) {
  return (
    <div
      data-slot={slot}
      data-scope={scope}
      data-target={target}
      data-state={state}
      {...(role && { role })}
      className="flex h-10 flex-none items-center gap-2 border-t border-line-hair bg-fill-segment pr-2 pl-3.5"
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
            Rerun
          </Button>
          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="small"
              disabled={closeDisabled}
              onClick={onClose}
            >
              Close pane
            </Button>
          )}
        </>
      }
    >
      {exitLabel(code, at, now)}
      {rerunError && <span className="text-danger"> · Could not rerun; please try again</span>}
    </PaneStateBar>
  );
}

/** 失联条（DeskStatePanes「vps-tokyo 失联 3 分钟 · 这是失联前的画面」）：画面留着并调暗，「重试」重读目标。 */
export function PaneLostBar({
  computer,
  since,
  retrying,
  onRetry,
  message,
  allowRetry = true,
  scope,
  target,
  state,
}: {
  computer: string;
  since: number;
  retrying: boolean;
  onRetry: () => void;
  /** 机器目标单点故障时覆写明确范围文案（区分机器目标掉线与身份变化）。 */
  message?: string | undefined;
  /** 身份变化等拒绝静默绑定的场景下隐藏重试按钮。 */
  allowRetry?: boolean | undefined;
  scope?: string | undefined;
  target?: string | undefined;
  state?: string | undefined;
}) {
  const now = useNow();
  return (
    <PaneStateBar
      slot="pane-lost-bar"
      role="status"
      scope={scope}
      target={target}
      state={state}
      actions={
        allowRetry ? (
          <Button
            type="button"
            variant="outline"
            size="small"
            onClick={onRetry}
            disabled={retrying}
            loading={retrying}
          >
            Retry
          </Button>
        ) : null
      }
    >
      {message ?? lostLabel(computer, since, now)}
    </PaneStateBar>
  );
}
