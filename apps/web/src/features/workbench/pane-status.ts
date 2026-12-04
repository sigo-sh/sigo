import {
  arrangeInbox,
  attentionOrder,
  partitionSnoozed,
  sameTerminalReference,
  type ControlHolder,
  type InboxEntry,
  type TerminalReference,
} from "@sigo/terminals/contract";

import { relativeElapsed } from "../../ui/index.ts";

/** Duration shown in "Waiting for reply · N min"; under one minute is "just now", >=1h uses hours. */
export function waitedLabel(since: number | null, now: number): string {
  const span = relativeElapsed(since, now);
  if (!span) return "";
  if (span.kind === "just-now") return "just now";
  if (span.kind === "minutes") return `${span.count} min`;
  return `${span.count} hr`;
}

// 窗格标题栏和等你回复条（MainCards 画板，G3）的纯计算：窗格对应的 Inbox 条目、还有几个在等你、等了多久、
// 谁在操作。数字口径与侧栏 Inbox 段的角标一致：「等你处理」的 Agent（含可见的子 Agent），静音和稍后提醒中的不算。

/** 侧栏角标的数字：等你处理的条目，静音和稍后提醒中的不计。 */
export function waitingEntries(entries: readonly InboxEntry[]): InboxEntry[] {
  return attentionOrder(arrangeInbox(partitionSnoozed(entries).entries)).filter(
    ({ mark }) => !mark.muted,
  );
}

const AGENT_LABELS: ReadonlyMap<string, string> = new Map([["claude-code", "claude"]]);

/**
 * agent 在界面上的名字。core 原样转发 `status.app`：Claude Code 上报的是 `claude-code`，显示成预设里的
 * `claude`；其余值（codex、opencode 和不认识的）原样显示。窗格副标题和 ⌘K 共用。
 */
export function agentLabel(app: string | null): string | null {
  const name = app?.trim();
  if (!name) return null;
  return AGENT_LABELS.get(name) ?? name;
}

/** 窗格终端在 Inbox 里的条目；没上报过状态的终端没有条目。 */
export function paneEntry(
  entries: readonly InboxEntry[],
  reference: TerminalReference,
): InboxEntry | undefined {
  return entries.find((entry) => sameTerminalReference(entry.reference, reference));
}

/** 等你回复条：窗格终端处于等你处理时给出进入状态的时间和「还有 N 个在等你」的 N。 */
export function paneAttention(
  entries: readonly InboxEntry[],
  reference: TerminalReference,
): { since: number | null; others: number } | undefined {
  const entry = paneEntry(entries, reference);
  if (entry?.group !== "attention") return undefined;
  const others = waitingEntries(entries).filter(
    (waiting) => !sameTerminalReference(waiting.reference, reference),
  ).length;
  return { since: entry.since, others };
}

/**
 * 别处在操作时胶囊里的名字。设备用它在环境里的显示名；`computer` 在 Web 上是「这台电脑」，
 * 在桌面上就是本机另一个窗格或窗口。不知道是谁时写「另一台设备」。
 */
export function holderName(holder: ControlHolder | undefined, desktop: boolean): string {
  if (holder?.kind === "computer") return desktop ? "Another pane" : "This computer";
  return holder?.name?.trim() || "Another device";
}

/** "<Device> just typed". */
export function otherInputLabel(name: string): string {
  return `${name} just typed`;
}

// Pane error states copy (DeskStatePanes board): process exited, computer unreachable, another device typed.

/** "2 min ago"; under one minute is "just now", >=1h uses hours. Empty when timestamp is unknown. */
export function agoLabel(at: number | null, now: number): string {
  const span = relativeElapsed(at, now);
  if (!span) return "";
  if (span.kind === "just-now") return "just now";
  if (span.kind === "minutes") return `${span.count} min ago`;
  return `${span.count} hr ago`;
}

/** Exit bar: "Process exited · code 1 · 2 min ago"; omits code when terminated by signal. */
export function exitLabel(code: number | null, at: number | null, now: number): string {
  return ["Process exited", code === null ? "" : `code ${code}`, agoLabel(at, now)]
    .filter(Boolean)
    .join(" · ");
}

/** Unreachable bar: "vps-tokyo unreachable for 3 min · this is the view from before it went offline; the agent keeps running". */
export function lostLabel(computer: string, since: number, now: number): string {
  const span = relativeElapsed(since, now);
  const lost =
    !span || span.kind === "just-now"
      ? "just went unreachable"
      : span.kind === "minutes"
        ? `unreachable for ${span.count} min`
        : `unreachable for ${span.count} hr`;
  return `${computer} ${lost} · this is the view from before it went offline; the agent keeps running`;
}

/** Takeover notice title: "<Device> just typed in this terminal". */
export function otherInputNoticeLabel(name: string): string {
  return `${name} just typed in this terminal`;
}

/**
 * 被接管时没送达的那次输入，画板写「你最后按的 y 没有送达」。只回显可见的短输入（一个字符或一个词），
 * 控制序列和粘贴的长文本不回显。
 */
export function undeliveredKey(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 8 || /\p{Cc}/u.test(value.replace(/\r$/, ""))) return undefined;
  return trimmed;
}
