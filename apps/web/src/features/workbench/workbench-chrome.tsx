import { sidebarActionLabel } from "@sigo/keymap";
import { Link } from "@tanstack/react-router";
import { PanelLeft, Search, Settings } from "lucide-react";
import { useState } from "react";

import { cn, Kbd } from "../../ui/index.ts";
import { AccountIcon } from "../account/account-chrome.tsx";
import { AddPhoneFooterButton } from "../devices/desktop-add-phone.tsx";
import { useSettingsLink } from "../settings/use-settings-link.ts";
import { useShortcutHint } from "./shortcuts.ts";
import { useWorkbenchOverlays } from "./workbench-overlays.tsx";

// Sidebar chrome (MainCards board F1): top collapse button, three footer entries, and per-device collapsed state persistence.
// Shared by desktop and Web; desktop has system traffic lights on the top row and the Add phone button from the desktop shell.

const SIDEBAR_COLLAPSED_KEY = "sigo:sidebar-collapsed";
const SIDEBAR_FOOTER_ITEM =
  "flex h-7.5 items-center gap-2 rounded-row px-2 text-body-sm text-fg-muted hover:bg-fill-hover";

function readStoredCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "true";
  } catch {
    // Storage disabled: default to expanded for this session.
    return false;
  }
}

/**
 * Whether the sidebar is collapsed; persisted per device in `localStorage` (`sigo:sidebar-collapsed`) across refreshes and restarts.
 * Desktop renderer and Web have separate origins/session partitions, so one key is effectively per device.
 */
export function useSidebarCollapsed() {
  const [collapsed, setCollapsed] = useState(readStoredCollapsed);
  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(next));
    } catch {
      // If persistence fails, it simply reopens expanded on restart without blocking this collapse.
    }
  }
  return { collapsed, toggle };
}

/** Collapse button on the right of the sidebar top row; desktop traffic lights sit on the left of the same row. */
export function SidebarCollapseButton({ onCollapse }: { onCollapse: () => void }) {
  const hint = useShortcutHint("toggle-sidebar");
  const label = sidebarActionLabel(false);
  return (
    <button
      type="button"
      aria-label={label}
      title={hint ? `${label} ${hint}` : label}
      onClick={onCollapse}
      className="grid size-7 place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle hover:bg-fill-hover"
    >
      <PanelLeft width={16} height={16} aria-hidden="true" />
    </button>
  );
}

/** Expand button shown at the far left of the tab bar when the sidebar is collapsed. */
export function SidebarExpandButton({ onExpand }: { onExpand: () => void }) {
  const hint = useShortcutHint("toggle-sidebar");
  const label = sidebarActionLabel(true);
  return (
    <button
      type="button"
      aria-label={label}
      title={hint ? `${label} ${hint}` : label}
      onClick={onExpand}
      className="grid size-7 flex-none place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle hover:bg-fill-hover"
    >
      <PanelLeft width={16} height={16} aria-hidden="true" />
    </button>
  );
}

/** "Jump to terminal or Space" trigger below the sidebar top row: opens the command palette (MainCards board F3). */
export function SidebarSearchButton({ onOpen }: { onOpen: () => void }) {
  const hint = useShortcutHint("command-palette");
  return (
    <div role="toolbar" aria-label="Workbench commands" className="flex-none px-2 pb-1">
      <button
        type="button"
        aria-label="Jump to terminal or Space"
        title="Open command palette"
        data-palette-trigger=""
        aria-haspopup="dialog"
        onClick={onOpen}
        className="flex h-7.5 w-full items-center gap-2 rounded-capsule border border-line-hair bg-surface-card px-2 text-left text-body-sm text-fg-subtle hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
      >
        <Search aria-hidden="true" className="size-3.5 flex-none" />
        <span className="min-w-0 flex-1 truncate">Jump to terminal or Space</span>
        {hint && <Kbd>{hint}</Kbd>}
      </button>
    </div>
  );
}

/** Opens the command palette directly when the sidebar is hidden. */
export function ToolbarPaletteButton() {
  const { openPalette } = useWorkbenchOverlays();
  return (
    <button
      type="button"
      data-palette-trigger=""
      aria-label="Open command palette"
      aria-haspopup="dialog"
      onClick={() => openPalette()}
      className="grid size-7 flex-none place-items-center rounded-capsule border-0 bg-transparent text-fg-subtle hover:bg-fill-hover"
    >
      <Search aria-hidden="true" className="size-3.5" />
    </button>
  );
}

/** Sidebar footer: Add phone (desktop), Account and devices, and Settings. */
export function WorkbenchFooter({
  noticeCount,
  addPhone,
}: {
  /** Count of pending device notices (unconfirmed new devices and pending approval requests). */
  noticeCount: number;
  /** Only desktop includes "Add phone". */
  addPhone: boolean;
}) {
  const account = useSettingsLink("account");
  const settings = useSettingsLink();
  const accountLabel = noticeCount
    ? `Account and devices, ${noticeCount} pending ${noticeCount === 1 ? "device notice" : "device notices"}`
    : "Account and devices";
  return (
    <div
      aria-label="Footer"
      className="flex flex-none gap-0.5 border-t border-line-hair p-2"
      data-slot="workbench-footer"
    >
      {addPhone && <AddPhoneFooterButton />}
      <Link
        {...account}
        aria-label={accountLabel}
        title="Account and devices"
        className={cn(SIDEBAR_FOOTER_ITEM, "relative", !addPhone && "flex-1")}
      >
        <AccountIcon />
        {noticeCount > 0 && (
          <span
            aria-hidden="true"
            data-slot="notice-dot"
            className="absolute top-1 right-1 size-2 rounded-capsule bg-status-attention"
          />
        )}
      </Link>
      <Link
        {...settings}
        aria-label="Settings"
        title="Settings"
        className={cn(SIDEBAR_FOOTER_ITEM, "justify-center px-0", addPhone ? "w-7.5" : "flex-1")}
      >
        <Settings width={15} height={15} aria-hidden="true" />
      </Link>
    </div>
  );
}
