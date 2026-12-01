import {
  arrangeInbox,
  nextAttention,
  partitionSnoozed,
  sameTerminalReference,
  type InboxEntry,
  type InboxMarkAction,
  type InboxSection,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type MouseEvent } from "react";

import { Kbd, StatusDot, statusLabel, UnreadTitle } from "../../ui/index.ts";
import { useAppearance } from "../settings/appearance.ts";
import { terminalLink } from "../terminals/terminal-links.ts";
import { holdSidebarFocus, requestTerminalFocus } from "../workbench/pane-requests.ts";
import { waitingEntries } from "../workbench/pane-status.ts";
import { shortcutHint, useShortcut } from "../workbench/shortcuts.ts";
import { terminalSpaceKey } from "../workbench/terminal-spaces.ts";
import { useNow } from "../workbench/use-now.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";
import type { InboxState } from "./inbox-api.ts";
import { applyMark, InboxEntryMenu, MutedBadge } from "./inbox-entry-menu.tsx";
import { opensHere, useInboxNavigation } from "./use-inbox-navigation.ts";

// MainCards 画板的侧栏 Inbox：四色分组（状态色只经 StatusDot / statusTone 取 status-* 槽），
// 「已完成 N · 空闲 N」默认收成一行，helper 挂在父条目下，未读标题加粗（UnreadTitle）。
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
    if (entry && !entry.mark.read) applyMark(client, entry, "read", () => undefined);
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

interface RowProps {
  entry: InboxEntry;
  current: TerminalReference | undefined;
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
  const unread = !entry.mark.read;
  return (
    <div className="group flex items-start gap-0.5">
      <Link
        {...terminalLink(entry.reference)}
        data-slot="inbox-row"
        data-inbox-entry={entryKey(entry)}
        data-group={entry.group}
        data-unread={unread}
        aria-current={
          current && sameTerminalReference(current, entry.reference) ? "page" : undefined
        }
        onClick={(event) => onOpen(event, entry)}
        className={`flex min-w-0 flex-1 items-start gap-2 rounded-control px-2 text-body text-fg no-underline hover:bg-fill-hover aria-[current=page]:bg-fill-selected ${message ? "py-1.5" : "min-h-row-dense items-center py-0.5"}`}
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
  current: TerminalReference | undefined;
  now: number;
  onOpen: OpenEntry;
}) {
  const unread = !entry.mark.read;
  return (
    <Link
      {...terminalLink(entry.reference)}
      data-slot="inbox-helper"
      data-inbox-entry={entryKey(entry)}
      data-group={entry.group}
      data-unread={unread}
      aria-current={current && sameTerminalReference(current, entry.reference) ? "page" : undefined}
      onClick={(event) => onOpen(event, entry)}
      className="ml-2 flex h-6 items-center gap-2 border-l border-line-hair pr-2 pl-3.75 text-body-sm text-fg-muted no-underline hover:bg-fill-hover aria-[current=page]:bg-fill-selected"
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
  current,
  now,
  onMark,
  onOpen,
  spaceNames,
}: {
  section: InboxSection;
  /** 组名；稍后提醒那一组不按状态分组，单独命名。 */
  label?: string;
  current: TerminalReference | undefined;
  now: number;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
  onOpen: OpenEntry;
  spaceNames: ReadonlyMap<string, string>;
}) {
  return (
    <section aria-label={label} data-group={section.group} className="flex flex-col gap-px">
      <div className="flex h-5.5 items-center gap-1.5 px-2 text-caption font-medium text-fg-subtle">
        <span>{label}</span>
        <span className="opacity-75">{section.rows.length}</span>
        <span className="flex-1" />
        {section.group === "attention" && <Kbd>{shortcutHint("next-attention")}</Kbd>}
      </div>
      {section.rows.map(({ entry, helpers }) => (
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

/** ⌘J 跳到下一个等你处理：打开终端并把焦点放到侧栏对应条目上。 */
function useNextAttention(
  sections: InboxSection[],
  current: TerminalReference | undefined,
  reveal: (folded: boolean) => void,
) {
  const [focusKey, setFocusKey] = useState<string>();
  const navigate = useNavigate();
  const readOnOpen = useReadOnOpen();
  // 键位在 @sigo/keymap 登记；终端有焦点时也由键位层先拦下，不会当成按键发给程序。
  useShortcut("next-attention", () => {
    const next = nextAttention(sections, current);
    if (!next) return;
    // 目标在「已完成 · 空闲」折叠行里（挂在那里的 helper）时一并展开。
    const visible = sections
      .slice(0, 2)
      .some(({ rows }) => rows.some((row) => row.entry === next || row.helpers.includes(next)));
    reveal(!visible);
    setFocusKey(entryKey(next));
    holdSidebarFocus();
    readOnOpen(next);
    void navigate(terminalLink(next.reference));
  });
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
  spaceNames,
  onReveal,
}: {
  state: InboxState;
  /** 当前打开的终端（终端页），用于高亮和 ⌘J 的起点。 */
  current: TerminalReference | undefined;
  /** 终端 → Space 名（F4），Inbox 行副标题优先显示 Space 名。 */
  spaceNames: ReadonlyMap<string, string>;
  /** ⌘J 跳到的条目需要露出来：展开 Inbox 段。 */
  onReveal: () => void;
}) {
  const client = useWorkbench();
  const { inbox, disconnected } = state;
  const openInbox = useInboxNavigation();
  const readOnOpen = useReadOnOpen();
  function onOpen(event: MouseEvent, entry: InboxEntry) {
    void openInbox(event, entry.reference).then((opened) => {
      if (opened) readOnOpen(entry);
    });
  }
  const now = useNow();
  // 「已完成 · 空闲」默认按外观设置折叠或展开；用户点过折叠行之后以点的为准。
  const { doneFolded } = useAppearance();
  const [foldedToggle, setFoldedOpen] = useState<boolean>();
  const foldedOpen = foldedToggle ?? !doneFolded;
  const [markFailed, setMarkFailed] = useState(false);
  function onMark(entry: InboxEntry, action: InboxMarkAction) {
    setMarkFailed(false);
    applyMark(client, entry, action, () => setMarkFailed(true));
  }
  const { entries, snoozed } = partitionSnoozed(inbox?.entries ?? []);
  const sections = arrangeInbox(entries);
  useNextAttention(sections, current, (folded) => {
    onReveal();
    if (folded) setFoldedOpen(true);
  });
  const [attention, active, done, idle] = sections;
  const folded = [done, idle].filter((section) => section && section.rows.length > 0);
  // 稍后提醒中的条目各自成行（helper 不随父条目收起），放在折叠行最前。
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
      {inbox?.fallback && <Fallback terminals={inbox.fallback} current={current} />}
      {[attention, active].map(
        (section) =>
          section &&
          section.rows.length > 0 && (
            <GroupList
              key={section.group}
              section={section}
              current={current}
              now={now}
              onMark={onMark}
              onOpen={onOpen}
              spaceNames={spaceNames}
            />
          ),
      )}
      {(folded.length > 0 || later) && (
        <button
          type="button"
          aria-expanded={foldedOpen}
          onClick={() => setFoldedOpen(!foldedOpen)}
          className="flex h-6 items-center gap-1.5 border-0 bg-transparent pr-2 pl-8 text-left text-body-sm text-fg-subtle"
        >
          {`已完成 ${done?.rows.length ?? 0} · 空闲 ${idle?.rows.length ?? 0}`}
          {later && ` · 稍后提醒 ${later.rows.length}`}
        </button>
      )}
      {foldedOpen && later && (
        <GroupList
          section={later}
          label="稍后提醒"
          current={current}
          now={now}
          onMark={onMark}
          onOpen={onOpen}
          spaceNames={spaceNames}
        />
      )}
      {foldedOpen &&
        folded.map(
          (section) =>
            section && (
              <GroupList
                key={section.group}
                section={section}
                current={current}
                now={now}
                onMark={onMark}
                onOpen={onOpen}
                spaceNames={spaceNames}
              />
            ),
        )}
    </>
  );
}

function Fallback({
  terminals,
  current,
}: {
  terminals: { reference: TerminalReference; title: string }[];
  current: TerminalReference | undefined;
}) {
  return (
    <section aria-label="降级说明" className="flex flex-col gap-1 px-2">
      <p className="m-0 text-label text-fg-muted">
        这台电脑的终端还没有上报 agent 状态。可以直接打开下面的终端。
      </p>
      {terminals.map(({ reference, title }) => (
        <Link
          key={entryKey({ reference })}
          {...terminalLink(reference)}
          onClick={(event) => {
            if (opensHere(event)) requestTerminalFocus(reference);
          }}
          aria-current={current && sameTerminalReference(current, reference) ? "page" : undefined}
          className="truncate rounded-control px-2 py-1 text-body text-fg no-underline hover:bg-fill-hover aria-[current=page]:bg-fill-selected"
        >
          {title}
        </Link>
      ))}
    </section>
  );
}
