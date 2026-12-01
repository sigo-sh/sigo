import {
  applyInboxEvent,
  inboxEntryIdentity,
  readInboxEvents,
  terminalInboxSchema,
  type InboxEntry,
  type InboxMarkAction,
  type TerminalInbox,
} from "@sigo/terminals/contract";
import { useSyncExternalStore } from "react";

import {
  computerClient,
  environmentKey,
  type ComputerScope,
  workbenchProof,
  type EnvironmentClient,
} from "../environment/environment-api.ts";
import {
  localProjectionStreams,
  subscribeProjectionStreams,
} from "../environment/local-projection-streams.ts";
import { useWorkbench } from "../workbench/workbench-context.ts";

/** 流断开后重新订阅的间隔。 */
const RESUBSCRIBE_MS = 3000;

/** 订阅一台电脑的 Inbox 流（NDJSON）：经中继带设备证明，本机经桌面协议或同源 `/api`。 */
async function* inboxEvents(client: EnvironmentClient, signal: AbortSignal) {
  const proof = await workbenchProof(client, "inbox", signal);
  const response = await client.api.post("/api/inbox/stream", {
    json: proof,
    signal,
  });
  if (!response.body) throw new Error("Missing inbox stream.");
  const reader = response.body.pipeThrough(new TextDecoderStream(), { signal: signal }).getReader();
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
  client: EnvironmentClient,
  signal: AbortSignal,
  update: (inbox: TerminalInbox) => void,
  fail: () => void,
) {
  while (!signal.aborted) {
    let inbox: TerminalInbox | undefined;
    // 多个工作台共用本机 HTTP 连接池时，每轮只读最新快照，再把连接让给 Host。
    const snapshotOnly = client.target.via === "local" && !localProjectionStreams();
    const cycle = new AbortController();
    const reading = AbortSignal.any([signal, cycle.signal]);
    const stop =
      client.target.via === "local" ? subscribeProjectionStreams(() => cycle.abort()) : undefined;
    try {
      if (snapshotOnly) {
        const proof = await workbenchProof(client, "inbox", reading);
        inbox = terminalInboxSchema.parse(
          await client.api.post("/api/inbox", { json: proof, signal: reading }).json(),
        );
        update(inbox);
      } else {
        for await (const event of inboxEvents(client, reading)) {
          inbox = applyInboxEvent(inbox, event);
          update(inbox);
        }
      }
    } catch {
      // 连接条件变化时下一轮直接按新方式订阅。
    } finally {
      stop?.();
    }
    if (signal.aborted) return;
    if (cycle.signal.aborted) continue;
    if (!snapshotOnly || !inbox) fail();
    await pause(RESUBSCRIBE_MS, signal);
  }
}

export interface InboxState {
  inbox: TerminalInbox | undefined;
  /** 最近一次订阅断开，正在重连；已有的 Inbox 保留到新快照到来。 */
  disconnected: boolean;
}

// 每台电脑一条 Inbox 订阅，侧栏汇总、标签栏状态点和 ⌘K 共用：第一个使用者挂上时开始跟流，
// 最后一个卸下后稍等再停（重新渲染时订阅函数会换一次，不能因此断流重连）。
const EMPTY_INBOX: InboxState = { inbox: undefined, disconnected: false };
/** 最后一个使用者卸下后多久停掉这台电脑的流。 */
const RELEASE_MS = 2_000;

interface InboxStore {
  state: InboxState;
  listeners: Set<() => void>;
  controller: AbortController | undefined;
  release: ReturnType<typeof setTimeout> | undefined;
}

const stores = new Map<string, InboxStore>();

function inboxStore(client: EnvironmentClient): InboxStore {
  const key = environmentKey(client.target);
  let store = stores.get(key);
  if (!store) {
    store = { state: EMPTY_INBOX, listeners: new Set(), controller: undefined, release: undefined };
    stores.set(key, store);
  }
  return store;
}

function setInboxState(store: InboxStore, next: (current: InboxState) => InboxState) {
  store.state = next(store.state);
  for (const listener of store.listeners) listener();
}

function subscribeInbox(client: EnvironmentClient, listener: () => void) {
  const store = inboxStore(client);
  store.listeners.add(listener);
  clearTimeout(store.release);
  store.release = undefined;
  if (!store.controller) {
    const controller = new AbortController();
    store.controller = controller;
    void followInbox(
      client,
      controller.signal,
      (inbox) => {
        if (!controller.signal.aborted)
          setInboxState(store, () => ({ inbox, disconnected: false }));
      },
      () => {
        if (!controller.signal.aborted)
          setInboxState(store, (current) => ({ ...current, disconnected: true }));
      },
    );
  }
  return () => {
    store.listeners.delete(listener);
    if (store.listeners.size || !store.controller) return;
    clearTimeout(store.release);
    store.release = setTimeout(() => {
      if (store.listeners.size) return;
      store.controller?.abort();
      store.controller = undefined;
      store.release = undefined;
      store.state = EMPTY_INBOX;
    }, RELEASE_MS);
  };
}

/** 一台电脑的 Inbox；还不知道是哪台电脑时为空。 */
export function useComputerInbox(environmentId: string | undefined): InboxState {
  const current = useWorkbench();
  const client = environmentId ? computerClient(current, environmentId) : undefined;
  return useSyncExternalStore(
    (listener) => (client ? subscribeInbox(client, listener) : () => undefined),
    () => (client ? inboxStore(client).state : EMPTY_INBOX),
  );
}

// 多台电脑的快照：各台状态都没变时返回同一个数组，useSyncExternalStore 才不会反复重渲染。
// 按电脑组合分开缓存：侧栏和 ⌘K 可能同时订阅不同的组合。
const snapshots = new Map<string, readonly InboxState[]>();

function inboxSnapshot(clients: readonly EnvironmentClient[]): readonly InboxState[] {
  const key = clients.map(({ target }) => environmentKey(target)).join("\n");
  const states = clients.map((client) => inboxStore(client).state);
  const last = snapshots.get(key);
  if (last && last.every((state, index) => state === states[index])) return last;
  snapshots.set(key, states);
  return states;
}

/** 侧栏按电脑汇总：各台电脑的 Inbox，顺序与传入的环境 id 一致。 */
export function useInboxes(environmentIds: readonly string[]): readonly InboxState[] {
  const current = useWorkbench();
  const clients = environmentIds.map((environmentId) => computerClient(current, environmentId));
  return useSyncExternalStore(
    (listener) => {
      const stops = clients.map((client) => subscribeInbox(client, listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    () => inboxSnapshot(clients),
  );
}

/**
 * 记一次 Inbox 标记（已读、1 小时后提醒、静音、取消静音）。标记存在环境上，结果经 Inbox 流回来，
 * 所有受信设备一致；这里不在本地先改，失败时由调用方提示。
 */
export async function markInbox(
  current: ComputerScope,
  entry: InboxEntry,
  action: InboxMarkAction,
  signal?: AbortSignal,
) {
  const client = computerClient(current, entry.reference.environmentId);
  const proof = await workbenchProof(client, "inbox", signal);
  await client.api.post("/api/inbox/mark", {
    json: { ...proof, mark: { action, entry: inboxEntryIdentity(entry) } },
    ...(signal && { signal }),
  });
}
