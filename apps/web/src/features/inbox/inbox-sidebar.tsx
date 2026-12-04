import {
  arrangeInbox,
  nextAttention,
  partitionSnoozed,
  sameTerminalReference,
  type InboxEntry,
  type InboxMarkAction,
  type InboxGroup,
  type InboxSection,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { Link } from "@tanstack/react-router";
import { ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";

import { AgentMark, StatusDot, statusLabel, UnreadTitle } from "../../ui/index.ts";
import { terminalLink } from "../terminals/terminal-links.ts";
import { useFocusedTerminal } from "../workbench/focused-terminal.ts";
import { agentLabel, waitingEntries } from "../workbench/pane-status.ts";
import { useInboxRowSelected } from "../workbench/pending-choice.ts";
import { useShortcut } from "../workbench/shortcuts.ts";
import { terminalSpaceKey } from "../workbench/terminal-spaces.ts";
import { useNow } from "../workbench/use-now.ts";
import { useOpenScene } from "../workbench/use-open-scene.ts";
import { useTerminalChosen } from "../workbench/use-workbench-selection.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import type { InboxState } from "./inbox-api.ts";
import { applyMark, InboxEntryMenu, MutedBadge } from "./inbox-entry-menu.tsx";
import { useInboxNavigation } from "./use-inbox-navigation.ts";

// Sidebar Inbox from the MainCards board: four status sections (colors come exclusively from status-* tokens via
// StatusDot / statusTone), each independently collapsible, with helper agents nested under parent entries and
// unread titles bolded (UnreadTitle). Read, snooze, and mute states come from Environment-side Inbox marks (`mark`
// on each entry) so all Trusted devices stay consistent; snoozed entries move to a collapsed row and return to
// unread when their timer expires on the Environment.

function entryKey({ reference }: { reference: TerminalReference }) {
  return JSON.stringify([reference.environmentId, reference.coreId, reference.address]);
}

/**
 * Marks an entry as read when opened (still opens if marking fails; retries next open). The entry may reside on
 * another computer (SIGO-112), so the link targets that computer's workbench for in-app router navigation.
 */
function useReadOnOpen() {
  const client = useWorkbench();
  return (entry: InboxEntry | undefined) => {
    if (entry && !entry.mark.read && entry.group !== "done")
      applyMark(client, entry, "read", () => undefined);
  };
}

function elapsed(since: number | null, now: number) {
  if (since === null) return "";
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / (24 * 60))}d`;
}

function folderName(cwd: string | null) {
  return cwd?.split("/").findLast(Boolean) ?? "";
}

type OpenEntry = (event: MouseEvent, entry: InboxEntry) => void;

interface CurrentInboxItem {
  reference: TerminalReference;
  marker: "page" | "true";
}

function currentMarker(current: CurrentInboxItem | undefined, reference: TerminalReference) {
  return current && sameTerminalReference(current.reference, reference)
    ? current.marker
    : undefined;
}

/**
 * Screen readers follow the committed scene; background highlight follows the pending selection on the next frame
 * after click (ADR-0025 revision). When local presentation switches in place, each row subscribes only to whether
 * it is about to receive focus (SIGO-290), updating immediately on click and following the focused terminal once registered.
 */
function useRowCurrent(current: CurrentInboxItem | undefined, reference: TerminalReference) {
  const marker = currentMarker(current, reference);
  const chosen = useTerminalChosen(reference, marker !== undefined);
  const selected = useInboxRowSelected(reference, chosen);
  return { "aria-current": marker, "data-selected": selected || undefined };
}

interface RowProps {
  entry: InboxEntry;
  current: CurrentInboxItem | undefined;
  now: number;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
  onOpen: OpenEntry;
  /** Name of the Space containing this terminal (F4); undefined if not in any Pane, falling back to directory name. */
  spaceNames: ReadonlyMap<string, string>;
}

function EntryRow({ entry, current, now, onMark, onOpen, spaceNames }: RowProps) {
  const spaceName = spaceNames.get(
    terminalSpaceKey(entry.reference.coreId, entry.reference.address),
  );
  const message = entry.group === "attention" ? entry.message : null;
  const unread = !entry.mark.read;
  const selection = useRowCurrent(current, entry.reference);
  const tip = message ? `${entry.title}: ${message}` : entry.title;
  return (
    <div className="group relative flex items-center">
      <Link
        {...terminalLink(entry.reference)}
        data-slot="inbox-row"
        data-inbox-entry={entryKey(entry)}
        data-group={entry.group}
        data-unread={unread}
        title={tip}
        aria-description={message ?? undefined}
        {...selection}
        onClick={(event) => onOpen(event, entry)}
        className="flex h-7.5 min-w-0 flex-1 items-center gap-2 rounded-row px-2 text-body text-fg no-underline hover:bg-fill-hover data-selected:bg-fill-selected"
      >
        <AgentMark agent={agentLabel(entry.agent)} fallback="agent" />
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <UnreadTitle
            data-slot="inbox-title"
            unread={unread}
            className={unread ? "text-fg" : "text-fg-muted"}
          >
            {entry.title}
          </UnreadTitle>
          {entry.mark.muted && <MutedBadge />}
          <span data-slot="inbox-space" className="max-w-[45%] flex-none truncate text-fg-subtle">
            {spaceName ?? folderName(entry.cwd)}
          </span>
        </span>
        <span
          className={
            entry.group === "idle"
              ? "flex-none text-caption leading-4.5 text-fg-subtle transition-opacity group-focus-within:opacity-0 group-hover:opacity-0"
              : "flex-none text-caption leading-4.5 text-fg-subtle"
          }
        >
          {elapsed(entry.since, now)}
        </span>
        <StatusDot
          status={entry.group}
          className="ml-0.5 transition-opacity group-focus-within:opacity-0 group-hover:opacity-0"
        />
      </Link>
      <div className="pointer-events-none absolute top-1/2 right-1 -translate-y-1/2 group-focus-within:pointer-events-auto group-hover:pointer-events-auto">
        <InboxEntryMenu entry={entry} onMark={onMark} />
      </div>
    </div>
  );
}

function HelperRow({
  entry,
  current,
  now,
  onOpen,
}: {
  entry: InboxEntry;
  current: CurrentInboxItem | undefined;
  now: number;
  onOpen: OpenEntry;
}) {
  const unread = !entry.mark.read;
  const selection = useRowCurrent(current, entry.reference);
  return (
    <Link
      {...terminalLink(entry.reference)}
      data-slot="inbox-helper"
      data-inbox-entry={entryKey(entry)}
      data-group={entry.group}
      data-unread={unread}
      {...selection}
      onClick={(event) => onOpen(event, entry)}
      className="ml-2 flex h-6 items-center gap-2 border-l border-line-hair pr-2 pl-3.75 text-body-sm text-fg-muted no-underline hover:bg-fill-hover data-selected:bg-fill-selected"
    >
      <AgentMark agent={agentLabel(entry.agent)} fallback="agent" size="sm" />
      <UnreadTitle data-slot="inbox-title" unread={unread} className="min-w-0 flex-1">
        {entry.title}
      </UnreadTitle>
      <span className="flex-none text-caption text-fg-subtle">{elapsed(entry.since, now)}</span>
      <StatusDot status={entry.group} className="ml-0.5" />
    </Link>
  );
}

function GroupList({
  section,
  label = statusLabel(section.group),
  open,
  onToggle,
  current,
  now,
  onMark,
  onOpen,
  spaceNames,
}: {
  section: InboxSection;
  /** Group label; Snoozed is named separately rather than by status group. */
  label?: string;
  open: boolean;
  onToggle: () => void;
  current: CurrentInboxItem | undefined;
  now: number;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
  onOpen: OpenEntry;
  spaceNames: ReadonlyMap<string, string>;
}) {
  return (
    <section aria-label={label} data-group={section.group} className="flex flex-col gap-0.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="group/group-trigger flex h-5.5 cursor-pointer items-center gap-1.5 rounded-row border-0 bg-transparent px-2 text-caption font-medium text-fg-subtle hover:bg-fill-hover"
      >
        <span>{label}</span>
        <span>{section.rows.length}</span>
        <ChevronDown
          className={
            open
              ? "size-3 opacity-0 transition-opacity group-hover/group-trigger:opacity-100 group-focus-visible/group-trigger:opacity-100"
              : "size-3 -rotate-90"
          }
          aria-hidden="true"
        />
      </button>
      {open &&
        section.rows.map(({ entry, helpers }) => (
          <div key={entryKey(entry)} className="flex flex-col gap-px">
            <EntryRow
              entry={entry}
              current={current}
              now={now}
              onMark={onMark}
              onOpen={onOpen}
              spaceNames={spaceNames}
            />
            {helpers.length > 0 && (
              <div role="group" aria-label={`Helpers for ${entry.title}`} className="flex flex-col">
                {helpers.map((helper) => (
                  <HelperRow
                    key={entryKey(helper)}
                    entry={helper}
                    current={current}
                    now={now}
                    onOpen={onOpen}
                  />
                ))}
              </div>
            )}
          </div>
        ))}
    </section>
  );
}

/** Cmd+J opens the next terminal needing attention and focuses the visible Inbox row or target output area. */
function useNextAttention(
  sections: InboxSection[],
  current: TerminalReference | undefined,
  sidebarCollapsed: boolean,
  reveal: (folded: boolean) => void,
) {
  // One-shot focus request per Cmd+J (a fresh object each time): served once its row renders, so later
  // navigation (back to a Space, another entry) does not pull focus back to this row.
  const [focusRequest, setFocusRequest] = useState<{ readonly key: string }>();
  const served = useRef<object | undefined>(undefined);
  const openScene = useOpenScene();
  const readOnOpen = useReadOnOpen();
  const focused = useFocusedTerminal();
  const next = nextAttention(sections, current ?? focused);
  // Consume the keystroke only when a next entry is found.
  useShortcut(
    "next-attention",
    () => {
      if (!next) return false;
      // Also expand if the target is inside the collapsed "Done / Idle" section (e.g. a helper nested there).
      const visible = sections
        .slice(0, 2)
        .some(({ rows }) => rows.some((row) => row.entry === next || row.helpers.includes(next)));
      if (sidebarCollapsed) setFocusRequest(undefined);
      else reveal(!visible);
      openScene({ kind: "terminal", reference: next.reference }, () => {
        readOnOpen(next);
        if (!sidebarCollapsed) setFocusRequest({ key: entryKey(next) });
      });
    },
    {
      available: !!next,
      ...(next
        ? { target: entryKey(next), targetLabel: next.title }
        : { unavailableReason: "No other terminals need you" }),
    },
  );
  useEffect(() => {
    if (!focusRequest || served.current === focusRequest) return;
    const target = document.querySelector<HTMLElement>(
      `[data-inbox-entry="${CSS.escape(focusRequest.key)}"]`,
    );
    // Row not rendered yet (opened from a collapsed section): try again on the next render.
    if (!target) return;
    served.current = focusRequest;
    target.focus();
  }, [focusRequest, current]);
}

/** Badge after the Inbox section heading: count of entries needing attention (excluding muted entries). */
export function InboxBadge({ state }: { state: InboxState }) {
  // Uses the same count definition as the Pane's "N more waiting" indicator (pane-status.ts).
  const count = waitingEntries(state.inbox?.entries ?? []).length;
  if (count === 0) return null;
  return (
    <span
      aria-label={count === 1 ? "1 item needs you" : `${count} items need you`}
      className="ml-0.5 inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-capsule bg-status-attention px-1.25 text-caption leading-4.5 font-bold text-fg-on-accent"
    >
      {count}
    </span>
  );
}

export function InboxPanel({
  state,
  current,
  sidebarCollapsed,
  spaceNames,
  onReveal,
}: {
  state: InboxState;
  /** Currently open standalone terminal page, also used as the starting point for Cmd+J. */
  current: TerminalReference | undefined;
  sidebarCollapsed: boolean;
  /** Terminal -> Space name (F4); Inbox row subtitles prioritize Space name. */
  spaceNames: ReadonlyMap<string, string>;
  /** Reveals the Inbox section when Cmd+J jumps to an entry. */
  onReveal: () => void;
}) {
  const client = useWorkbench();
  const focused = useFocusedTerminal();
  const selected: CurrentInboxItem | undefined = current
    ? { reference: current, marker: "page" }
    : focused && { reference: focused, marker: "true" };
  const { inbox, disconnected } = state;
  const openInbox = useInboxNavigation();
  const readOnOpen = useReadOnOpen();
  function onOpen(event: MouseEvent, entry: InboxEntry) {
    void openInbox(event, entry.reference, () => readOnOpen(entry));
  }
  const now = useNow();
  const [closed, setClosed] = useState<ReadonlySet<InboxGroup | "snoozed">>(
    () => new Set(["snoozed"]),
  );
  function toggle(group: InboxGroup | "snoozed") {
    setClosed((previous) => {
      const next = new Set(previous);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });
  }
  const [markFailed, setMarkFailed] = useState(false);
  function onMark(entry: InboxEntry, action: InboxMarkAction) {
    setMarkFailed(false);
    applyMark(client, entry, action, () => setMarkFailed(true));
  }
  const { entries, snoozed } = partitionSnoozed(inbox?.entries ?? []);
  const sections = arrangeInbox(entries);
  useNextAttention(sections, current, sidebarCollapsed, (folded) => {
    onReveal();
    setClosed((previous) => {
      const next = new Set(previous);
      next.delete("attention");
      if (folded) {
        next.delete("done");
        next.delete("idle");
      }
      return next;
    });
  });
  const later: InboxSection | undefined = snoozed.length
    ? { group: "attention", rows: snoozed.map((entry) => ({ entry, helpers: [] })) }
    : undefined;

  return (
    <>
      {disconnected && (
        <p aria-live="polite" className="m-0 px-2 text-body-sm text-fg-subtle">
          Inbox disconnected, reconnecting…
        </p>
      )}
      {markFailed && (
        <p role="alert" className="m-0 px-2 text-body-sm text-danger">
          Could not save mark. Please try again.
        </p>
      )}
      {!inbox && !disconnected && (
        <p aria-live="polite" className="m-0 px-2 text-body-sm text-fg-subtle">
          Loading Inbox…
        </p>
      )}
      {inbox?.fallback && <Fallback terminals={inbox.fallback} current={selected} />}
      {inbox && !inbox.fallback && sections.every(({ rows }) => rows.length === 0) && !later && (
        <p role="status" className="m-0 px-2 text-body-sm text-fg-subtle">
          No agents shown in Spaces.
        </p>
      )}
      {sections.map(
        (section) =>
          section.rows.length > 0 && (
            <GroupList
              key={section.group}
              section={section}
              open={!closed.has(section.group)}
              onToggle={() => toggle(section.group)}
              current={selected}
              now={now}
              onMark={onMark}
              onOpen={onOpen}
              spaceNames={spaceNames}
            />
          ),
      )}
      {later && (
        <GroupList
          section={later}
          label="Snoozed"
          open={!closed.has("snoozed")}
          onToggle={() => toggle("snoozed")}
          current={selected}
          now={now}
          onMark={onMark}
          onOpen={onOpen}
          spaceNames={spaceNames}
        />
      )}
    </>
  );
}

function Fallback({
  terminals,
  current,
}: {
  terminals: { reference: TerminalReference; title: string }[];
  current: CurrentInboxItem | undefined;
}) {
  const openTerminal = useInboxNavigation("terminal");
  return (
    <section aria-label="Fallback notice" className="flex flex-col gap-1 px-2">
      <p className="m-0 text-label text-fg-muted">
        No terminals on this computer have reported agent status yet. You can open a terminal below
        directly.
      </p>
      {terminals.map(({ reference, title }) => (
        <Link
          key={entryKey({ reference })}
          {...terminalLink(reference)}
          onClick={(event) => void openTerminal(event, reference)}
          aria-current={currentMarker(current, reference)}
          className="flex h-7.5 min-w-0 items-center gap-2 rounded-row px-2 text-body text-fg no-underline hover:bg-fill-hover aria-[current]:bg-fill-selected"
        >
          <AgentMark agent={null} fallback="shell" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">{title}</span>
        </Link>
      ))}
    </section>
  );
}
