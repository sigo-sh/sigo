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
import { useEffect, useState, type MouseEvent } from "react";

import { Kbd, StatusDot, statusLabel, UnreadTitle } from "../../ui/index.ts";
import { terminalLink } from "../terminals/terminal-links.ts";
import { useFocusedTerminal } from "../workbench/focused-terminal.ts";
import { waitingEntries } from "../workbench/pane-status.ts";
import { inboxRowSelected, usePendingChoice } from "../workbench/pending-choice.ts";
import { useInboxSceneHint } from "../workbench/scene-hints.ts";
import { useShortcutHint, useShortcut } from "../workbench/shortcuts.ts";
import { terminalSpaceKey } from "../workbench/terminal-spaces.ts";
import { useNow } from "../workbench/use-now.ts";
import { useOpenScene } from "../workbench/use-open-scene.ts";
import { useTerminalChosen } from "../workbench/use-workbench-selection.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import type { InboxState } from "./inbox-api.ts";
import { applyMark, InboxEntryMenu, MutedBadge } from "./inbox-entry-menu.tsx";
import { useInboxNavigation } from "./use-inbox-navigation.ts";

// MainCards 画板的侧栏 Inbox：四色分组（状态色只经 StatusDot / statusTone 取 status-* 槽），
// 每个分组独立折叠，子 Agent 挂在父条目下，未读标题加粗（UnreadTitle）。
// 已读、稍后提醒、静音来自环境侧的 Inbox 标记（条目的 `mark`），所有受信设备一致；
// 稍后提醒中的条目收进折叠行，到点后由环境放回未读。

function entryKey({ reference }: { reference: TerminalReference }) {
  return JSON.stringify([reference.environmentId, reference.coreId, reference.address]);
}

/**
 * 从条目打开终端时顺带标成已读（记不下也照常打开，下次打开再记）。条目可能在另一台电脑上（SIGO-112），
 * 链接指向那台电脑的工作台，经 router 在应用内导航。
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
  if (minutes < 1) return "刚刚";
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
 * 读屏用已提交的场景；底色在点击后的下一帧跟随准备中的选择（ADR-0025 修订）。本地呈现就地切换时每行只订阅
 * 「自己是不是将获得焦点的终端」（SIGO-290），点击这一帧就换过去，工作区登记焦点后跟随焦点终端。
 */
function useRowCurrent(current: CurrentInboxItem | undefined, reference: TerminalReference) {
  const marker = currentMarker(current, reference);
  const chosen = useTerminalChosen(reference, marker !== undefined);
  const selected = inboxRowSelected(usePendingChoice(), reference, chosen);
  return { "aria-current": marker, "data-selected": selected || undefined };
}

interface RowProps {
  entry: InboxEntry;
  current: CurrentInboxItem | undefined;
  now: number;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
  onOpen: OpenEntry;
  /** 终端所在 Space 的名字（F4）；不在任何窗格里时为 undefined，副标题退回目录名。 */
  spaceNames: ReadonlyMap<string, string>;
}

function EntryRow({ entry, current, now, onMark, onOpen, spaceNames }: RowProps) {
  const spaceName = spaceNames.get(
    terminalSpaceKey(entry.reference.coreId, entry.reference.address),
  );
  const message = entry.group === "attention" ? entry.message : null;
  const hint = useInboxSceneHint(
    { kind: "terminal", reference: entry.reference },
    entry.group === "attention" || entry.group === "done",
  );
  const unread = !entry.mark.read;
  const selection = useRowCurrent(current, entry.reference);
  return (
    <div className="group flex items-start gap-0.5">
      <Link
        {...terminalLink(entry.reference)}
        {...hint}
        data-slot="inbox-row"
        data-inbox-entry={entryKey(entry)}
        data-group={entry.group}
        data-unread={unread}
        {...selection}
        onClick={(event) => onOpen(event, entry)}
        className={`flex min-w-0 flex-1 items-start gap-2 rounded-control px-2 text-body text-fg no-underline hover:bg-fill-hover data-selected:bg-fill-selected ${message ? "py-1.5" : "min-h-row-dense items-center py-0.5"}`}
      >
        <StatusDot status={entry.group} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 gap-1.5">
            <UnreadTitle data-slot="inbox-title" unread={unread}>
              {entry.title}
            </UnreadTitle>
            {entry.mark.muted && <MutedBadge />}
            <span data-slot="inbox-space" className="max-w-[45%] min-w-0 truncate text-fg-subtle">
              {spaceName ?? folderName(entry.cwd)}
            </span>
          </span>
          {message && <span className="line-clamp-2 text-label text-fg-muted">{message}</span>}
        </span>
        <span className="flex-none text-caption leading-4.5 text-fg-subtle">
          {elapsed(entry.since, now)}
        </span>
      </Link>
      <InboxEntryMenu entry={entry} onMark={onMark} />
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
  const hint = useInboxSceneHint(
    { kind: "terminal", reference: entry.reference },
    entry.group === "attention" || entry.group === "done",
  );
  const unread = !entry.mark.read;
  const selection = useRowCurrent(current, entry.reference);
  return (
    <Link
      {...terminalLink(entry.reference)}
      {...hint}
      data-slot="inbox-helper"
      data-inbox-entry={entryKey(entry)}
      data-group={entry.group}
      data-unread={unread}
      {...selection}
      onClick={(event) => onOpen(event, entry)}
      className="ml-2 flex h-6 items-center gap-2 border-l border-line-hair pr-2 pl-3.75 text-body-sm text-fg-muted no-underline hover:bg-fill-hover data-selected:bg-fill-selected"
    >
      <StatusDot status={entry.group} variant="dot" />
      <UnreadTitle data-slot="inbox-title" unread={unread} className="min-w-0 flex-1">
        {entry.title}
      </UnreadTitle>
      <span className="text-caption text-fg-subtle">{elapsed(entry.since, now)}</span>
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
  /** 组名；稍后提醒那一组不按状态分组，单独命名。 */
  label?: string;
  open: boolean;
  onToggle: () => void;
  current: CurrentInboxItem | undefined;
  now: number;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
  onOpen: OpenEntry;
  spaceNames: ReadonlyMap<string, string>;
}) {
  const desktop = useWorkbench().host;
  const nextHint = useShortcutHint("next-attention", desktop);
  return (
    <section aria-label={label} data-group={section.group} className="flex flex-col gap-px">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex h-5.5 items-center gap-1.5 border-0 bg-transparent px-2 text-caption font-medium text-fg-subtle hover:bg-fill-hover"
      >
        <span>{label}</span>
        <span className="opacity-75">{section.rows.length}</span>
        <span className="flex-1" />
        {section.group === "attention" && label === statusLabel(section.group) && nextHint && (
          <Kbd>{nextHint}</Kbd>
        )}
        <ChevronDown className={open ? "size-3" : "size-3 -rotate-90"} aria-hidden="true" />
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
              <div role="group" aria-label={`${entry.title} 的 helper`} className="flex flex-col">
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

/** ⌘J 打开下一个待处理终端，焦点落在可见的 Inbox 条目或目标输出区。 */
function useNextAttention(
  sections: InboxSection[],
  current: TerminalReference | undefined,
  sidebarCollapsed: boolean,
  reveal: (folded: boolean) => void,
) {
  const [focusKey, setFocusKey] = useState<string>();
  const openScene = useOpenScene();
  const readOnOpen = useReadOnOpen();
  const focused = useFocusedTerminal();
  const next = nextAttention(sections, current ?? focused);
  // 只有找到下一个条目时才消费按键。
  useShortcut(
    "next-attention",
    () => {
      if (!next) return false;
      // 目标在「已完成 · 空闲」折叠行里（挂在那里的 helper）时一并展开。
      const visible = sections
        .slice(0, 2)
        .some(({ rows }) => rows.some((row) => row.entry === next || row.helpers.includes(next)));
      if (sidebarCollapsed) setFocusKey(undefined);
      else reveal(!visible);
      openScene({ kind: "terminal", reference: next.reference }, () => {
        readOnOpen(next);
        if (!sidebarCollapsed) setFocusKey(entryKey(next));
      });
    },
    {
      available: !!next,
      ...(next
        ? { target: entryKey(next), targetLabel: next.title }
        : { unavailableReason: "没有其他等你处理的终端" }),
    },
  );
  useEffect(() => {
    if (!focusKey) return;
    const target = document.querySelector<HTMLElement>(
      `[data-inbox-entry="${CSS.escape(focusKey)}"]`,
    );
    target?.focus();
  }, [focusKey, current]);
}

/** Inbox 段标题后的角标：等你处理的条目数（静音的不计）。 */
export function InboxBadge({ state }: { state: InboxState }) {
  // 窗格的「还有 N 个在等你」用同一口径（pane-status.ts）。
  const count = waitingEntries(state.inbox?.entries ?? []).length;
  if (count === 0) return null;
  return (
    <span
      aria-label={`${count} 项等你处理`}
      className="ml-0.5 h-4 min-w-4 rounded-full bg-status-attention px-1 text-center text-caption font-bold text-surface-canvas"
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
  /** 当前打开的独立终端页，同时作为 ⌘J 的起点。 */
  current: TerminalReference | undefined;
  sidebarCollapsed: boolean;
  /** 终端 → Space 名（F4），Inbox 行副标题优先显示 Space 名。 */
  spaceNames: ReadonlyMap<string, string>;
  /** ⌘J 跳到的条目需要露出来：展开 Inbox 段。 */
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
          Inbox 暂时断开，正在重连…
        </p>
      )}
      {markFailed && (
        <p role="alert" className="m-0 px-2 text-body-sm text-danger">
          没能记下标记，请重试。
        </p>
      )}
      {!inbox && !disconnected && (
        <p aria-live="polite" className="m-0 px-2 text-body-sm text-fg-subtle">
          正在读取 Inbox…
        </p>
      )}
      {inbox?.fallback && <Fallback terminals={inbox.fallback} current={selected} />}
      {inbox && !inbox.fallback && sections.every(({ rows }) => rows.length === 0) && !later && (
        <p role="status" className="m-0 px-2 text-body-sm text-fg-subtle">
          没有显示在 Space 里的 Agent。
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
          label="稍后提醒"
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
    <section aria-label="降级说明" className="flex flex-col gap-1 px-2">
      <p className="m-0 text-label text-fg-muted">
        这台电脑的终端还没有上报 agent 状态。可以直接打开下面的终端。
      </p>
      {terminals.map(({ reference, title }) => (
        <Link
          key={entryKey({ reference })}
          {...terminalLink(reference)}
          onClick={(event) => void openTerminal(event, reference)}
          aria-current={currentMarker(current, reference)}
          className="truncate rounded-control px-2 py-1 text-body text-fg no-underline hover:bg-fill-hover aria-[current]:bg-fill-selected"
        >
          {title}
        </Link>
      ))}
    </section>
  );
}
