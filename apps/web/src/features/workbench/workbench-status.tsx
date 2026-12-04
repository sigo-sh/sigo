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

// G7 (SIGO-115, DeskShell decision 0055 revision): bottom status bar with online computers, observer presence, focused branch, and shortcut hints.

/**
 * Status bar shows "N computers online", observer presence ("iPhone is observing"), the focused terminal's "worktree · branch", and Cmd+J / Cmd+K hints (DeskShell board).
 * Online count uses the same computer list as the sidebar: excludes local core loss or a disconnected main computer.
 * `pnpm dev` prepends a dev instance badge before the shortcut hints (SIGO-161, dev-only outside the board).
 */
const EMPTY_VIEWERS: readonly string[] = [];

export function WorkbenchStatusBar({
  directory,
  viewers = EMPTY_VIEWERS,
  branch,
}: {
  /** Directory of the main-area computer; undefined when unreadable (sidebar still lists other computers). */
  directory: TerminalDirectory | undefined;
  /** Other devices observing terminals in the active tab or standalone terminal view. */
  viewers?: readonly string[];
  /** Worktree and branch of the focused terminal; omitted when no terminal is focused or outside a repository. */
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
      <ViewerPresence names={viewers} />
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

/** "iPhone is observing" indicator in the bottom status bar (decision 0055 revision): lists other devices viewing terminals in the selected tab; renders nothing when empty. */
export function ViewerPresence({ names }: { names: readonly string[] }) {
  const label = viewersLabel(names);
  if (!label) return null;
  return (
    <span
      data-slot="viewer-presence"
      title={names.join(", ")}
      className="flex min-w-0 flex-none items-center gap-1.25 text-fg-subtle"
    >
      <Eye aria-hidden="true" className="size-3 flex-none" />
      <span className="truncate">{label}</span>
    </span>
  );
}
