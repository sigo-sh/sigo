import type { RepositoryProjection } from "@sigo/environment/contract";
import type { LayoutNode } from "@sigo/layout/contract";
import type { ControlHolder, TerminalDirectory } from "@sigo/terminals/contract";
import { useMutation } from "@tanstack/react-query";
import { memo, useLayoutEffect, useRef, type ReactNode } from "react";

import { PaneCard } from "../../ui/index.ts";
import { rerunTerminal } from "../environment/environment-api.ts";
import { tabKey, type CanvasStage } from "./canvas-stage.ts";
import { useCoreLink } from "./core-link.ts";
import {
  findPane,
  focusedDivider,
  LayoutTree,
  type DividerTarget,
  type SplitPreview,
  type SplitResize,
} from "./layout-tree.tsx";
import {
  isMachineTargetIdentityMismatch,
  isMachineTargetOffline,
  machineTargetPaneBarText,
} from "./machine-target-status.ts";
import { PaneAttentionBar, PaneExitBar } from "./pane-chrome.tsx";
import { usePaneInbox } from "./pane-inbox.ts";
import { PaneContextMenu, PaneMenuButton, type PaneMenuProps } from "./pane-menu.tsx";
import { agentLabel } from "./pane-status.ts";
import { paneTerminals } from "./tab-status.ts";
import { TerminalObserver, type TargetLoss, type TerminalChrome } from "./terminal-observer.tsx";
import { countPanelCommit } from "./terminal-test-hooks.ts";
import { useNow } from "./use-now.ts";
import { usePaneFontSize } from "./use-pane-font-size.ts";
import { useComputerClient } from "./workbench-context.ts";
import type { PanePosition } from "./workspace-position.ts";
import { worktreeInfoAt } from "./worktree-rows.ts";

// Pane region of a Tab (one layout tree on the single-canvas stage). All Tabs of all Spaces stay mounted (ADR-0028), so switching only re-renders
// the outgoing and incoming foreground Tabs (SIGO-298): props here carry only this Tab's own values (focus, zoom, resize are constants for background Tabs),
// callbacks route through a stable `PaneActions` instance, and the component is wrapped in `memo` -- at 63 mounted terminals, a full-tree re-render takes 12-21 ms (production build,
// measured on daily core in `.scratch/sigo-282/real-core-bench`); React Compiler memoizes inside the component only and cannot prevent the parent from recreating elements for every Tab.

type Terminal = TerminalDirectory["cores"][number]["terminals"][number];
type Machine = NonNullable<TerminalDirectory["cores"][number]["machine"]>;

/** Pane operations on the workbench: the workbench swaps in the latest implementation on each commit while keeping the reference stable (so Tab panel memoization is not invalidated by callbacks). */
export interface PaneActionHandlers {
  focus(paneId: string): void;
  toggleZoom(paneId: string): void;
  split(direction: "right" | "down", paneId: string): void;
  close(paneId: string): void;
  end(paneId: string): void;
  viewers(paneId: string, viewers: readonly ControlHolder[]): void;
  startResize(root: LayoutNode, paneId: string): void;
  /** Adjust divider via keyboard (returns whether adjustment started). */
  adjust(target: DividerTarget, element: HTMLElement): boolean;
  resizeSplit(spaceId: string, tabId: string, change: SplitResize): void;
  refreshTerminals(): void;
  refreshLayout(): void;
}

const IDLE: PaneActionHandlers = {
  focus: () => undefined,
  toggleZoom: () => undefined,
  split: () => undefined,
  close: () => undefined,
  end: () => undefined,
  viewers: () => undefined,
  startResize: () => undefined,
  adjust: () => false,
  resizeSplit: () => undefined,
  refreshTerminals: () => undefined,
  refreshLayout: () => undefined,
};

export class PaneActions implements PaneActionHandlers {
  #handlers = IDLE;

  /** Called by the workbench on each commit (insertion phase) so subsequent events and child effects use this render's implementation. */
  update(handlers: PaneActionHandlers): void {
    this.#handlers = handlers;
  }

  focus = (paneId: string) => this.#handlers.focus(paneId);
  toggleZoom = (paneId: string) => this.#handlers.toggleZoom(paneId);
  split = (direction: "right" | "down", paneId: string) => this.#handlers.split(direction, paneId);
  close = (paneId: string) => this.#handlers.close(paneId);
  end = (paneId: string) => this.#handlers.end(paneId);
  viewers = (paneId: string, viewers: readonly ControlHolder[]) =>
    this.#handlers.viewers(paneId, viewers);
  startResize = (root: LayoutNode, paneId: string) => this.#handlers.startResize(root, paneId);
  adjust = (target: DividerTarget, element: HTMLElement) => this.#handlers.adjust(target, element);
  resizeSplit = (spaceId: string, tabId: string, change: SplitResize) =>
    this.#handlers.resizeSplit(spaceId, tabId, change);
  refreshTerminals = () => this.#handlers.refreshTerminals();
  refreshLayout = () => this.#handlers.refreshLayout();
}

/** Disabled reason for the agent terminal's Chat view: conversation log reading (ADR-0012 data layer) is not wired yet. */
const CHAT_NOT_CONNECTED_REASON = "Chat history is not available for this agent yet";

export interface TabPanelProps {
  environmentId: string;
  coreId: string;
  spaceId: string;
  tab: { id: string; root: LayoutNode };
  /** Single-canvas stage (SIGO-286): card positions for this tree are supplied by the layout engine. */
  stage: CanvasStage | undefined;
  layoutVersion: number | undefined;
  /** Whether this Tab is in the foreground. */
  visible: boolean;
  /** Foreground, page visible, and core connected: Panes can gain attention (take control). Always false for background Tabs. */
  live: boolean;
  /** Focused Pane of the foreground Tab; undefined for background Tabs. */
  focused: string | undefined;
  /** Zoomed Pane in the foreground Tab. */
  expanded: string | undefined;
  /** Foreground Tab and zoomable. */
  canZoom: boolean;
  /** Foreground Tab and divider-adjustable. */
  adjustable: boolean;
  splitPreview: SplitPreview | undefined;
  /** Layout cannot be edited (saving or unreadable). */
  disabled: boolean;
  terminals: readonly Terminal[];
  repository: RepositoryProjection | undefined;
  /** Number of recoveries after local core disconnects: rotate key to remount Panes. */
  recoveries: number;
  /** Target state when this core is an `hc machine` target: single-target disconnects only pause these Panes (SIGO-259). */
  machine: Machine | undefined;
  /** Number of recoveries after this machine target disconnects: rotate key on only these Panes to reattach. */
  machineRecoveries: number;
  actions: PaneActions;
}

export const WorkspaceTabPanel = memo(function WorkspaceTabPanel({
  environmentId,
  coreId,
  spaceId,
  tab,
  stage,
  layoutVersion,
  visible,
  live,
  focused,
  expanded,
  canZoom,
  adjustable,
  splitPreview,
  disabled,
  terminals,
  repository,
  recoveries,
  machine,
  machineRecoveries,
  actions,
}: TabPanelProps) {
  const host = useRef<HTMLDivElement>(null);
  const { root } = tab;
  // Single-canvas: hand the Tab tree, zoomed Pane, and visibility to the layout engine so cards and canvas reflow in the same task as React DOM commit.
  const key = tabKey(spaceId, tab.id);
  useLayoutEffect(() => {
    countPanelCommit(`${spaceId}:${tab.id}`);
    const element = host.current;
    if (!stage || !element) return;
    stage.setTab(key, { root, expanded, presented: visible, element });
  });
  useLayoutEffect(() => {
    if (!stage) return;
    return () => stage.removeTab(key);
  }, [stage, key]);
  const expected = paneTerminals((expanded && findPane(root, expanded)) || root).length;
  return (
    <div
      ref={host}
      className="workspace-tree"
      hidden={!visible}
      inert={!visible}
      aria-hidden={!visible || undefined}
      data-scene-expected={expected}
      data-scene-space={spaceId}
      data-scene-tab={tab.id}
      data-scene-layout={layoutVersion}
      data-panes={paneDensity(paneIds(root).length)}
      data-engine-layout=""
    >
      {/* Render panes only once the stage is ready (SIGO-339): the stage is created in the same synchronous commit after mounting the main region, before the first frame; panes mount directly in the flat engine-laid-out structure without mounting under another layout first. */}
      {stage && (
        <LayoutTree
          root={root}
          engine={{ stage, tab: key }}
          expanded={expanded}
          resizeDisabled={disabled}
          preview={splitPreview}
          onAdjust={(target, element) => adjustable && actions.adjust(target, element)}
          onResize={(change) => actions.resizeSplit(spaceId, tab.id, change)}
          renderPane={(node) => {
            const address = node.type === "block" ? node.content?.terminal : undefined;
            const viewportKey = `sigo:viewport:${JSON.stringify([environmentId, coreId, tab.id, node.id, address])}`;
            return (
              <WorkspacePane
                // Local core or this machine target recovered after disconnect: rotate key to remount and reconnect the Pane to the terminal stream.
                key={`${viewportKey}:${recoveries}:${machineRecoveries}`}
                viewportKey={viewportKey}
                node={node}
                reference={{ environmentId, coreId, address: address ?? "" }}
                entry={terminals.find((item) => item.address === address)}
                machineTarget={machine && { machine, recoveries: machineRecoveries }}
                repository={repository}
                focused={focused === node.id}
                pane={{ spaceId, tabId: tab.id, paneId: node.id }}
                expanded={expanded === node.id}
                zoomDisabled={!canZoom}
                onSplit={(direction) => actions.split(direction, node.id)}
                resize={
                  visible && !expanded
                    ? {
                        disabled: !adjustable || !focusedDivider(root, node.id),
                        onStart: () => actions.startResize(root, node.id),
                      }
                    : undefined
                }
                visible={live}
                onFocus={() => actions.focus(node.id)}
                onToggleExpand={() => actions.toggleZoom(node.id)}
                closeDisabled={disabled}
                onClose={() => actions.close(node.id)}
                onEnd={() => actions.end(node.id)}
                refreshTerminals={actions.refreshTerminals}
                refreshLayout={actions.refreshLayout}
                onViewers={(viewers) => actions.viewers(node.id, viewers)}
              />
            );
          }}
        />
      )}
    </div>
  );
});

function WorkspacePane({
  viewportKey,
  node,
  reference,
  entry,
  machineTarget,
  repository,
  focused,
  visible,
  pane,
  expanded,
  zoomDisabled,
  resize,
  onFocus,
  onToggleExpand,
  onSplit,
  closeDisabled,
  onClose,
  onEnd,
  refreshTerminals,
  refreshLayout,
  onViewers,
}: {
  viewportKey: string;
  node: LayoutNode;
  reference: { environmentId: string; coreId: string; address: string };
  entry: Terminal | undefined;
  /** Passed only when the Pane belongs to an `hc machine` target, for single-target disconnect isolation and independent recovery reattach. */
  machineTarget: { machine: Machine; recoveries: number } | undefined;
  /** Projection of the current Space's repository; supplies Worktree for the subtitle and upcoming F5 data. */
  repository: RepositoryProjection | undefined;
  focused: boolean;
  visible: boolean;
  pane: PanePosition;
  expanded: boolean;
  zoomDisabled: boolean;
  resize: { disabled: boolean; onStart: () => void } | undefined;
  onFocus: () => void;
  onToggleExpand: () => void;
  onSplit: (direction: "right" | "down") => void;
  closeDisabled: boolean;
  onClose: () => void;
  /** End the terminal (not just close the Pane). */
  onEnd: () => void;
  refreshTerminals: () => void;
  /** After rerun, Environment has replaced the Pane with a new terminal; re-read layout immediately. */
  refreshLayout: () => void;
  onViewers: (viewers: readonly ControlHolder[]) => void;
}) {
  const { address } = reference;
  const live = entry?.state === "live" && !!address;
  const font = usePaneFontSize(`${viewportKey}:font`, live && visible && focused);
  // Process has exited (DeskStatePanes): keep the screen and show exit code, Rerun, and Close pane in the footer.
  const exited = entry?.state === "finished" && !!address;
  const coreLink = useCoreLink();
  const now = useNow();
  const machine = machineTarget?.machine;
  const targetLoss: TargetLoss | undefined =
    machine && isMachineTargetOffline(machine)
      ? {
          scope: "machine_target",
          name: machine.name,
          state: machine.state,
          since: machine.since,
          message: machineTargetPaneBarText(machine, now),
          allowRetry: !isMachineTargetIdentityMismatch(machine),
          retry: refreshTerminals,
        }
      : undefined;
  const lost = Boolean(coreLink.computer) || Boolean(targetLoss);
  const client = useComputerClient(reference.environmentId);
  const rerun = useMutation({
    mutationFn: () => rerunTerminal(client, reference),
    // New terminal is written into layout by Environment: re-reading layout swaps the Pane to the new terminal (remounted via key), and refreshes the directory too.
    onSuccess: () => {
      refreshLayout();
      refreshTerminals();
    },
  });
  // Inbox entry: titlebar status icon, agent name, and Needs-you bar come from here; subscribes only to this terminal.
  const { entry: reported, attention } = usePaneInbox(reference);
  // Reported terminals use the foreground cwd from Inbox (tracks cd); regular terminals fall back to cwd from the directory.
  const worktreeInfo = worktreeInfoAt(repository, reported?.cwd ?? entry?.cwd);
  const metaParts = [agentLabel(reported?.agent ?? null), worktreeInfo?.name];
  if (worktreeInfo?.branch && worktreeInfo.branch !== worktreeInfo.name)
    metaParts.push(worktreeInfo.branch);
  const baseMeta = metaParts.filter((part): part is string => Boolean(part)).join(" · ");
  const title = node.title || reported?.title || entry?.name || entry?.title || address || "Pane";
  const menu: PaneMenuProps = {
    expanded,
    zoomDisabled,
    onToggleExpand,
    split: { disabled: closeDisabled, onSplit },
    ...(resize && { resize }),
    ...(live && { font }),
    ...(node.type === "block" && {
      close: { disabled: closeDisabled, onClose },
      end: { disabled: closeDisabled || !address, onEnd },
    }),
    // Chat view data layer (ADR-0012) is not wired yet: keep Chat disabled in the menu with a reason instead of hiding it.
    ...(live && {
      view: {
        current: "terminal",
        chatAvailable: false,
        reason: reported?.agent
          ? CHAT_NOT_CONNECTED_REASON
          : "Regular terminals have no chat history",
        onView: () => undefined,
      },
    }),
  };
  // Single-row header (aligned with Herdr App): agent mark, title, subtitle, status icon, control hint, and Pane menu on the far right; Terminal | Chat sits inside the menu.
  function frame(chrome: TerminalChrome | undefined, content: ReactNode) {
    const offline = !exited && lost && Boolean(chrome?.footer);
    return (
      <PaneContextMenu {...menu}>
        <PaneCard
          className="layout-pane"
          // Footer bar kind: stage borrows chrome insets from a matching appearance for never-shown background Panes so reserved sizes stay accurate (SIGO-296).
          data-pane-chrome={
            exited ? "exit" : chrome?.footer ? "footer" : attention ? "attention" : ""
          }
          focused={focused}
          status={exited ? "exited" : (reported?.group ?? "idle")}
          title={title}
          agent={reported ? (agentLabel(reported.agent) ?? "agent") : null}
          meta={
            offline
              ? (targetLoss?.name ?? coreLink.computer?.name ?? "")
              : (chrome?.otherInput ?? baseMeta)
          }
          offline={offline}
          // When the Pane menu closes, Radix returns focus to the trigger button; that is not the user focusing this Pane and would otherwise pull focus back after clicking another Pane.
          onFocusCapture={(event) => {
            if (!isPaneMenuTrigger(event.target)) onFocus();
          }}
          onPointerDownCapture={onFocus}
          actions={
            (chrome?.grid || chrome?.control) && (
              <>
                {chrome?.grid}
                {chrome?.control}
              </>
            )
          }
          menu={<PaneMenuButton {...menu} />}
          notice={chrome?.banner}
          footer={
            exited ? (
              <PaneExitBar
                code={entry.exitCode ?? null}
                at={entry.finishedAt ?? null}
                rerunning={rerun.isPending}
                rerunError={rerun.isError}
                onRerun={() => rerun.mutate()}
                closeDisabled={closeDisabled}
                onClose={onClose}
              />
            ) : (
              chrome?.footer || (attention && <PaneAttentionBar {...attention} />)
            )
          }
        >
          {content}
        </PaneCard>
      </PaneContextMenu>
    );
  }
  return live || exited ? (
    <TerminalObserver
      viewportKey={viewportKey}
      paneFontSize={font.size}
      reference={reference}
      title={title}
      inboxEntry={reported}
      onConnectionEnd={coreLink.probeEnvironment ?? refreshTerminals}
      frame={frame}
      cardFocused={focused}
      visible={visible}
      exited={exited}
      pane={pane}
      onViewers={onViewers}
      targetLoss={targetLoss}
      recovered={(machineTarget?.recoveries ?? 0) > 0}
    />
  ) : (
    frame(
      undefined,
      <p role="status">{address ? `Terminal unavailable (${address})` : "Empty pane"}</p>,
    )
  );
}

function isPaneMenuTrigger(target: EventTarget) {
  return target instanceof Element && target.closest("[data-pane-menu]") !== null;
}

/** Card spacing tier (decision 0022): tighten gaps above 4 Panes to preserve column count; a single Pane is still a card. */
function paneDensity(count: number): "cards" | "dense" {
  return count > 4 ? "dense" : "cards";
}

/** All Pane ids in the layout tree (depth-first). */
export function paneIds(node: LayoutNode): string[] {
  if (node.type === "row" || node.type === "column") return (node.children ?? []).flatMap(paneIds);
  return [node.id];
}
