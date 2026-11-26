import {
  applyInboxEvent,
  inboxEntryIdentity,
  readInboxEvents,
  type InboxEntry,
  type InboxMarkAction,
  type TerminalInbox,
} from "@sigo/terminals/contract";
import { useSyncExternalStore } from "react";

import { api, workbenchProof } from "./environment-api.ts";

/** 流断开后重新订阅的间隔。 */
const RESUBSCRIBE_MS = 3000;

/** 订阅 Inbox 流（NDJSON）：Web 经中继带设备证明，桌面工作台直连本机 core 的同一份投影。 */
async function* inboxEvents(signal: AbortSignal) {
  const proof = await workbenchProof("inbox", signal);
  const response = await api.post("/api/inbox/stream", { json: proof, signal });
  if (!response.body) throw new Error("Missing inbox stream.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  async function* chunks() {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
  }
  yield* readInboxEvents(chunks());
}

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
    signal.addEventListener("abort", done, { once: true });
  });
}

/** 一直跟着 Inbox 流：流结束或失败（core 断开、会话失效）后稍等再从新快照开始。 */
async function followInbox(
  signal: AbortSignal,
  update: (inbox: TerminalInbox) => void,
  fail: () => void,
) {
  while (!signal.aborted) {
    let inbox: TerminalInbox | undefined;
    try {
      for await (const event of inboxEvents(signal)) {
        inbox = applyInboxEvent(inbox, event);
        update(inbox);
      }
    } catch {
      // 断开原因（503 core 不可用、401 会话失效、网络）对侧栏都一样：标出断开并重连。
    }
    if (signal.aborted) return;
    fail();
    await pause(RESUBSCRIBE_MS, signal);
  }
}

export interface InboxState {
  inbox: TerminalInbox | undefined;
  /** 最近一次订阅断开，正在重连；已有的 Inbox 保留到新快照到来。 */
  disconnected: boolean;
}

// 侧栏 Inbox 和标签栏状态点共用一条订阅：第一个使用者挂上时开始跟流，最后一个卸下时停掉并清空。
const EMPTY_INBOX: InboxState = { inbox: undefined, disconnected: false };
let inboxState = EMPTY_INBOX;
const inboxListeners = new Set<() => void>();
let inboxController: AbortController | undefined;

function setInboxState(next: InboxState | ((current: InboxState) => InboxState)) {
  inboxState = typeof next === "function" ? next(inboxState) : next;
  for (const listener of inboxListeners) listener();
}

function subscribeInbox(listener: () => void) {
  inboxListeners.add(listener);
  if (!inboxController) {
    const controller = new AbortController();
    inboxController = controller;
    void followInbox(
      controller.signal,
      (inbox) => {
        if (!controller.signal.aborted) setInboxState({ inbox, disconnected: false });
      },
      () => {
        if (!controller.signal.aborted)
          setInboxState((current) => ({ ...current, disconnected: true }));
      },
    );
  }
  return () => {
    inboxListeners.delete(listener);
    if (inboxListeners.size || !inboxController) return;
    inboxController.abort();
    inboxController = undefined;
    inboxState = EMPTY_INBOX;
  };
}

export function useInbox(): InboxState {
  return useSyncExternalStore(subscribeInbox, () => inboxState);
}

/**
 * 记一次 Inbox 标记（已读、1 小时后提醒、静音、取消静音）。标记存在环境上，结果经 Inbox 流回来，
 * 所有受信设备一致；这里不在本地先改，失败时由调用方提示。
 */
export async function markInbox(entry: InboxEntry, action: InboxMarkAction, signal?: AbortSignal) {
  const proof = await workbenchProof("inbox", signal);
  await api.post("/api/inbox/mark", {
    json: { ...proof, mark: { action, entry: inboxEntryIdentity(entry) } },
    ...(signal && { signal }),
  });
}
