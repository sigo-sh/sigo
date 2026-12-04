import type { PushContent } from "@sigo/notifications/contract";
import {
  sameInboxRequest,
  type InboxMarkAction,
  type QuickReplyInput,
} from "@sigo/terminals/contract";

import type { ComputerInbox } from "./inbox/account-inbox-feed.ts";

// 锁屏通知动作（ADR-0007「iOS / Android 锁屏通知」）的纯逻辑：动作清单、动作到回复输入的换算，
// 以及打开 App 时哪些已显示的通知该清掉。不含 React 与原生调用，便于单测。

/** 等你处理通知上的动作标识：按键和文本回复要解锁，已读和稍后提醒不用。 */
export const PUSH_ACTION = {
  key1: "sigo.key.1",
  key2: "sigo.key.2",
  enter: "sigo.key.enter",
  reply: "sigo.reply",
  read: "sigo.read",
  snooze: "sigo.snooze",
} as const;

/**
 * 通知类别里的动作，顺序同设计稿（1、2、⏎、回复…），之后是已读和稍后提醒。
 * `confirmInApp`：Android 12 以下系统不支持「解锁才执行」，按键和回复改为打开 App 进快速回复页确认。
 */
export function pushActions(confirmInApp: boolean) {
  const guarded = {
    isAuthenticationRequired: true,
    opensAppToForeground: confirmInApp,
  };
  const harmless = { opensAppToForeground: false };
  return [
    { identifier: PUSH_ACTION.key1, buttonTitle: "1", options: guarded },
    { identifier: PUSH_ACTION.key2, buttonTitle: "2", options: guarded },
    { identifier: PUSH_ACTION.enter, buttonTitle: "⏎", options: guarded },
    {
      identifier: PUSH_ACTION.reply,
      buttonTitle: "Reply…",
      textInput: { submitButtonTitle: "Send", placeholder: "Reply…" },
      options: guarded,
    },
    { identifier: PUSH_ACTION.read, buttonTitle: "Mark as read", options: harmless },
    { identifier: PUSH_ACTION.snooze, buttonTitle: "Remind in 1 hour", options: harmless },
  ];
}

/** 一次动作要做的事：发送按键或文本、记 Inbox 标记，或者什么都不做（未知动作、空回复）。 */
export type PushActionIntent =
  | { kind: "reply"; input: QuickReplyInput }
  | { kind: "mark"; action: Extract<InboxMarkAction, "read" | "snooze"> }
  | { kind: "none" };

const KEYS = {
  [PUSH_ACTION.key1]: "1",
  [PUSH_ACTION.key2]: "2",
  [PUSH_ACTION.enter]: "enter",
} as const;

export function pushActionIntent(identifier: string, userText?: string): PushActionIntent {
  if (identifier in KEYS)
    return { kind: "reply", input: { kind: "key", key: KEYS[identifier as keyof typeof KEYS] } };
  if (identifier === PUSH_ACTION.reply) {
    // 回复只发单行：换行折成空格，控制字符由电脑端的校验拒绝。
    const text = (userText ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim();
    return text ? { kind: "reply", input: { kind: "text", text } } : { kind: "none" };
  }
  if (identifier === PUSH_ACTION.read) return { kind: "mark", action: "read" };
  if (identifier === PUSH_ACTION.snooze) return { kind: "mark", action: "snooze" };
  return { kind: "none" };
}

/**
 * 打开 App 时的对账：已显示的通知里，「已在别处处理」一律清掉；等你处理的，只要它那台电脑的
 * Inbox 已连上且里面已经没有这项请求，也清掉。电脑没连上时不动，出错和已完成的提醒留给用户自己清。
 */
export function stalePresented(
  presented: readonly { environmentId: string; content: PushContent }[],
  inboxes: readonly ComputerInbox[],
): boolean[] {
  return presented.map(({ environmentId, content }) => {
    if (content.state === "handled") return true;
    const { request } = content;
    if (content.state !== "blocked" || !request) return false;
    const computer = inboxes.find(({ computer }) => computer.id === environmentId);
    if (!computer?.connected || !computer.inbox) return false;
    return !computer.inbox.entries.some(
      (entry) => entry.request && sameInboxRequest(entry.request, request),
    );
  });
}
