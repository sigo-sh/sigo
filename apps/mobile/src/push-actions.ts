import type { PushContent } from "@sigo/notifications/contract";
import {
  sameInboxRequest,
  type InboxMarkAction,
  type QuickReplyInput,
} from "@sigo/terminals/contract";

import type { ComputerInbox } from "./inbox/account-inbox-feed.ts";

// Pure logic for lock-screen notification actions (ADR-0007 "iOS / Android Lock-Screen Notifications"):
// action list, mapping actions to reply inputs, and determining which presented notifications to clear on app open.
// React-free and native-call-free for easy unit testing.

/** Action identifiers on "Needs you" notifications: keys and text replies require unlock; mark as read and snooze do not. */
export const PUSH_ACTION = {
  key1: "sigo.key.1",
  key2: "sigo.key.2",
  enter: "sigo.key.enter",
  reply: "sigo.reply",
  read: "sigo.read",
  snooze: "sigo.snooze",
} as const;

/**
 * Actions in the notification category, matching the design board order (1, 2, Enter, Reply...), followed by mark as read and snooze.
 * `confirmInApp`: systems below Android 12 do not support "require unlock before action", so keys and replies open the app to the quick reply page for confirmation.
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

/** Intent of a single action: send a key or text reply, mark in Inbox, or do nothing (unknown action, empty reply). */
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
    // Replies send a single line only: collapse newlines into spaces; control characters are rejected by validation on the computer side.
    const text = (userText ?? "").replace(/\s*[\r\n]+\s*/g, " ").trim();
    return text ? { kind: "reply", input: { kind: "text", text } } : { kind: "none" };
  }
  if (identifier === PUSH_ACTION.read) return { kind: "mark", action: "read" };
  if (identifier === PUSH_ACTION.snooze) return { kind: "mark", action: "snooze" };
  return { kind: "none" };
}

/**
 * Reconciliation on app open: among presented notifications, always clear "handled elsewhere";
 * for "Needs you", clear if that computer's Inbox is connected and no longer contains the request.
 * Leave untouched if the computer is disconnected; let the user clear error and done reminders themselves.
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
