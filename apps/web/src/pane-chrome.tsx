import type { ControlHolder, InboxGroup, TerminalGrid } from "@sigo/terminals/contract";
import { Keyboard } from "lucide-react";

import { desktopWorkbench } from "./desktop-workbench.ts";
import { holderName, otherControlLabel, waitedLabel } from "./pane-status.ts";
import { shortcutHint } from "./shortcuts.ts";
import { Button, Kbd, StatusDot } from "./ui/index.ts";
import { useNow } from "./use-now.ts";

// 窗格标题栏的各项与等你回复条（Main 画板「窗格标题栏」「等你回复条」，路线文档 G3）。

/** 标题栏左半：状态图标、标题、副标题（agent 名 · worktree，Main 画板 G3/F5）。 */
export function PaneHeading({
  status,
  title,
  agent,
  worktree,
}: {
  /** Inbox 分组；没上报过状态的终端按空闲画。 */
  status: InboxGroup;
  title: string;
  agent: string | null;
  /** 终端 cwd 所在的工作树目录名；没有仓库投影或不在工作树里时为 null。 */
  worktree: string | null;
}) {
  const subtitle = [agent, worktree].filter((part): part is string => Boolean(part)).join(" · ");
  return (
    <span className="flex min-w-0 items-center gap-2">
      <StatusDot status={status} />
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
        {owner === "other"
          ? otherControlLabel(holderName(holder, Boolean(desktopWorkbench)))
          : "只读"}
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
