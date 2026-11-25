import {
  applyInboxEvent,
  readInboxEvents,
  type InboxEntry,
  type TerminalInbox,
} from "@sigo/terminals/contract";
import { useEffect, useState, useSyncExternalStore } from "react";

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

export function useInbox(): InboxState {
  const [state, setState] = useState<InboxState>({ inbox: undefined, disconnected: false });
  useEffect(() => {
    const controller = new AbortController();
    void followInbox(
      controller.signal,
      (inbox) => setState({ inbox, disconnected: false }),
      () => setState((current) => ({ ...current, disconnected: true })),
    );
    return () => controller.abort();
  }, []);
  return state;
}

// —— 已读：过渡实现 ——
// 领域模型把已读归环境（Inbox 标记，SIGO-77 落到 Companion 的 notifications.sqlite，所有受信设备一致）。
// 在那之前先按本浏览器记：键是条目当前的请求身份，同一终端进入新 turn 或换了状态即变回未读。

const READS_KEY = "sigo:inbox-read";
const MAX_READS = 500;
const readListeners = new Set<() => void>();
let reads: readonly string[] = loadReads();

function loadReads(): readonly string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(READS_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    // 存储不可用（隐私窗口、被禁用）时只在本页记住。
    return [];
  }
}

function readKey({ reference, turn, state, since }: InboxEntry) {
  return JSON.stringify([
    reference.environmentId,
    reference.coreId,
    reference.address,
    turn,
    state,
    since,
  ]);
}

export function markInboxRead(entry: InboxEntry) {
  const key = readKey(entry);
  if (reads.includes(key)) return;
  reads = [...reads, key].slice(-MAX_READS);
  try {
    localStorage.setItem(READS_KEY, JSON.stringify(reads));
  } catch {
    // 写不进存储时本页仍按已读显示。
  }
  for (const listener of readListeners) listener();
}

function subscribeReads(listener: () => void) {
  readListeners.add(listener);
  return () => {
    readListeners.delete(listener);
  };
}

/** 当前已读键；条目的键不在里面就是未读。 */
export function useInboxReads(): (entry: InboxEntry) => boolean {
  const current = useSyncExternalStore(subscribeReads, () => reads);
  return (entry) => !current.includes(readKey(entry));
}
