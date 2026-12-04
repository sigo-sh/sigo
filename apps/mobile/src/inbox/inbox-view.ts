import {
  arrangeInbox,
  attentionOrder,
  partitionSnoozed,
  sameTerminalReference,
  type Handoff,
  type InboxEntry,
  type InboxSection,
  type InboxTerminal,
  type TerminalReference,
} from "@sigo/terminals/contract";

import type { TerminalPlace } from "../terminal-link.ts";
import type { AccountComputer, ComputerInbox } from "./account-inbox-feed.ts";

// 手机 Inbox 的视图数据：多台电脑的 Inbox 合并成一份分组（分组映射与 helper 归属沿用 terminals 的
// `arrangeInbox`，各端不自行映射），再按顶部的电脑筛选；以及行内的时长、kind 与说明文字。

/** 顶部筛选：全部电脑，或只看一台。 */
export type ComputerFilter = { kind: "all" } | { kind: "computer"; id: string };

/** 一台电脑的降级说明：没有任何已上报终端，列出 live 终端供直接打开。 */
export interface DegradedComputer {
  computer: AccountComputer;
  terminals: InboxTerminal[];
}

export interface AccountInboxView {
  sections: InboxSection[];
  offline: OfflineInbox[];
  unreachable: ComputerInbox[];
  /** 稍后提醒中的条目：不进分组，收在折叠行里；到点后环境把它放回未读。 */
  snoozed: InboxEntry[];
  /** 条目所属电脑：名字与是否离线（离线时条目保留、标为离线）。 */
  computers: ReadonlyMap<string, { name: string; offline: boolean }>;
  degraded: DegradedComputer[];
  /** 被电脑拒绝、不再自动重连的电脑。 */
  refused: { computer: AccountComputer; reason: string }[];
  /** 还在等首个快照的在线电脑数；全部电脑都没有数据时界面显示加载中。 */
  loading: number;
  /** 等你处理的条目数（不受筛选影响，用于底部标签的角标）；静音和稍后提醒中的不算。 */
  attention: number;
  /** 顶部「接着看」：筛选范围内在线电脑里最近离开的那台给出的接力；离线电脑的不显示（打不开）。 */
  handoff: { handoff: Handoff; computer: AccountComputer } | undefined;
}

interface OfflineInbox {
  computer: AccountComputer;
  rows: InboxSection["rows"];
  snoozed: InboxSection["rows"];
}

export function isOffline({ computer, connected, refused }: ComputerInbox): boolean {
  return !computer.online || !connected || !!refused;
}

export function connectionMessage(
  { computer, inbox, failure }: ComputerInbox,
  now: number,
): string {
  const seen = !computer.online && computer.lastSeenAt ? computer.lastSeenAt.getTime() : null;
  const span = elapsedSpan(seen ?? failure?.disconnectedAt ?? null, now);
  const activity = seen !== null ? "Last online" : "Disconnected";
  const time = !span
    ? ""
    : span.kind === "just-now"
      ? `${activity} just now. `
      : `${activity} ${formatElapsedSpan(span)} ago. `;
  const snapshot = !inbox
    ? "No previous Inbox state available. "
    : inbox.entries.length === 0
      ? "No agent status was reported before disconnecting. "
      : "";
  return `${time}${snapshot}Inbox updates automatically once reconnected.`;
}

function offlineInbox({ computer, inbox }: ComputerInbox): OfflineInbox[] {
  const { entries, snoozed } = partitionSnoozed(inbox?.entries ?? []);
  if (!entries.length && !snoozed.length) return [];
  return [
    {
      computer,
      rows: arrangeInbox(entries).flatMap(({ rows }) => rows),
      snoozed: snoozed.map((entry) => ({ entry, helpers: [] })),
    },
  ];
}

export function accountInboxView(
  inboxes: readonly ComputerInbox[],
  filter: ComputerFilter,
): AccountInboxView {
  const computers = new Map<string, { name: string; offline: boolean }>();
  for (const inbox of inboxes)
    computers.set(inbox.computer.id, { name: inbox.computer.name, offline: isOffline(inbox) });
  const connected = inboxes.filter((inbox) => !isOffline(inbox));
  const attention = attentionOrder(
    arrangeInbox(partitionSnoozed(connected.flatMap(({ inbox }) => inbox?.entries ?? [])).entries),
  ).filter(({ mark }) => !mark.muted).length;
  const shown = inboxes.filter(
    ({ computer }) => filter.kind === "all" || computer.id === filter.id,
  );
  const { entries, snoozed } = partitionSnoozed(
    shown.flatMap((inbox) => (isOffline(inbox) ? [] : (inbox.inbox?.entries ?? []))),
  );
  const disconnected = shown.filter((inbox) => !inbox.refused && isOffline(inbox));
  return {
    sections: arrangeInbox(entries),
    offline: disconnected.flatMap(offlineInbox),
    unreachable: disconnected.filter(
      ({ computer, inbox, failure }) => !computer.online || !!inbox || !!failure,
    ),
    snoozed,
    computers,
    degraded: shown.flatMap((inbox) =>
      !isOffline(inbox) && inbox.inbox?.fallback
        ? [{ computer: inbox.computer, terminals: inbox.inbox.fallback }]
        : [],
    ),
    refused: shown.flatMap(({ computer, refused }) =>
      refused ? [{ computer, reason: refused }] : [],
    ),
    loading: shown.filter(
      ({ computer, inbox, refused, failure }) => computer.online && !inbox && !refused && !failure,
    ).length,
    attention,
    handoff: latestHandoff(shown),
  };
}

function latestHandoff(
  inboxes: readonly ComputerInbox[],
): { handoff: Handoff; computer: AccountComputer } | undefined {
  let latest: { handoff: Handoff; computer: AccountComputer } | undefined;
  for (const inbox of inboxes) {
    const handoff = inbox.inbox?.handoff;
    if (!handoff || isOffline(inbox)) continue;
    if (!latest || handoff.leftAt > latest.handoff.leftAt)
      latest = { handoff, computer: inbox.computer };
  }
  return latest;
}

/** 筛选里的电脑已不在账号里时回到全部。 */
export function effectiveFilter(
  filter: ComputerFilter,
  inboxes: readonly ComputerInbox[],
): ComputerFilter {
  return filter.kind === "computer" && !inboxes.some(({ computer }) => computer.id === filter.id)
    ? { kind: "all" }
    : filter;
}

export type ElapsedSpan =
  | { readonly kind: "just-now" }
  | { readonly kind: "minutes"; readonly count: number }
  | { readonly kind: "hours"; readonly count: number }
  | { readonly kind: "days"; readonly count: number };

/** Structured elapsed time for numeric control-flow branching without matching formatted text. */
export function elapsedSpan(since: number | null, now: number): ElapsedSpan | null {
  if (since === null) return null;
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return { kind: "just-now" };
  if (minutes < 60) return { kind: "minutes", count: minutes };
  if (minutes < 24 * 60) return { kind: "hours", count: Math.floor(minutes / 60) };
  return { kind: "days", count: Math.floor(minutes / (24 * 60)) };
}

export function formatElapsedSpan(span: Exclude<ElapsedSpan, { kind: "just-now" }>): string {
  if (span.kind === "minutes") return `${span.count} min`;
  if (span.kind === "hours") return `${span.count} hr`;
  return span.count === 1 ? "1 day" : `${span.count} days`;
}

/**
 * Elapsed waiting duration shown on Inbox summary cards.
 * Omitted when `status_ms` is absent.
 */
export function elapsed(since: number | null, now: number): string {
  const span = elapsedSpan(since, now);
  if (!span) return "";
  if (span.kind === "just-now") return "just now";
  return formatElapsedSpan(span);
}

const KINDS: Record<string, string> = {
  permission: "Permission",
  question: "Question",
  auth: "Sign-in",
};

/** Tag for Needs you entries: maps known blocked kinds, keeps unknown kinds verbatim, labels error as Error. */
export function kindLabel(entry: InboxEntry): string | undefined {
  if (entry.state === "error") return "Error";
  if (entry.state !== "blocked") return undefined;
  return entry.kind ? (KINDS[entry.kind] ?? entry.kind) : "Waiting for reply";
}

/** 前台程序当前目录的最后一段：core 没有终端到 Space 的映射，与 Web / 桌面侧栏一样用它代替 Space 名。 */
export function folderName(cwd: string | null): string {
  return cwd?.split("/").findLast(Boolean) ?? "";
}

/** 核对成功后按终端引用找回 Inbox 条目，页头才能继续用真实标题和目录。 */
export function inboxEntryForReference(
  inboxes: readonly ComputerInbox[],
  reference: TerminalReference,
): InboxEntry | undefined {
  for (const { inbox } of inboxes) {
    const entry = inbox?.entries.find((candidate) =>
      sameTerminalReference(candidate.reference, reference),
    );
    if (entry) return entry;
  }
  return undefined;
}

/** 同上，但找的是没有 Inbox 状态、只列出 title 的降级终端。 */
export function inboxFallbackForReference(
  inboxes: readonly ComputerInbox[],
  reference: TerminalReference,
): InboxTerminal | undefined {
  for (const { inbox } of inboxes) {
    const terminal = inbox?.fallback?.find((candidate) =>
      sameTerminalReference(candidate.reference, reference),
    );
    if (terminal) return terminal;
  }
  return undefined;
}

/** 终端页副标题的上下文：工作目录最后一段 + 电脑名；没有目录时不伪造（页头回落地址 · core）。 */
export function terminalPlace(
  entry: InboxEntry,
  computerName: string | undefined,
): TerminalPlace | undefined {
  const folder = folderName(entry.cwd);
  if (!folder) return undefined;
  return { folder, ...(computerName ? { computer: computerName } : {}) };
}

/** 条目的说明行：目录 · helper 数 · 电脑名（离线时注明）。 */
export function entryMeta(
  entry: InboxEntry,
  helpers: number,
  computer: { name: string; offline: boolean } | undefined,
): string {
  return [
    folderName(entry.cwd),
    helpers > 0 ? (helpers === 1 ? "1 helper" : `${helpers} helpers`) : "",
    entry.progress === null ? "" : `${entry.progress}%`,
    computer ? computer.name : "",
    computer?.offline ? "Offline" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 方块代表的 Space：工作目录名，没有时用标题。字母和配色都由它决定。 */
export function tileName(entry: InboxEntry): string {
  return folderName(entry.cwd) || entry.title;
}

/** 行首方块里的字母：取目录名（没有时取标题）的首字符；画板是项目缩写，core 没有项目信息。 */
export function tileLetter(entry: InboxEntry): string {
  const first = tileName(entry).codePointAt(0);
  return first === undefined ? "" : String.fromCodePoint(first).toUpperCase();
}
