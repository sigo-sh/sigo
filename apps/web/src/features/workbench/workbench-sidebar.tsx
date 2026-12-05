import type { TerminalDirectory, TerminalReference } from "@sigo/terminals/contract";
import { useSearch } from "@tanstack/react-router";
import { useState } from "react";

import { SplitSidebar } from "../../ui/index.ts";
import { useAccountBotInbox, useAccountBots, useBotsSidebarHidden } from "../bots/bots-api.ts";
import { buildBotsSidebarSection } from "../bots/bots-sidebar.tsx";
import { NewBotDialog } from "../bots/new-bot-dialog.tsx";
import { useInboxes } from "../inbox/inbox-api.ts";
import { InboxBadge, InboxPanel } from "../inbox/inbox-sidebar.tsx";
import { QueueModeDialog } from "../inbox/queue-mode-dialog.tsx";
import { CommandPalette } from "./command-palette.tsx";
import { ComputerFilter } from "./computer-filter.tsx";
import {
  mergeInboxes,
  useComputerFilter,
  useComputers,
  visibleComputers,
  type ComputerStatus,
} from "./computers.ts";
import { useLayoutLiveBatch, useLayoutPushAvailable } from "./layout-api.ts";
import { layoutReadable } from "./layout-status.ts";
import { useShortcut, useShortcutHint } from "./shortcuts.ts";
import { ComputerSpaces } from "./sidebar-spaces.tsx";
import { useTerminalSpaceNames } from "./terminal-spaces.ts";
import {
  SidebarCollapseButton,
  SidebarNewTerminalButton,
  SidebarSearchButton,
  WorkbenchFooter,
} from "./workbench-chrome.tsx";
import { useComputerClient, useWorkbench } from "./workbench-context.ts";
import { useWorkbenchOverlays } from "./workbench-overlays.tsx";

function LayoutLiveIndicator({
  environmentId,
  coreId,
  enabled,
}: {
  environmentId: string;
  coreId: string;
  enabled: boolean;
}) {
  const client = useComputerClient(environmentId);
  const live = useLayoutPushAvailable(client, coreId);
  return (
    <span
      hidden
      data-slot="layout-live"
      data-core={coreId}
      data-live={enabled && live ? "true" : "false"}
    />
  );
}

/** Mounted on the persistent sidebar layer so collapsing Spaces does not unmount it (SIGO-196): multiple local cores on one computer share a single `/api/layout/watch` stream. */
function ComputerLayoutLive({
  environmentId,
  cores,
  status,
}: {
  environmentId: string;
  cores: TerminalDirectory["cores"];
  status: ComputerStatus;
}) {
  const client = useComputerClient(environmentId);
  const watchableCoreIds = cores
    .filter((core) => layoutReadable(status, core.machine) && !core.machine)
    .map((core) => core.coreId);
  useLayoutLiveBatch(client, watchableCoreIds, watchableCoreIds.length > 0);
  return (
    <>
      {cores.map((core) => (
        <LayoutLiveIndicator
          key={core.coreId}
          environmentId={environmentId}
          coreId={core.coreId}
          enabled={layoutReadable(status, core.machine) && !core.machine}
        />
      ))}
    </>
  );
}

// DeskShell board sidebar (decisions 0055 / 0058): 52px header with collapse + new-terminal buttons,
// capsule Search bar, upper Spaces (max 45%), lower Inbox (fills remaining height), and 60px borderless footer.
// Both sections collapse and scroll independently; collapsed state is saved by the shell.
// Spaces group by computer (ComputerSpaces), not by core. When signed in, desktop aggregates all computers on the account (SIGO-112),
// and the "All computers" dropdown in the Spaces header filters Inbox, Spaces, and Cmd+K to a single computer.

export function WorkbenchSidebar({
  directory,
  directoryError,
  current,
  sidebarCollapsed,
  selectedSpace,
  selectedBotId,
  chrome,
  onCollapse,
}: {
  /** Directory of the main-area computer; desktop keeps the sidebar even when local core is unreachable so footer entries remain usable. */
  directory: TerminalDirectory | undefined;
  directoryError: boolean;
  /** Currently open terminal (standalone terminal page). */
  current: TerminalReference | undefined;
  sidebarCollapsed: boolean;
  /** Space displayed in the workbench main area; undefined on a terminal or Bot page. */
  selectedSpace: { environmentId: string; coreId: string; spaceId: string } | undefined;
  /** Currently open Bot conversation ID, if viewing a Bot page. */
  selectedBotId?: string | undefined;
  /** Footer entries and badge count provided by the platform shell. */
  chrome: {
    noticeCount: number;
    addPhone: boolean;
  };
  onCollapse: () => void;
}) {
  const workbench = useWorkbench();
  const desktop = workbench.host;
  const nextHint = useShortcutHint("next-attention", desktop);
  const { computers, signedIn } = useComputers(directory, directoryError);
  const { filter, setFilter } = useComputerFilter();
  const visible = visibleComputers(computers, signedIn ? filter : "all");
  const visibleEnvIds = visible.map(({ environmentId }) => environmentId);
  const inboxes = useInboxes(visibleEnvIds);
  const { bots, presenceByEnv } = useAccountBots(
    visibleEnvIds,
    visible.map((computer) => ({
      environmentId: computer.environmentId,
      name: computer.name,
      offline: computer.status === "offline",
      isCloud: computer.isCloud,
      cloudState: computer.cloudState,
      quotaExhausted: computer.quotaExhausted,
    })),
  );
  const { entries: botInboxTasks } = useAccountBotInbox(visibleEnvIds);
  const inbox = mergeInboxes(visible, inboxes);
  const hasQueueItems =
    botInboxTasks.some((entry) => entry.inboxGroup === "attention" && entry.pendingCard) ||
    (inbox.inbox?.entries ?? []).some((entry) => entry.group === "attention" && !entry.mark.muted);
  // Inbox row subtitles use a terminal -> Space mapping sharing the same layout queries as Spaces.
  const spaceNames = useTerminalSpaceNames(visible);
  const scope =
    visible.length === computers.length ? "All computers" : (visible[0]?.name ?? "All computers");
  const [botsOpen, setBotsOpen] = useState(true);
  const [inboxOpen, setInboxOpen] = useState(true);
  const [newBotOpen, setNewBotOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const { hidden: botsHidden, hide: hideBots, show: showBots } = useBotsSidebarHidden();
  const onlineLocalComputer = visible.find((c) => !c.isCloud && c.status === "online");
  const newBotTarget = onlineLocalComputer ??
    visible.find(({ local }) => local) ??
    visible[0] ?? { environmentId: workbench.environmentId, name: "This computer" };
  const { paletteOpen, paletteGeneration, openPalette, closePalette } = useWorkbenchOverlays();
  const settingsOpen = useSearch({ strict: false, select: (search) => !!search.settings });
  useShortcut("command-palette", () => {
    if (paletteOpen) closePalette();
    else return openPalette();
  });
  return (
    <aside
      className="workbench-sidebar"
      aria-label="Sidebar"
      aria-hidden={sidebarCollapsed || undefined}
    >
      <div className="workbench-sidebar-inner">
        {/* Top 52px row: desktop traffic lights sit on the left, collapse and new-terminal buttons on the right; empty space drags the window. */}
        <div className="workbench-titlebar">
          <SidebarCollapseButton onCollapse={onCollapse} />
          <SidebarNewTerminalButton />
        </div>
        <SidebarSearchButton onOpen={() => openPalette()} />
        {visible.map(({ environmentId, directory: shown, status }) => (
          <ComputerLayoutLive
            key={environmentId}
            environmentId={environmentId}
            cores={shown?.cores ?? []}
            status={status}
          />
        ))}
        <SplitSidebar
          aria-label={
            !botsHidden && bots.length > 0 ? "Bots, Spaces and Inbox" : "Inbox and Spaces"
          }
          leading={
            botsHidden
              ? undefined
              : buildBotsSidebarSection({
                  bots,
                  presenceByEnv,
                  selectedBotId,
                  open: botsOpen,
                  onOpenChange: setBotsOpen,
                  onNewBot: () => setNewBotOpen(true),
                  onHide: hideBots,
                })
          }
          top={{
            slot: "sidebar-spaces",
            title: "Spaces",
            // Hide computer filter when signed out because only the local computer exists.
            action: signedIn && (
              <ComputerFilter computers={computers} filter={filter} onChange={setFilter} />
            ),
            content: visible.some(({ directory: shown, local }) => shown || !local) ? (
              visible.map((computer, index) => (
                <ComputerSpaces
                  key={computer.environmentId}
                  computer={computer}
                  inboxEntries={inboxes[index]?.inbox?.entries ?? []}
                  selected={
                    computer.environmentId === selectedSpace?.environmentId
                      ? selectedSpace
                      : undefined
                  }
                />
              ))
            ) : (
              <p className="m-0 px-2 text-body-sm text-fg-subtle">
                No available core on this computer.
              </p>
            ),
          }}
          bottom={{
            slot: "sidebar-inbox",
            title: "Inbox",
            adornment: !inboxOpen && <InboxBadge state={inbox} botTasks={botInboxTasks} />,
            action: (
              <div className="flex items-center gap-1">
                {hasQueueItems && (
                  <button
                    type="button"
                    data-slot="inbox-queue-button"
                    title="Handle one by one"
                    onClick={() => setQueueOpen(true)}
                    className="inline-flex h-4.5 flex-none cursor-pointer items-center rounded-capsule border-0 bg-fill-regular px-2 text-caption font-medium text-fg-muted transition-colors outline-none hover:bg-fill-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-line-focus"
                  >
                    Handle one by one
                  </button>
                )}
                {nextHint && (
                  <kbd
                    title="Next needs you"
                    className="mr-1.5 inline-flex h-4.5 flex-none items-center rounded-capsule bg-fill-regular px-1.75 font-sans text-caption text-fg-subtle"
                  >
                    {nextHint}
                  </kbd>
                )}
              </div>
            ),
            open: inboxOpen,
            onOpenChange: setInboxOpen,
            // The Cmd+J handler lives in Inbox and must stay mounted while collapsed.
            keepMounted: true,
            content: (
              <InboxPanel
                state={inbox}
                botTasks={botInboxTasks}
                current={current}
                sidebarCollapsed={sidebarCollapsed}
                spaceNames={spaceNames}
                onReveal={() => setInboxOpen(true)}
              />
            ),
          }}
        />
        <WorkbenchFooter {...chrome} />
        <CommandPalette
          open={paletteOpen && !settingsOpen}
          generation={paletteGeneration}
          onOpenChange={closePalette}
          computers={visible}
          scope={scope}
          filtered={visible.length !== computers.length}
          entries={inbox.inbox?.entries ?? []}
          bots={bots}
          botsHidden={botsHidden}
          onNewBot={() => setNewBotOpen(true)}
          onShowBots={showBots}
          spaceNames={spaceNames}
          selectedSpace={
            selectedSpace && directory
              ? { environmentId: directory.environmentId, coreId: selectedSpace.coreId }
              : undefined
          }
        />
        <NewBotDialog
          open={newBotOpen}
          onOpenChange={setNewBotOpen}
          environmentId={newBotTarget.environmentId}
          computerName={newBotTarget.name}
          localOnline={Boolean(onlineLocalComputer)}
          onCreated={showBots}
        />
        <QueueModeDialog
          open={queueOpen}
          botTasks={botInboxTasks}
          terminalEntries={inbox.inbox?.entries ?? []}
          onClose={() => setQueueOpen(false)}
        />
      </div>
    </aside>
  );
}
