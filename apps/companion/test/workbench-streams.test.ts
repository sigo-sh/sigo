import { CoreSessions, type CoreSession } from "@sigo/environment/server";
import type { InboxEntry, TerminalInbox } from "@sigo/terminals/contract";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test, vi } from "vitest";

import {
  handleWorkbenchApi,
  streamInbox,
  TerminalReruns,
  type WorkbenchAccess,
} from "../src/workbench.ts";

// 工作台流的生命周期（SIGO-121）：桌面主进程不再经本机监听转发，协议 handler 直接返回这里的 `Response`。
// 它把工作台窗口的 lifetime 接到 `access.watch`（写法与 apps/desktop/src/local-workbench.ts 相同）：窗口关闭即 lifetime 中止，
// 进行中的终端流和 Inbox 流都要在服务端结束、放掉 core 订阅；消费方取消（渲染进程放弃读取）同样放掉。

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

function unused(): never {
  throw new Error("这个测试只查看终端。");
}

/** 一个只有运行中终端 t1 的 core：查看流先给尺寸和一段输出，之后一直等到被中止或被收尾。 */
function fakeCore() {
  const observers = { open: 0, released: 0 };
  const core: CoreSession = {
    coreId: "core-1",
    name: "core",
    directory: { terminals: [{ address: "t1", state: "live" }] },
    async *observe(_address, signal, onRoute) {
      onRoute?.({
        socket: "/test/core.sock",
        coreId: "core-1",
        address: "t1",
        pid: 1,
        createdMs: 42,
      });
      observers.open++;
      try {
        yield { kind: "resize", cols: 80, rows: 24 };
        yield { kind: "data", data: new TextEncoder().encode("hi") };
        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
      } finally {
        observers.released++;
      }
    },
    documents: unused,
    follow: unused,
    terminal: unused,
    run: unused,
    kill: unused,
    label: unused,
    screen: unused,
    openActive: unused,
    input: unused,
  };
  class OneCore extends CoreSessions {
    override async find(coreId: string) {
      return coreId === core.coreId ? core : undefined;
    }
  }
  const coreSessions = new OneCore([]);
  return {
    observers,
    options: {
      coreSessions,
      environmentId: "env-1",
      terminalControl: new TerminalControl(coreSessions, "env-1"),
      reruns: new TerminalReruns(coreSessions, "env-1"),
    },
  };
}

async function observe(
  options: Parameters<typeof handleWorkbenchApi>[1],
  access: WorkbenchAccess,
  extra: { output?: boolean; imagePaste?: boolean } = {},
) {
  const response = await handleWorkbenchApi(
    {
      method: "POST",
      path: "/api/observe",
      json: async () => ({
        reference: { environmentId: "env-1", coreId: "core-1", address: "t1" },
        ...extra,
      }),
    },
    options,
    access,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/x-ndjson");
  if (!response.body) throw new Error("终端流没有响应体。");
  return response.body.pipeThrough(new TextDecoderStream()).getReader();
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

test.each([false, true])("经中继的查看能力跟随 Host 图片校验能力 %s", async (available) => {
  const { options } = fakeCore();
  const { access } = workbenchWindow();
  const reader = await observe(
    { ...options, imagePasteAvailable: () => available },
    { ...access, relay: true },
    { imagePaste: true },
  );
  try {
    const [, control] = await readLines(reader, 2);
    expect(control).toMatchObject({ kind: "control" });
    expect(typeof control === "object" && control && "imagePaste" in control).toBe(available);
  } finally {
    await reader.cancel();
  }
});

test("关闭工作台窗口：进行中的终端流在服务端结束，core 查看流被放掉", async () => {
  const { observers, options } = fakeCore();
  const window = workbenchWindow();
  const reader = await observe(options, window.access);
  // 第一条事件定下 200 后挂上控制权投影，它的快照紧跟尺寸插入。
  expect(await readLines(reader, 3)).toEqual([
    { kind: "resize", cols: 80, rows: 24 },
    expect.objectContaining({ kind: "control", owner: "none" }),
    { kind: "data", data: Buffer.from("hi").toString("base64") },
  ]);
  expect(observers).toEqual({ open: 1, released: 0 });

  window.close();
  await expect(reader.read()).resolves.toEqual({ done: true, value: undefined });
  await expect.poll(() => observers.released).toBe(1);
});

test("不带输出的终端流（画面由终端 Host 取）：只送尺寸与控制事件，终端输出字节不进回复", async () => {
  const { observers, options } = fakeCore();
  const window = workbenchWindow();
  const reader = await observe(options, window.access, { output: false });
  expect(await readLines(reader, 2)).toEqual([
    { kind: "resize", cols: 80, rows: 24 },
    expect.objectContaining({ kind: "control", owner: "none" }),
  ]);
  // core 那边已经给出 "hi"，回复里却没有下一条：输出被留在 Companion。
  const next = await Promise.race([
    reader.read().then(({ value }) => value ?? "done"),
    new Promise((resolve) => setTimeout(resolve, 50, "nothing")),
  ]);
  expect(next).toBe("nothing");
  window.close();
  await expect.poll(() => observers.released).toBe(1);
});

test("渲染进程放弃读取：终端流取消后 core 查看流被放掉", async () => {
  const { observers, options } = fakeCore();
  const reader = await observe(options, workbenchWindow().access);
  await readLines(reader, 1);
  await reader.cancel();
  await expect.poll(() => observers.released).toBe(1);
});

test("窗口已关闭时打开终端流：401 session_required，不连 core", async () => {
  const { observers, options } = fakeCore();
  const window = workbenchWindow();
  window.close();
  const response = await handleWorkbenchApi(
    {
      method: "POST",
      path: "/api/observe",
      json: async () => ({
        reference: { environmentId: "env-1", coreId: "core-1", address: "t1" },
      }),
    },
    options,
    window.access,
  );
  expect({ status: response.status, body: await response.json() }).toEqual({
    status: 401,
    body: { error: "session_required" },
  });
  expect(observers.open).toBe(0);
});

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

test("挂控制权投影失败：终端流建不起来，会话关注和 core 查看流都被放掉", async () => {
  const { observers, options } = fakeCore();
  class BrokenControl extends TerminalControl {
    override watch(): never {
      throw new Error("control projection unavailable");
    }
  }
  const window = workbenchWindow();
  let watching = 0;
  const access = {
    ...window.access,
    watch(controller: AbortController) {
      watching++;
      const unwatch = window.access.watch(controller);
      return () => {
        watching--;
        unwatch();
      };
    },
  };
  await expect(
    handleWorkbenchApi(
      {
        method: "POST",
        path: "/api/observe",
        json: async () => ({
          reference: { environmentId: "env-1", coreId: "core-1", address: "t1" },
        }),
      },
      { ...options, terminalControl: new BrokenControl(options.coreSessions, "env-1") },
      access,
    ),
  ).rejects.toThrow("control projection unavailable");
  expect(watching).toBe(0);
  await expect.poll(() => observers.released).toBe(1);
});
