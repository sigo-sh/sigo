import {
  arrangeInbox,
  nextAttention,
  partitionSnoozed,
  sameTerminalReference,
  terminalHref,
  type InboxEntry,
  type InboxGroup,
  type InboxMarkAction,
  type InboxSection,
  type TerminalReference,
} from "@sigo/terminals/contract";
import { useEffect, useState } from "react";

import { useInbox } from "./inbox-api.ts";
import { applyMark, InboxEntryMenu, MutedBadge } from "./inbox-entry-menu.tsx";
import { environmentHref } from "./relay-route.ts";
import { Kbd } from "./ui/index.ts";
import { navigate } from "./workbench-route.ts";

// Main 画板的侧栏 Inbox：四色分组（琥珀 / 蓝 / 绿 / 灰，取 design-tokens 的 warning / working /
// success / text-3），「已完成 N · 空闲 N」默认收成一行，helper 挂在父条目下，未读标题加粗。
// 已读、稍后提醒、静音来自环境侧的 Inbox 标记（条目的 `mark`），所有受信设备一致；
// 稍后提醒中的条目收进折叠行，到点后由环境放回未读。

const GROUPS: Record<InboxGroup, { label: string; tone: string }> = {
  attention: { label: "等你处理", tone: "text-warning" },
  active: { label: "进行中", tone: "text-working" },
  done: { label: "已完成", tone: "text-success" },
  idle: { label: "空闲", tone: "text-text-3" },
};

/** ⌘J：macOS 用 Command；其他平台用 Ctrl（与浏览器、桌面惯例一致）。 */
const isApple = /Mac|iPhone|iPad/.test(navigator.userAgent);

function entryKey({ reference }: { reference: TerminalReference }) {
  return JSON.stringify([reference.environmentId, reference.coreId, reference.address]);
}

/** 打开终端；从条目打开时顺带标成已读（记不下也照常打开，下次打开再记）。 */
function openEntry(reference: TerminalReference, entry?: InboxEntry) {
  if (entry && !entry.mark.read) applyMark(entry, "read", () => undefined);
  navigate(environmentHref(terminalHref(reference)));
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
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

function StateIcon({ group }: { group: InboxGroup }) {
  const tone = GROUPS[group].tone;
  return (
    <span
      className={`grid h-[18px] w-4 flex-none place-items-center ${tone}`}
      data-tone={group}
      aria-hidden="true"
    >
      <svg width="14" height="14" viewBox="0 0 16 16">
        {group === "attention" && (
          <>
            <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <circle cx="8" cy="8" r="2.6" fill="currentColor" />
          </>
        )}
        {group === "active" && (
          <>
            <circle cx="8" cy="8" r="6" fill="none" className="stroke-hair" strokeWidth="1.6" />
            <path
              d="M8 2a6 6 0 0 1 6 6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </>
        )}
        {group === "done" && (
          <>
            <circle cx="8" cy="8" r="6.5" fill="currentColor" />
            <path
              d="M5.3 8.2l1.8 1.8 3.6-3.8"
              fill="none"
              className="stroke-background"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        )}
        {group === "idle" && <circle cx="8" cy="8" r="3" fill="currentColor" />}
      </svg>
    </span>
  );
}

interface RowProps {
  entry: InboxEntry;
  current: TerminalReference | undefined;
  now: number;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
}

function EntryRow({ entry, current, now, onMark }: RowProps) {
  const message = entry.group === "attention" ? entry.message : null;
  const unread = !entry.mark.read;
  return (
    <div className="group flex items-start gap-0.5">
      <a
        href={environmentHref(terminalHref(entry.reference))}
        data-slot="inbox-row"
        data-inbox-entry={entryKey(entry)}
        data-group={entry.group}
        data-unread={unread}
        aria-current={
          current && sameTerminalReference(current, entry.reference) ? "page" : undefined
        }
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          openEntry(entry.reference, entry);
        }}
        className={`flex min-w-0 flex-1 items-start gap-2 rounded-control px-2 text-[13px] leading-[18px] text-foreground no-underline hover:bg-fill aria-[current=page]:bg-fill-2 ${message ? "py-1.5" : "py-1"}`}
      >
        <StateIcon group={entry.group} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 gap-1.5">
            <span
              data-slot="inbox-title"
              className={`truncate ${unread ? "font-semibold text-foreground" : "font-normal text-muted-foreground"}`}
            >
              {entry.title}
            </span>
            {entry.mark.muted && <MutedBadge />}
            <span className="max-w-[45%] min-w-0 truncate text-text-3">
              {folderName(entry.cwd)}
            </span>
          </span>
          {message && (
            <span className="line-clamp-2 text-[12px] leading-4 text-muted-foreground">
              {message}
            </span>
          )}
        </span>
        <span className="flex-none text-[11px] leading-[18px] text-text-3">
          {elapsed(entry.since, now)}
          {unread && <span className="sr-only">未读</span>}
        </span>
      </a>
      <InboxEntryMenu entry={entry} onMark={onMark} />
    </div>
  );
}

function HelperRow({ entry, current, now }: Omit<RowProps, "onMark">) {
  const unread = !entry.mark.read;
  return (
    <a
      href={environmentHref(terminalHref(entry.reference))}
      data-slot="inbox-helper"
      data-inbox-entry={entryKey(entry)}
      data-group={entry.group}
      data-unread={unread}
      aria-current={current && sameTerminalReference(current, entry.reference) ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        openEntry(entry.reference, entry);
      }}
      className="ml-2 flex h-6 items-center gap-2 border-l border-hair pr-2 pl-[15px] text-[12px] text-muted-foreground no-underline hover:bg-fill aria-[current=page]:bg-fill-2"
    >
      <span
        className={`size-1.5 flex-none rounded-full bg-current ${GROUPS[entry.group].tone}`}
        data-tone={entry.group}
        aria-hidden="true"
      />
      <span
        data-slot="inbox-title"
        className={`min-w-0 flex-1 truncate ${unread ? "font-semibold text-foreground" : "font-normal"}`}
      >
        {entry.title}
      </span>
      <span className="text-[11px] text-text-3">{elapsed(entry.since, now)}</span>
      {unread && <span className="sr-only">未读</span>}
    </a>
  );
}

function GroupList({
  section,
  label = GROUPS[section.group].label,
  current,
  now,
  onMark,
}: {
  section: InboxSection;
  /** 组名；稍后提醒那一组不按状态分组，单独命名。 */
  label?: string;
  current: TerminalReference | undefined;
  now: number;
  onMark: (entry: InboxEntry, action: InboxMarkAction) => void;
}) {
  return (
    <section aria-label={label} data-group={section.group} className="flex flex-col gap-px">
      <div className="flex h-[22px] items-center gap-1.5 px-2 text-[11px] font-medium text-text-3">
        <span>{label}</span>
        <span className="opacity-75">{section.rows.length}</span>
        <span className="flex-1" />
        {section.group === "attention" && <Kbd>{isApple ? "⌘J" : "Ctrl J"}</Kbd>}
      </div>
      {section.rows.map(({ entry, helpers }) => (
        <div key={entryKey(entry)} className="flex flex-col gap-px">
          <EntryRow entry={entry} current={current} now={now} onMark={onMark} />
          {helpers.length > 0 && (
            <div role="group" aria-label={`${entry.title} 的 helper`} className="flex flex-col">
              {helpers.map((helper) => (
                <HelperRow key={entryKey(helper)} entry={helper} current={current} now={now} />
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
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const modifier = isApple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!modifier || event.altKey || event.shiftKey || event.key.toLowerCase() !== "j") return;
      const next = nextAttention(sections, current);
      if (!next) return;
      // 捕获阶段拦下，避免终端把它当成按键发给程序。
      event.preventDefault();
      event.stopPropagation();
      // 目标在「已完成 · 空闲」折叠行里（挂在那里的 helper）时一并展开。
      const visible = sections
        .slice(0, 2)
        .some(({ rows }) => rows.some((row) => row.entry === next || row.helpers.includes(next)));
      reveal(!visible);
      setFocusKey(entryKey(next));
      openEntry(next.reference, next);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  });
  useEffect(() => {
    if (!focusKey) return;
    const target = document.querySelector<HTMLElement>(
      `[data-inbox-entry="${CSS.escape(focusKey)}"]`,
    );
    target?.focus();
  }, [focusKey, current]);
}

export function InboxPanel({
  current,
  directoryVisible,
}: {
  /** 当前打开的终端（终端页），用于高亮和 ⌘J 的起点。 */
  current: TerminalReference | undefined;
  /** 主区已经列出全部终端（工作台目录页）时，降级说明不再重复列一遍。 */
  directoryVisible: boolean;
}) {
  const { inbox, disconnected } = useInbox();
  const now = useNow();
  const [open, setOpen] = useState(true);
  const [foldedOpen, setFoldedOpen] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);
  function onMark(entry: InboxEntry, action: InboxMarkAction) {
    setMarkFailed(false);
    applyMark(entry, action, () => setMarkFailed(true));
  }
  const { entries, snoozed } = partitionSnoozed(inbox?.entries ?? []);
  const sections = arrangeInbox(entries);
  useNextAttention(sections, current, (folded) => {
    setOpen(true);
    if (folded) setFoldedOpen(true);
  });
  const [attention, active, done, idle] = sections;
  // 静音的终端留在 Inbox 里，但不计入角标。
  const attentionCount = attention?.rows.filter(({ entry }) => !entry.mark.muted).length ?? 0;
  const folded = [done, idle].filter((section) => section && section.rows.length > 0);
  // 稍后提醒中的条目各自成行（helper 不随父条目收起），放在折叠行最前。
  const later: InboxSection | undefined = snoozed.length
    ? { group: "attention", rows: snoozed.map((entry) => ({ entry, helpers: [] })) }
    : undefined;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-[26px] flex-none items-center gap-1.5 pr-1 pl-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-[26px] flex-1 items-center gap-1.5 border-0 bg-transparent p-0 text-left text-[12px] font-semibold text-muted-foreground"
        >
          <Chevron open={open} />
          Inbox
          {attentionCount > 0 && (
            <span
              aria-label={`${attentionCount} 项等你处理`}
              className="ml-0.5 h-4 min-w-4 rounded-full bg-warning px-1 text-center text-[10px] leading-4 font-bold text-background"
            >
              {attentionCount}
            </span>
          )}
        </button>
      </div>
      {open && (
        <>
          {disconnected && (
            <p aria-live="polite" className="m-0 px-2 text-[12px] text-text-3">
              Inbox 暂时断开，正在重连…
            </p>
          )}
          {markFailed && (
            <p role="alert" className="m-0 px-2 text-[12px] text-destructive">
              没能记下标记，请重试。
            </p>
          )}
          {!inbox && !disconnected && (
            <p aria-live="polite" className="m-0 px-2 text-[12px] text-text-3">
              正在读取 Inbox…
            </p>
          )}
          {inbox?.fallback && (
            <Fallback
              terminals={inbox.fallback}
              current={current}
              directoryVisible={directoryVisible}
            />
          )}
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
                />
              ),
          )}
          {(folded.length > 0 || later) && (
            <button
              type="button"
              aria-expanded={foldedOpen}
              onClick={() => setFoldedOpen(!foldedOpen)}
              className="flex h-6 items-center gap-1.5 border-0 bg-transparent pr-2 pl-8 text-left text-[12px] text-text-3"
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
                  />
                ),
            )}
        </>
      )}
    </div>
  );
}

function Fallback({
  terminals,
  current,
  directoryVisible,
}: {
  terminals: { reference: TerminalReference; title: string }[];
  current: TerminalReference | undefined;
  directoryVisible: boolean;
}) {
  return (
    <section aria-label="降级说明" className="flex flex-col gap-1 px-2">
      <p className="m-0 text-[12px] leading-4 text-muted-foreground">
        这台电脑的终端还没有上报 agent 状态。
        {directoryVisible ? "可以从终端列表直接打开。" : "可以直接打开下面的终端。"}
      </p>
      {!directoryVisible &&
        terminals.map(({ reference, title }) => (
          <a
            key={entryKey({ reference })}
            href={environmentHref(terminalHref(reference))}
            aria-current={current && sameTerminalReference(current, reference) ? "page" : undefined}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              openEntry(reference);
            }}
            className="truncate rounded-control px-2 py-1 text-[13px] text-foreground no-underline hover:bg-fill aria-[current=page]:bg-fill-2"
          >
            {title}
          </a>
        ))}
    </section>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`flex-none transition-transform ${open ? "" : "-rotate-90"}`}
    >
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}
