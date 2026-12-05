import { shouldShowPlanBadge } from "@sigo/cloud-environments/headless";
import { sidebarActionLabel } from "@sigo/keymap";
import { skipToken, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { PanelLeft, Plus, Search, Settings } from "lucide-react";
import { useState } from "react";

import { cn } from "../../ui/index.ts";
import { AccountIcon } from "../account/account-chrome.tsx";
import { accountSessionQuery } from "../account/account-session.ts";
import { useCloudUsage } from "../cloud/cloud-api.ts";
import { useDesktopAccount } from "../desktop/use-desktop.ts";
import { AddPhoneFooterButton } from "../devices/desktop-add-phone.tsx";
import { useSettingsLink } from "../settings/use-settings-link.ts";
import { TabBarReveal, useSidebarPhase } from "./desk-shell.tsx";
import { runShortcut, useShortcutHint, useShortcutTargets } from "./shortcuts.ts";
import { useWorkbench } from "./workbench-context.ts";
import { useWorkbenchOverlays } from "./workbench-overlays.tsx";

// Sidebar chrome (DeskShell board, decisions 0055 / 0058): 52px header with collapse + new-terminal buttons,
// full-width Search capsule, and 60px borderless footer (signed-in account row or Add phone + Account + Settings).

const SIDEBAR_COLLAPSED_KEY = "sigo:sidebar-collapsed";
const HEADER_ICON_BUTTON =
  "grid size-7.5 flex-none cursor-pointer place-items-center rounded-capsule border-0 bg-transparent text-fg-muted hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none disabled:cursor-default disabled:opacity-40";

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
      data-sidebar-collapse=""
      aria-label={label}
      title={hint ? `${label} ${hint}` : label}
      onClick={onCollapse}
      className={HEADER_ICON_BUTTON}
    >
      <PanelLeft width={17} height={17} aria-hidden="true" />
    </button>
  );
}

/** New terminal (`+`) button at the far right of the sidebar top row (DeskShell board); delegates to the active `new-terminal` shortcut handler. */
export function SidebarNewTerminalButton() {
  const desktop = useWorkbench().host;
  const hint = useShortcutHint("new-terminal", desktop);
  const targets = useShortcutTargets();
  const target = targets.get("new-terminal");
  const available = Boolean(target?.available);
  return (
    <button
      type="button"
      aria-label="New terminal"
      title={hint ? `New terminal ${hint}` : "New terminal"}
      disabled={!available}
      onClick={() => runShortcut("new-terminal")}
      className={HEADER_ICON_BUTTON}
    >
      <Plus width={16} height={16} aria-hidden="true" />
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
      data-sidebar-expand=""
      aria-label={label}
      title={hint ? `${label} ${hint}` : label}
      onClick={onExpand}
      className={HEADER_ICON_BUTTON}
    >
      <PanelLeft width={17} height={17} aria-hidden="true" />
    </button>
  );
}

/** Capsule Search trigger below the sidebar top row: opens the command palette (DeskShell board). */
export function SidebarSearchButton({ onOpen }: { onOpen: () => void }) {
  const hint = useShortcutHint("command-palette");
  return (
    <div role="toolbar" aria-label="Workbench commands" className="flex-none px-3 pb-2.5">
      <button
        type="button"
        aria-label="Jump to terminal or Space"
        title="Open command palette"
        data-palette-trigger=""
        aria-haspopup="dialog"
        onClick={onOpen}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-capsule border-0 bg-fill-regular px-3 text-left text-body-lg text-fg-subtle hover:bg-fill-hover hover:text-fg-muted focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
      >
        <Search aria-hidden="true" className="size-3.75 flex-none" />
        <span className="min-w-0 flex-1 truncate">Search</span>
        {hint && <span className="flex-none text-label">{hint}</span>}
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
      className={HEADER_ICON_BUTTON}
    >
      <Search aria-hidden="true" className="size-3.75" />
    </button>
  );
}

/**
 * Leading tab-bar controls shown when the sidebar is collapsed (expand button plus Web command-palette trigger).
 * Stays mounted through the expanding transition so tabs glide monotonically without a frame-0 back-jump, then unmounts once settled.
 */
export function CollapsedTabLeading({
  onExpand,
  showPalette,
}: {
  onExpand: () => void;
  showPalette: boolean;
}) {
  const phase = useSidebarPhase();
  if (phase === "expanded") return null;
  return (
    <TabBarReveal exiting={phase === "expanding"} slot="sidebar-expand-slot">
      <SidebarExpandButton onExpand={onExpand} />
      {showPalette && <ToolbarPaletteButton />}
    </TabBarReveal>
  );
}

/** Signed-in account display name for the sidebar footer (Desktop IPC account or browser account session). */
function useFooterAccountName(): string | undefined {
  const workbench = useWorkbench();
  const desktopAccount = useDesktopAccount();
  const browserService = workbench.host ? undefined : workbench.service;
  const sessionOptions = browserService ? accountSessionQuery(browserService) : undefined;
  const browserSession = useQuery({
    queryKey: sessionOptions?.queryKey ?? ["account", "none"],
    queryFn: sessionOptions?.queryFn ?? skipToken,
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  if (workbench.host) {
    if (desktopAccount.data?.kind !== "signed_in") return undefined;
    return desktopAccount.data.account.name || desktopAccount.data.account.email || undefined;
  }
  const user = browserSession.data?.user;
  return user ? user.name || user.email || undefined : undefined;
}

/** Sidebar footer (DeskShell board, 60px, borderless): signed-in account row or Add phone + Account and devices + Settings. */
export function WorkbenchFooter({
  noticeCount,
  addPhone,
}: {
  /** Count of pending device notices (unconfirmed new devices and pending approval requests). */
  noticeCount: number;
  /** Only desktop and local browser include "Add phone". */
  addPhone: boolean;
}) {
  const account = useSettingsLink("account");
  const plan = useSettingsLink("plan");
  const settings = useSettingsLink();
  const desktop = useWorkbench().host;
  const accountName = useFooterAccountName();
  const cloudUsage = useCloudUsage();
  const planBadge = shouldShowPlanBadge({
    signedIn: cloudUsage.signedIn,
    cloudUsage: cloudUsage.data,
  });
  const accountLabel = noticeCount
    ? `Account and devices, ${noticeCount} pending ${noticeCount === 1 ? "device notice" : "device notices"}`
    : "Account and devices";
  const settingsTitle = desktop ? "Settings ⌘," : "Settings";
  const initial = accountName?.trim().slice(0, 1).toUpperCase() ?? "";
  return (
    <div
      aria-label="Footer"
      className="flex h-15 flex-none items-center gap-1 pr-3 pl-2.5"
      data-slot="workbench-footer"
    >
      {accountName ? (
        <>
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <Link
              {...account}
              aria-label={accountLabel}
              title="Account and devices"
              className="relative flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-row px-1.5 text-fg! no-underline hover:bg-fill-hover focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
            >
              <span
                aria-hidden="true"
                className="grid size-7.5 flex-none place-items-center rounded-capsule bg-fill-strong text-body font-semibold text-fg"
              >
                {initial}
              </span>
              <span className="min-w-0 truncate text-body-lg font-semibold">{accountName}</span>
              {noticeCount > 0 && (
                <span
                  aria-hidden="true"
                  data-slot="notice-dot"
                  className="absolute top-1.5 left-7 size-2 rounded-capsule bg-status-attention"
                />
              )}
            </Link>
            {planBadge && (
              <Link
                {...plan}
                data-slot="account-plan-badge"
                aria-label={`Plan and usage (${planBadge})`}
                title="Plan and usage"
                className="inline-flex h-5 flex-none items-center rounded-capsule bg-fill-strong px-2 text-caption font-semibold text-fg-muted! no-underline transition-colors hover:bg-fill-hover hover:text-fg! focus-visible:ring-2 focus-visible:ring-line-focus focus-visible:outline-none"
              >
                {planBadge}
              </Link>
            )}
          </div>
          {addPhone && <AddPhoneFooterButton iconOnly />}
        </>
      ) : (
        <>
          {addPhone && <AddPhoneFooterButton />}
          <Link
            {...account}
            aria-label={accountLabel}
            title="Account and devices"
            className={cn(
              HEADER_ICON_BUTTON,
              "relative text-fg-muted! no-underline",
              !addPhone && "flex-1",
            )}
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
        </>
      )}
      <Link
        {...settings}
        aria-label="Settings"
        title={settingsTitle}
        className={cn(
          HEADER_ICON_BUTTON,
          "text-fg-muted! no-underline",
          !addPhone && !accountName && "flex-1",
        )}
      >
        <Settings width={17} height={17} aria-hidden="true" />
      </Link>
    </div>
  );
}
