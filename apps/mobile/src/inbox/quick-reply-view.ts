import {
  inboxGroupOf,
  type ControlHolder,
  type InboxAgent,
  type InboxGroup,
  type QuickReplyInput,
  type QuickReplyKey,
  type StaleRequest,
} from "@sigo/terminals/contract";

import { elapsedSpan, formatElapsedSpan } from "./inbox-view.ts";

// 快速回复页（IOSQuickReply）与过期页（IOSStateStale）的文案。按键只是字面的键，不推断 TUI 选项含义。

/** 摘要卡和快速回复页都只展示 1–3、回车、esc，不推断 TUI 选项。 */
export const CARD_REPLY_KEYS: readonly QuickReplyKey[] = ["1", "2", "3", "enter", "esc"];

/** 快速回复页按画板将五键放在同一行。 */
export const KEY_ROWS: readonly (readonly QuickReplyKey[])[] = [CARD_REPLY_KEYS];

export function keyGlyph(key: QuickReplyKey): string {
  return key === "enter" ? "⏎" : key;
}

export function keyLabel(key: QuickReplyKey): string {
  if (key === "enter") return "Enter";
  if (key === "esc") return "Esc";
  return `Press ${key}`;
}

/** Screen-reader labels for inline reply keys: "Send 1", "Send Enter", "Send esc". */
export function cardKeyLabel(key: QuickReplyKey): string {
  return key === "enter" ? "Send Enter" : `Send ${keyGlyph(key)}`;
}

/** Relative past time: "6 min ago", or "just now" when under 1 minute. */
export function ago(at: number, now: number): string {
  const span = elapsedSpan(at, now);
  if (!span) return "";
  if (span.kind === "just-now") return "just now";
  return `${formatElapsedSpan(span)} ago`;
}

/** Handler display name: computer name for local owner, or fallback "Another device". */
export function handlerName(holder: ControlHolder, computerName: string): string {
  return holder.kind === "computer" ? computerName : holder.name || "Another device";
}

/** Replied input description on the stale-request screen. */
export function describeInput(input: QuickReplyInput | null): string {
  if (!input) return "Typed in terminal";
  return input.kind === "key" ? keyLabel(input.key) : input.text;
}

const STATE_TEXT: Record<NonNullable<InboxAgent["state"]>, string> = {
  idle: "idle",
  working: "in progress",
  done: "done",
  blocked: "needs you",
  error: "in error",
};

/** Current agent status line at the bottom of the stale-request card. */
export function agentNow(agent: InboxAgent | null): { text: string; group: InboxGroup | null } {
  if (!agent) return { text: "Terminal has ended", group: null };
  if (!agent.state) return { text: "Agent has not reported a state", group: "idle" };
  return {
    text:
      agent.state === "blocked" ? "Agent needs you now" : `Agent is ${STATE_TEXT[agent.state]} now`,
    group: inboxGroupOf(agent.state),
  };
}

/** Stale-request title and explanation; `where` is the handler display name when known. */
export function staleCopy(
  stale: StaleRequest,
  where: string | null,
): { title: string; body: string; canOpen: boolean } {
  switch (stale.status) {
    case "handled":
      return {
        title: "Stale request",
        body: where
          ? `Someone replied on ${where} after this notification was sent. To avoid running it twice, replies are no longer offered here.`
          : "This request was already handled elsewhere. To avoid running it twice, replies are no longer offered here.",
        canOpen: true,
      };
    case "superseded":
      return {
        title: "Stale request",
        body: "The agent moved on to a newer request. To avoid sending the wrong reply, open the terminal to see the latest frame.",
        canOpen: true,
      };
    case "unverifiable":
      return {
        title: "Unable to verify request",
        body: "The computer could not confirm whether this request is still waiting. To avoid running it twice, open the terminal to check.",
        canOpen: true,
      };
    case "terminal_unavailable":
      return {
        title: "Terminal has ended",
        body: "The original terminal has ended or is no longer available, so replies are no longer offered here.",
        canOpen: false,
      };
  }
}
