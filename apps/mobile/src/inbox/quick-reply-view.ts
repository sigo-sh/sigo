import {
  inboxGroupOf,
  QUICK_REPLY_KEYS,
  type ControlHolder,
  type InboxAgent,
  type InboxGroup,
  type QuickReplyInput,
  type QuickReplyKey,
  type StaleRequest,
} from "@sigo/terminals/contract";

import { elapsed } from "./inbox-view.ts";

// 快速回复页（IOSQuickReply）与过期页（IOSStateStale）的文案。按键只是字面的键，不推断 TUI 选项含义。

/** 按键栏：数字一行，回车与 Esc 一行。 */
export const KEY_ROWS: readonly (readonly QuickReplyKey[])[] = [
  QUICK_REPLY_KEYS.filter((key) => key !== "enter" && key !== "esc"),
  ["enter", "esc"],
];

/** 摘要卡的卡内回复键：画板固定 1–3、回车、esc（决策 0036），不推断 TUI 选项。 */
export const CARD_REPLY_KEYS: readonly QuickReplyKey[] = ["1", "2", "3", "enter", "esc"];

export function keyGlyph(key: QuickReplyKey): string {
  return key === "enter" ? "⏎" : key;
}

export function keyLabel(key: QuickReplyKey): string {
  if (key === "enter") return "回车";
  if (key === "esc") return "Esc";
  return `按 ${key}`;
}

/** 卡内回复键的读屏名按画板写「发送 1」「发送回车」「发送 esc」。 */
export function cardKeyLabel(key: QuickReplyKey): string {
  return key === "enter" ? "发送回车" : `发送 ${keyGlyph(key)}`;
}

/** 「6 分钟前」；不足一分钟写「刚刚」。 */
export function ago(at: number, now: number): string {
  const span = elapsed(at, now, "long");
  return span === "刚刚" ? span : `${span}前`;
}

/** 处理者的称呼：同机桌面工作台写电脑名，未命名的设备写「另一台设备」。 */
export function handlerName(holder: ControlHolder, computerName: string): string {
  return holder.kind === "computer" ? computerName : holder.name || "另一台设备";
}

/** 过期页里「已答复」那一行写发了什么：快速回复按的键或文本；在终端里直接输入的不知道内容。 */
export function describeInput(input: QuickReplyInput | null): string {
  if (!input) return "在终端里输入";
  return input.kind === "key" ? keyLabel(input.key) : input.text;
}

const STATE_TEXT: Record<NonNullable<InboxAgent["state"]>, string> = {
  idle: "空闲",
  working: "进行中",
  done: "已完成",
  blocked: "在等你处理",
  error: "出错了",
};

/** 过期页底部「agent 现在空闲」与它的状态色分组；终端已不在时没有分组。 */
export function agentNow(agent: InboxAgent | null): { text: string; group: InboxGroup | null } {
  if (!agent) return { text: "终端已经结束", group: null };
  if (!agent.state) return { text: "agent 现在没有上报状态", group: "idle" };
  return { text: `agent 现在${STATE_TEXT[agent.state]}`, group: inboxGroupOf(agent.state) };
}

/** 过期页的标题和说明；`where` 是处理者的称呼（对不上处理者时为 null）。 */
export function staleCopy(
  stale: StaleRequest,
  where: string | null,
): { title: string; body: string; canOpen: boolean } {
  switch (stale.status) {
    case "handled":
      return {
        title: "这个问题已经处理过了",
        body: where
          ? `通知发出后，有人在 ${where} 上答复了。为了不重复执行，这里不再提供回复。`
          : "这个问题已在别处处理。为了不重复执行，这里不再提供回复。",
        canOpen: true,
      };
    case "superseded":
      return {
        title: "agent 换了新问题",
        body: "原来的问题已被新问题替代。为了不答错，这里不再提供回复，请打开终端看最新画面。",
        canOpen: true,
      };
    case "unverifiable":
      return {
        title: "无法核对这个问题",
        body: "电脑无法确认这个问题是否仍在等待。为了不重复执行，请打开终端核对。",
        canOpen: true,
      };
    case "terminal_unavailable":
      return {
        title: "终端已经结束",
        body: "原终端已结束或失效，这里不再提供回复。",
        canOpen: false,
      };
  }
}
