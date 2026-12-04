import type { TerminalDirectory } from "@sigo/terminals/contract";
import { Eye } from "lucide-react";

import { StatusDot } from "../../ui/index.ts";
import { devInstance } from "../environment/dev-instance.ts";
import { useComputers } from "./computers.ts";
import { useCoreLink } from "./core-link.ts";
import { isDirectoryStale } from "./directory-freshness.ts";
import { useShortcutHint } from "./shortcuts.ts";
import { onlineLabel, viewersLabel } from "./viewer-presence.ts";
import { useWorkbench } from "./workbench-context.ts";

// G7（SIGO-115）：MainCards 画板底部状态栏和标签栏右侧的在场胶囊。

/**
 * 状态栏依次是「N 台电脑在线」、焦点终端的「worktree · 分支」、⌘J 和 ⌘K 提示（MainCards 画板）。
 * 在线数取侧栏同一份电脑列表：本机 core 断开或主区那台电脑失联时不算在线。
 * `pnpm dev` 页面在提示前多一段开发实例名（SIGO-161，画板之外的开发标记）。
 */
export function WorkbenchStatusBar({
  directory,
  branch,
}: {
  /** 主区那台电脑的目录；读不到时为空（侧栏照常列出其他电脑）。 */
  directory: TerminalDirectory | undefined;
  /** 焦点终端所在工作树和分支；没有焦点终端或不在仓库里时不写。 */
  branch?: string | undefined;
}) {
  const { computers } = useComputers(directory);
  const coreLink = useCoreLink();
  const desktop = useWorkbench().host;
  const nextHint = useShortcutHint("next-attention", desktop);
  const paletteHint = useShortcutHint("command-palette", desktop);
  const online = computers.filter(
    ({ status, current }) => status === "online" && !(current && coreLink.lost),
  ).length;
  return (
    <footer className="workbench-status" aria-label="Status bar">
      <span data-slot="status-online" className="flex items-center gap-1.5">
        <StatusDot status={online ? "done" : "idle"} variant="dot" />
        {onlineLabel(online)}
      </span>
      {isDirectoryStale(directory) && (
        <span
          role="status"
          data-slot="status-directory-freshness"
          data-freshness={directory?.freshness}
          className="flex-none text-fg-muted"
        >
          Directory syncing
        </span>
      )}
      {branch && (
        <span data-slot="status-branch" className="min-w-0 truncate">
          {branch}
        </span>
      )}
      <span className="flex-1" />
      {devInstance && (
        <span
          data-slot="status-dev-instance"
          title={devInstance.branch}
          className="min-w-0 truncate text-fg-muted"
        >
          Dev · {devInstance.name}
        </span>
      )}
      {nextHint && <span className="flex-none">{nextHint} Next needs you</span>}
      {paletteHint && <span className="flex-none">{paletteHint} Commands</span>}
    </footer>
  );
}

/** 标签栏右侧的「iPhone 正在查看」：选中标签里的终端此刻还有谁开着；没人时不占位。 */
export function ViewerPresence({ names }: { names: readonly string[] }) {
  const label = viewersLabel(names);
  if (!label) return null;
  return (
    <span
      data-slot="viewer-presence"
      title={names.join(", ")}
      className="flex h-6.5 min-w-0 flex-none items-center gap-1.5 rounded-capsule bg-fill-hover px-2.5 text-body-sm text-fg-muted"
    >
      <Eye aria-hidden="true" className="size-3.5 flex-none" />
      <span className="truncate">{label}</span>
    </span>
  );
}
