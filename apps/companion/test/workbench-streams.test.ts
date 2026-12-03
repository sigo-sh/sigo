import type { InboxEntry, TerminalInbox } from "@sigo/terminals/contract";
import { expect, test, vi } from "vitest";

import { streamInbox } from "../src/workbench.ts";

// 工作台流的生命周期（SIGO-121）：桌面主进程不再经本机监听转发，协议 handler 直接返回这里的 `Response`。
// 它把工作台窗口的 lifetime 接到 `access.watch`（写法与 apps/desktop/src/local-workbench.ts 相同）：窗口关闭即 lifetime 中止，
// 进行中的 Inbox 流要在服务端结束、放掉投影订阅；消费方取消（渲染进程放弃读取）同样放掉。终端画面走数据通道
// （ADR-0028），见 terminal-data-channel.test.ts。

/** 与桌面主进程同样的窗口生命周期接线。 */
function workbenchWindow() {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  return {
    close: () => lifetime.abort(),
    access: {
      controlScopeId: "window-1",
      holder: () => ({ kind: "computer" }) as const,
      active: () => !signal.aborted,
      mayControl: () => !signal.aborted,
      authorize: () => undefined,
      watch(controller: AbortController) {
        const abort = () => controller.abort();
        if (signal.aborted) abort();
        else signal.addEventListener("abort", abort, { once: true });
        return () => signal.removeEventListener("abort", abort);
      },
    },
  };
}

async function readLines(reader: ReadableStreamDefaultReader<string>, count: number) {
  let text = "";
  while (text.split("\n").length <= count) {
    const { done, value } = await reader.read();
    if (done) break;
    text += value;
  }
  return text
    .split("\n")
    .slice(0, count)
    .map((line): unknown => JSON.parse(line));
}

/** Inbox 投影替身：记着当前订阅数，`publish` 换一份 Inbox 并通知订阅者。 */
function fakeInbox() {
  let inbox: TerminalInbox = { entries: [], fallback: null };
  const listeners = new Set<() => void>();
  return {
    listeners,
    publish(next: TerminalInbox) {
      inbox = next;
      for (const listener of listeners) listener();
    },
    source: {
      current: () => ({ inbox }),
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
  };
}

test("关闭工作台窗口：进行中的 Inbox 流在服务端结束，投影订阅被放掉", async () => {
  const agents = fakeInbox();
  const window = workbenchWindow();
  const response = streamInbox(agents.source, window.access);
  expect(response.status).toBe(200);
  if (!response.body) throw new Error("Inbox 流没有响应体。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  expect(await readLines(reader, 1)).toEqual([
    { kind: "snapshot", inbox: { entries: [], fallback: null } },
  ]);
  expect(agents.listeners.size).toBe(1);

  window.close();
  await expect(reader.read()).resolves.toEqual({ done: true, value: undefined });
  expect(agents.listeners.size).toBe(0);
});

test("渲染进程放弃读取：Inbox 流取消后投影订阅被放掉", async () => {
  const agents = fakeInbox();
  const response = streamInbox(agents.source, workbenchWindow().access);
  await response.body?.cancel();
  expect(agents.listeners.size).toBe(0);
});

test("Inbox 流积压超过上限：以错误断开并放掉订阅，客户端重连后从新快照开始", async () => {
  const agents = fakeInbox();
  const response = streamInbox(agents.source, workbenchWindow().access);
  const reader = response.body?.getReader();
  // 消费方不读：每次换一份标题不同的大 fallback（降级列表变了就发整份快照），直到积压超过上限。
  for (let round = 0; round < 40 && agents.listeners.size; round++)
    agents.publish({
      entries: [],
      fallback: [
        {
          reference: { environmentId: "env-1", coreId: "core-1", address: "t1" },
          title: `${round}`.padEnd(64 * 1024, "x"),
        },
      ],
    });
  expect(agents.listeners.size).toBe(0);
  await expect(reader?.read()).rejects.toThrow("inbox stream backlog");
});

/** 一条进行中的 Inbox 条目；标题撑到 64 KiB，几条就能把积压推过上限。 */
function bulkyEntry(address: string): InboxEntry {
  return {
    reference: { environmentId: "env-1", coreId: "core-1", address },
    createdAt: null,
    group: "active",
    state: "working",
    title: address.padEnd(64 * 1024, "x"),
    agent: null,
    kind: null,
    message: null,
    progress: null,
    since: null,
    turn: 0,
    parent: null,
    cwd: null,
    request: null,
    mark: { read: false, snoozedUntil: null, remindedAt: null, muted: false },
  };
}

test("一次投影变化的增量把积压推过上限：流断开后不再写，不抛进投影的通知循环，后面的订阅者照常收到", async () => {
  const agents = fakeInbox();
  const response = streamInbox(agents.source, workbenchWindow().access);
  const reader = response.body?.getReader();
  const after = vi.fn();
  agents.source.subscribe(after);
  // 消费方不读；20 条 64 KiB 的条目增量（共 1.25 MiB）在同一次通知里写出，写到一半就超限。
  const entries = Array.from({ length: 20 }, (_, index) => bulkyEntry(`t${index}`));
  expect(() => agents.publish({ entries, fallback: null })).not.toThrow();
  expect(after).toHaveBeenCalledTimes(1);
  expect(agents.listeners.size).toBe(1);
  await expect(reader?.read()).rejects.toThrow("inbox stream backlog");
});

test("请求方中止（渲染进程放弃 fetch，没走 cancel）：Inbox 流结束并放掉订阅", async () => {
  const agents = fakeInbox();
  const request = new AbortController();
  const response = streamInbox(agents.source, workbenchWindow().access, request.signal);
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
  if (!reader) throw new Error("Inbox 流没有响应体。");
  await readLines(reader, 1);
  expect(agents.listeners.size).toBe(1);
  request.abort();
  expect(agents.listeners.size).toBe(0);
  await expect(reader.read()).resolves.toEqual({ done: true, value: undefined });
});
