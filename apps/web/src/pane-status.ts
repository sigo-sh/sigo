import {
  arrangeInbox,
  partitionSnoozed,
  sameTerminalReference,
  type ControlHolder,
  type InboxEntry,
  type TerminalReference,
} from "@sigo/terminals/contract";

// 窗格标题栏和等你回复条（MainCards 画板，G3）的纯计算：窗格对应的 Inbox 条目、还有几个在等你、等了多久、
// 谁在操作。数字口径与侧栏 Inbox 段的角标一致：顶层「等你处理」行，静音和稍后提醒中的不算。

/** 侧栏角标的数字：等你处理的顶层条目，静音和稍后提醒中的不计。 */
export function waitingEntries(entries: readonly InboxEntry[]): InboxEntry[] {
  const [attention] = arrangeInbox(partitionSnoozed(entries).entries);
  return (attention?.rows ?? []).flatMap(({ entry }) => (entry.mark.muted ? [] : [entry]));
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

/** 「等你回复 · N 分钟」里的时长；不到一分钟写「刚刚」，满一小时按小时。 */
export function waitedLabel(since: number | null, now: number): string {
  if (since === null) return "";
  const minutes = Math.floor(Math.max(0, now - since) / 60_000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟`;
  return `${Math.floor(minutes / 60)} 小时`;
}

/**
 * 别处在操作时胶囊里的名字。设备用它在环境里的显示名；`computer` 在 Web 上是「这台电脑」，
 * 在桌面上就是本机另一个窗格或窗口。不知道是谁时写「另一台设备」。
 */
export function holderName(holder: ControlHolder | undefined, desktop: boolean): string {
  if (holder?.kind === "computer") return desktop ? "另一个窗格" : "这台电脑";
  return holder?.name?.trim() || "另一台设备";
}

/** 「iPhone 刚输入过」：西文名后空一格，中文名直接接。 */
export function otherInputLabel(name: string): string {
  return `${name}${/[!-~]$/.test(name) ? " " : ""}刚输入过`;
}

// G6a 窗格异常态（DeskStatePanes 画板）的文案：进程已退出、电脑失联、别处刚输入过。

/** 「2 分钟前」；不到一分钟写「刚刚」，满一小时按小时。不知道时间时为空。 */
export function agoLabel(at: number | null, now: number): string {
  const span = waitedLabel(at, now);
  return span === "刚刚" || !span ? span : `${span}前`;
}

/** 退出条：「进程已退出 · 代码 1 · 2 分钟前」；被信号结束（没有退出码）时不写代码。 */
export function exitLabel(code: number | null, at: number | null, now: number): string {
  return ["进程已退出", code === null ? "" : `代码 ${code}`, agoLabel(at, now)]
    .filter(Boolean)
    .join(" · ");
}

/** 失联条：「vps-tokyo 失联 3 分钟 · 这是失联前的画面，agent 照常在跑」；不到一分钟写「刚刚失联」。 */
export function lostLabel(computer: string, since: number, now: number): string {
  const span = waitedLabel(since, now);
  const lost = span === "刚刚" ? "刚刚失联" : `失联 ${span}`;
  return `${computer} ${lost} · 这是失联前的画面，agent 照常在跑`;
}

/** 别处刚输入提示：「iPhone 17 Pro 刚在这个终端输入」，西文名后空一格。 */
export function otherInputNoticeLabel(name: string): string {
  return `${name}${/[!-~]$/.test(name) ? " " : ""}刚在这个终端输入`;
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
