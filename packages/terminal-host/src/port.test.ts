import { EventEmitter, once } from "node:events";
import { MessageChannel, type MessagePort } from "node:worker_threads";

import { afterEach, describe, expect, it } from "vitest";

import { subscribeTerminal } from "./client.ts";
import { terminalHostGreetingSchema, terminalHostMessageSchema } from "./contract.ts";
import type {
  LoadedTerminalHost,
  NativeObservation,
  NativeTerminalEvent,
  TerminalHostNative,
} from "./native.ts";
import {
  serveTerminalHostConnections,
  serveTerminalHostPort,
  type TerminalHostPort,
} from "./port.ts";

const info = {
  version: "0.1.0",
  ghostty: {
    version: "1.3.2-dev",
    commit: "1e5cdb865807abc990181efb8ebfa9122955cce2",
    libVersion: "0.1.0-dev",
    optimize: "ReleaseFast",
  },
} as const;

/** Node 的 MessagePort 包成 Electron `MessagePortMain` 的形状（`message` 事件给 `{ data }`）。 */
function mainPort(port: MessagePort): TerminalHostPort {
  return {
    postMessage: (message) => port.postMessage(message),
    start: () => port.start(),
    on: (event: "message" | "close", listener: (event: { data: unknown }) => void) =>
      event === "message"
        ? port.on("message", (data: unknown) => listener({ data }))
        : port.on("close", () => listener({ data: undefined })),
  };
}

/** 替身原生模块：记下每次订阅，测试按需推事件。 */
function fakeNative(searchPage?: NativeObservation["searchPage"]) {
  const subscriptions: {
    sockets: readonly string[];
    coreId: string;
    address: string;
    options: { paced?: boolean } | undefined;
    emit: (event: NativeTerminalEvent) => void;
    closed: boolean;
    /** 收到的控制调用（节拍、暂停、恢复、拉历史；接管与输入，SIGO-180），按顺序。 */
    calls: unknown[];
  }[] = [];
  const native: TerminalHostNative = {
    observeTerminal(sockets, coreId, address, onEvent, options) {
      const subscription = {
        sockets,
        coreId,
        address,
        options,
        emit: onEvent,
        closed: false,
        calls: [] as unknown[],
      };
      const calls = subscription.calls;
      subscriptions.push(subscription);
      return {
        close() {
          subscription.closed = true;
          onEvent({ kind: "end", reason: "cancelled" });
        },
        ready: () => subscription.calls.push("ready"),
        pause: () => subscription.calls.push("pause"),
        resume: () => subscription.calls.push("resume"),
        requestHistory: (first, count) => subscription.calls.push(`history ${first} ${count}`),
        cell: (width, height) => subscription.calls.push(`cell ${width} ${height}`),
        stats: () => ({ bytesIn: 0, batches: 0, frames: 0, bytesOut: 0, maxFrame: 0, maxBatch: 0 }),
        take: (cols, rows, takeId) => calls.push(["take", cols, rows, takeId]),
        input: (seq, bytes) => calls.push(["input", seq, new TextDecoder().decode(bytes)]),
        key: (seq, event) => calls.push(["key", seq, event]),
        mouse: (seq, event) => calls.push(["mouse", seq, event]),
        resize: (cols, rows) => calls.push(["resize", cols, rows]),
        focus: (focused) => calls.push(["focus", focused]),
        release: () => calls.push(["release"]),
        // SIGO-192：替身照原生的 napi 形状回（没有的字段是 null）。
        select: (event) => {
          calls.push(["select", event]);
          return {
            selection: { start: { row: 7, col: 0 }, end: { row: 7, col: 4 }, rectangle: false },
            clicks: 2,
            text: null,
          };
        },
        search: (query, caseSensitive) => {
          calls.push(["search", query, caseSensitive]);
          return {
            total: 3,
            matches: [{ start: { row: 9, col: 1 }, end: { row: 9, col: 2 }, rectangle: false }],
          };
        },
        ...(searchPage && { searchPage }),
      };
    },
    createScreenDiffer: () => {
      throw new Error("测试不用");
    },
  };
  return { native, subscriptions };
}

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

function channel() {
  const created = new MessageChannel();
  channels.push(created);
  return created;
}

/** 渲染端那一头依次收到的消息。 */
function inbox(port: MessagePort) {
  const messages: unknown[] = [];
  port.on("message", (data: unknown) => messages.push(data));
  return messages;
}

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
}

describe("终端 Host 端口", () => {
  it("接上端口后先报 Host 与 Ghostty 版本（协议 1）", async () => {
    const { port1, port2 } = channel();
    const { native } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "prebuilt",
      path: "/x.node",
      info,
      native,
    });
    const [data] = (await once(port2, "message")) as [unknown];
    expect(terminalHostGreetingSchema.parse(data)).toEqual({
      kind: "hello",
      protocol: 2,
      host: info,
    });
  });

  it("原生模块不可用时如实告诉渲染端原因，订阅直接以 unavailable 结束", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    serveTerminalHostPort(mainPort(port1), {
      kind: "unavailable",
      reason: "linux-x64 没有预编译包",
    });
    port2.postMessage({ kind: "subscribe", id: "a", coreId: "core", address: "t1" });
    await until(() => messages.length === 2);
    expect(messages[0]).toEqual({ kind: "unavailable", reason: "linux-x64 没有预编译包" });
    expect(messages[1]).toEqual({ kind: "end", id: "a", reason: "unavailable" });
  });

  it("订阅时按当前 socket 列表接 core，本机桌面收到实际路由、帧与结束原因", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native, subscriptions } = fakeNative();
    const host: LoadedTerminalHost = { kind: "loaded", source: "build", path: "/x", info, native };
    serveTerminalHostPort(mainPort(port1), host, {
      sockets: () => Promise.resolve(["/run/a.sock", "/run/b.sock"]),
      reportRoute: true,
    });
    port2.postMessage({ kind: "subscribe", id: "s1", coreId: "core-1", address: "t7" });
    port2.postMessage({ kind: "subscribe", id: "s1", coreId: "core-1", address: "t7" });
    port2.postMessage({ kind: "bogus" });
    await until(() => subscriptions.length === 1);
    expect(subscriptions[0]).toMatchObject({
      sockets: ["/run/a.sock", "/run/b.sock"],
      coreId: "core-1",
      address: "t7",
    });

    // 原生帧可能是更大缓冲的一段：送出的是恰好这几个字节。
    const pooled = new Uint8Array([9, 1, 2, 3, 9]);
    subscriptions[0]?.emit({ kind: "route", direct: false });
    subscriptions[0]?.emit({ kind: "frame", frame: pooled.subarray(1, 4) });
    subscriptions[0]?.emit({ kind: "end", reason: "closed" });
    await until(() => messages.length === 4);
    expect(messages[1]).toEqual({ kind: "route", id: "s1", direct: false });
    const frame = terminalHostMessageSchema.parse(messages[2]);
    expect(frame.kind === "frame" && [...new Uint8Array(frame.frame)]).toEqual([1, 2, 3]);
    expect(messages[3]).toEqual({ kind: "end", id: "s1", reason: "closed" });
    // 重复的订阅与不合规的请求都不另起连接。
    expect(subscriptions).toHaveLength(1);
  });

  it("退订关掉对应连接；端口关闭（页面重载）时关掉这条端口上的全部订阅", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native, subscriptions } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info,
      native,
    });
    for (const id of ["a", "b", "c"])
      port2.postMessage({ kind: "subscribe", id, coreId: "core", address: id });
    await until(() => subscriptions.length === 3);
    port2.postMessage({ kind: "unsubscribe", id: "a" });
    await until(() => subscriptions[0]?.closed === true);
    expect(messages.at(-1)).toEqual({ kind: "end", id: "a", reason: "cancelled" });
    expect(subscriptions.map((subscription) => subscription.closed)).toEqual([true, false, false]);

    port2.close();
    await until(() => subscriptions.every((subscription) => subscription.closed));
  });

  it("接管与输入按到达顺序交给那条订阅；写入结果与接管通道的变化按订阅 id 报回", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native, subscriptions } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info,
      native,
    });
    port2.postMessage({ kind: "subscribe", id: "s", coreId: "core", address: "t1" });
    await until(() => subscriptions.length === 1);
    const bytes = (text: string) => new TextEncoder().encode(text).buffer;
    port2.postMessage({ kind: "take", id: "s", cols: 100, rows: 30, takeId: 41 });
    port2.postMessage({ kind: "input", id: "s", seq: 1, data: bytes("你") });
    port2.postMessage({ kind: "resize", id: "s", cols: 90, rows: 30 });
    port2.postMessage({ kind: "focus", id: "s", focused: false });
    port2.postMessage({ kind: "input", id: "s", seq: 2, data: bytes("\r") });
    port2.postMessage({ kind: "release", id: "s" });
    // 越界的网格是坏消息，不执行。
    port2.postMessage({ kind: "take", id: "s", cols: 0, rows: 30, takeId: 41 });
    await until(() => subscriptions[0]?.calls.length === 6);
    expect(subscriptions[0]?.calls).toEqual([
      ["take", 100, 30, 41],
      ["input", 1, "你"],
      ["resize", 90, 30],
      ["focus", false],
      ["input", 2, "\r"],
      ["release"],
    ]);

    subscriptions[0]?.emit({ kind: "control", state: "active", takeId: 41, automaticInput: true });
    subscriptions[0]?.emit({ kind: "written", seq: 1, at: 1234.5 });
    subscriptions[0]?.emit({ kind: "unsent", seq: 2 });
    subscriptions[0]?.emit({ kind: "control", state: "lost", takeId: 41 });
    await until(() => messages.length === 5);
    expect(messages.slice(1)).toEqual([
      { kind: "control", id: "s", state: "active", takeId: 41, automaticInput: true },
      { kind: "written", id: "s", seq: 1, at: 1234.5 },
      { kind: "unsent", id: "s", seq: 2 },
      { kind: "control", id: "s", state: "lost", takeId: 41 },
    ]);
  });

  it("语义化按键与鼠标事件（SIGO-186）与文本输入同序交给订阅；不合规的事件不执行", async () => {
    const { port1, port2 } = channel();
    inbox(port2);
    const { native, subscriptions } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info,
      native,
    });
    port2.postMessage({ kind: "subscribe", id: "s", coreId: "core", address: "t1" });
    await until(() => subscriptions.length === 1);
    const key = { action: "press", code: "KeyC", mods: 2, text: "c" };
    const mouse = {
      action: "press",
      button: "left",
      mods: 0,
      x: 4,
      y: 8,
      cellWidth: 8,
      cellHeight: 16,
    };
    port2.postMessage({ kind: "take", id: "s", cols: 80, rows: 24, takeId: 41 });
    port2.postMessage({ kind: "key", id: "s", seq: 0, event: key });
    port2.postMessage({
      kind: "input",
      id: "s",
      seq: 1,
      data: new TextEncoder().encode("你").buffer,
    });
    port2.postMessage({ kind: "mouse", id: "s", seq: 2, event: mouse });
    port2.postMessage({ kind: "key", id: "s", seq: 3, event: { ...key, action: "hold" } });
    port2.postMessage({ kind: "release", id: "s" });
    await until(() => subscriptions[0]?.calls.length === 5);
    expect(subscriptions[0]?.calls).toEqual([
      ["take", 80, 24, 41],
      ["key", 0, key],
      ["input", 1, "你"],
      ["mouse", 2, mouse],
      ["release"],
    ]);
  });

  it.each([false, true])("只在原生 Host 支持时发送编辑能力通知（%s）", async (supported) => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native, subscriptions } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info: supported ? { ...info, legacyEditing: true } : info,
      native,
    });
    const raw = { action: "press", code: "ArrowLeft", mods: 4 };
    const event = supported ? { ...raw, legacyEdit: "word-left" } : raw;
    port2.postMessage({ kind: "subscribe", id: "s", coreId: "core", address: "t1" });
    await until(() => subscriptions.length === 1);
    port2.postMessage({ kind: "key", id: "s", seq: 1, event });
    await until(() => subscriptions[0]?.calls.length === 1);
    subscriptions[0]?.emit({ kind: "written", seq: 1, at: 25 });
    await until(() => messages.length === (supported ? 3 : 2));
    expect(messages.slice(1)).toEqual([
      ...(supported ? [{ kind: "legacy-edit-ready", id: "s" }] : []),
      { kind: "written", id: "s", seq: 1, at: 25 },
    ]);
    expect(subscriptions[0]?.calls).toEqual([["key", 1, event]]);
  });

  it("端口通告搜索能力，保留大小写选项与结果范围，并报告不可用的订阅", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native, subscriptions } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info: { ...info, searchExtensionSha256: "a".repeat(64) },
      native,
    });
    port2.postMessage({ kind: "subscribe", id: "s", coreId: "core", address: "t1" });
    await until(() => subscriptions.length === 1);
    const event = { action: "press", row: 7, col: 2, x: 2.3, y: 0.5, rows: 24, time: 12 };
    port2.postMessage({ kind: "select", id: "s", seq: 4, event });
    port2.postMessage({ kind: "search", id: "s", seq: 5, query: "Err ", caseSensitive: true });
    port2.postMessage({ kind: "search", id: "nope", seq: 6, query: "err" });
    await until(() => messages.length === 5);
    expect(subscriptions[0]?.calls).toEqual([
      ["select", event],
      ["search", "Err ", true],
    ]);
    expect(messages.slice(1)).toEqual([
      { kind: "search-ready", id: "s", version: 1, extensionSha256: "a".repeat(64) },
      {
        kind: "selection",
        id: "s",
        seq: 4,
        selection: { start: { row: 7, col: 0 }, end: { row: 7, col: 4 }, rectangle: false },
        clicks: 2,
      },
      {
        kind: "matches",
        id: "s",
        seq: 5,
        total: 3,
        range: { start: 0, end: 1 },
        matches: [{ start: { row: 9, col: 1 }, end: { row: 9, col: 2 }, rectangle: false }],
      },
      { kind: "matches", id: "nope", seq: 6, status: "unavailable", total: 0, matches: [] },
    ]);
    for (const message of messages.slice(1))
      expect(terminalHostMessageSchema.safeParse(message).success).toBe(true);
  });

  it("Host 已生成的旧跨页回执晚于新内容和 marker 到达时作废", async () => {
    const { port1, port2 } = channel();
    let revision = 7;
    const match = { start: { row: 0, col: 0 }, end: { row: 0, col: 1 }, rectangle: false };
    const { native, subscriptions } = fakeNative((_query, _exact, start) => ({
      total: revision === 7 ? 1001 : 0,
      revision,
      matches: Array.from({ length: revision === 7 ? (start === 0 ? 1000 : 1) : 0 }, () => match),
    }));
    const port = mainPort(port1);
    let held: unknown;
    serveTerminalHostPort(
      {
        ...port,
        postMessage(message) {
          const result = terminalHostMessageSchema.safeParse(message);
          if (result.success && result.data.kind === "matches" && result.data.range?.start === 1000)
            held = message;
          else port.postMessage(message);
        },
      },
      {
        kind: "loaded",
        source: "build",
        path: "/x",
        info: { ...info, searchExtensionSha256: "a".repeat(64), searchPaging: true },
        native,
      },
    );
    const visible: string[] = [];
    const subscription = subscribeTerminal(
      port2,
      { coreId: "core", address: "t1" },
      {
        frame(frame) {
          if (frame.kind === "delta") visible.push(frame.lines[0]?.cells[0]?.text ?? "");
        },
        history: () => undefined,
        end: () => undefined,
      },
    );
    await until(() => subscription.searchAvailable?.() === true);
    const observation = subscriptions[0];
    if (!observation) throw new Error("缺少原生观察夹具");
    observation.emit({ kind: "frame", frame: Uint8Array.of(1, 3, 1, 0, 1, 0, 0, 0) });
    observation.emit({ kind: "search-display", revision, frames: 1, resumeId: 0 });
    const first = await subscription.search("x");
    if (!first?.snapshot) throw new Error("缺少首页快照");
    expect(first.isCurrent?.()).toBe(true);

    const next = subscription.search("x", { page: { index: 1000, snapshot: first.snapshot } });
    await until(() => held !== undefined);
    expect(held).toMatchObject({
      kind: "matches",
      display: 7,
      snapshot: first.snapshot,
      range: { start: 1000, end: 1001 },
      matches: [match],
    });

    revision = 8;
    // 协议 v1 增量：1×1，第一行唯一一格改成 y。
    const content = new Uint8Array([
      1, 2, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 1,
      121,
    ]);
    observation.emit({ kind: "frame", frame: content });
    observation.emit({ kind: "search-display", revision, frames: 2, resumeId: 0 });
    port.postMessage(held);
    await expect(next).resolves.toMatchObject({ status: "stale", matches: [] });
    expect(visible).toEqual(["y"]);
    expect(first.isCurrent?.()).toBe(false);
    await expect(subscription.search("x")).resolves.toMatchObject({ total: 0, display: 8 });
  });

  it("分页快照限定订阅、关键词和输出代次，旧客户端仍收到基础结果", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    let revision = 7;
    const match = { start: { row: 9, col: 1 }, end: { row: 9, col: 2 }, rectangle: false };
    const reversed = { ...match, start: match.end, end: match.start };
    const { native, subscriptions } = fakeNative((query, _exact, start) => ({
      total: 1004,
      revision,
      matches: Array.from({ length: start === 0 ? 1000 : 4 }, () =>
        query === "bad" ? reversed : match,
      ),
    }));
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info: { ...info, searchExtensionSha256: "a".repeat(64), searchPaging: true },
      native,
    });
    port2.postMessage({
      kind: "subscribe",
      id: "s",
      coreId: "core",
      address: "t1",
      history: true,
      searchPaging: true,
    });
    port2.postMessage({
      kind: "subscribe",
      id: "t",
      coreId: "core",
      address: "t2",
      history: true,
      searchPaging: true,
    });
    port2.postMessage({
      kind: "subscribe",
      id: "legacy",
      coreId: "core",
      address: "t3",
      history: true,
    });
    await until(() => messages.length === 4);
    expect(messages[1]).toMatchObject({ kind: "search-ready", version: 1, paging: true });
    expect(messages[3]).toEqual({
      kind: "search-ready",
      id: "legacy",
      version: 1,
      extensionSha256: "a".repeat(64),
    });
    async function ask(message: object) {
      const count = messages.length;
      port2.postMessage({ kind: "search", id: "s", seq: count, query: "Err", ...message });
      await until(() => messages.length === count + 1);
      const result = terminalHostMessageSchema.parse(messages[count]);
      if (result.kind !== "matches") throw new Error("缺少搜索回执");
      return result;
    }

    const first = await ask({ page: { index: 0 } });
    expect(first).toMatchObject({ total: 1004, range: { start: 0, end: 1000 }, display: 7 });
    const page = { index: 1000, snapshot: first.snapshot };
    const older = await ask({ page });
    expect(older).toMatchObject({ snapshot: first.snapshot, range: { start: 1000, end: 1004 } });
    expect(older.matches).toEqual([match, match, match, match]);
    await expect(ask({ id: "t", page })).resolves.toMatchObject({ status: "stale" });
    await expect(ask({ query: "err", page })).resolves.toMatchObject({ status: "stale" });
    await expect(ask({ caseSensitive: true, page })).resolves.toMatchObject({ status: "stale" });
    revision++;
    await expect(ask({ page })).resolves.toMatchObject({ status: "stale", matches: [] });
    await expect(ask({ query: "bad", page: { index: 0 } })).resolves.toMatchObject({
      status: "error",
      matches: [],
    });
    expect(
      terminalHostMessageSchema.safeParse({
        kind: "selection",
        id: "s",
        seq: 0,
        clicks: 1,
        selection: reversed,
      }).success,
    ).toBe(true);
    const legacy = await ask({});
    expect(legacy.snapshot).toBeUndefined();
    expect(legacy.range).toEqual({ start: 0, end: 1 });
    expect(subscriptions[0]?.calls).toEqual([["search", "Err", undefined]]);
  });

  it("没有这条订阅时的按键同样报 unsent", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info,
      native,
    });
    port2.postMessage({
      kind: "key",
      id: "nope",
      seq: 7,
      event: { action: "press", code: "KeyA", mods: 0, text: "a" },
    });
    await until(() => messages.length === 2);
    expect(messages[1]).toEqual({ kind: "unsent", id: "nope", seq: 7 });
  });

  it("没有这条订阅时的输入直接报 unsent，不写给任何 core", async () => {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native, subscriptions } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info,
      native,
    });
    port2.postMessage({ kind: "take", id: "nope", cols: 80, rows: 24, takeId: 41 });
    port2.postMessage({ kind: "input", id: "nope", seq: 3, data: new ArrayBuffer(1) });
    await until(() => messages.length === 2);
    expect(messages[1]).toEqual({ kind: "unsent", id: "nope", seq: 3 });
    expect(subscriptions).toHaveLength(0);
  });
});

describe("终端 Host 端口：节拍、暂停与回看历史（SIGO-181）", () => {
  function serve() {
    const { port1, port2 } = channel();
    const messages = inbox(port2);
    const { native, subscriptions } = fakeNative();
    serveTerminalHostPort(mainPort(port1), {
      kind: "loaded",
      source: "build",
      path: "/x",
      info,
      native,
    });
    return { port: port2, messages, subscriptions };
  }

  it("节拍、暂停、恢复与拉历史交给对应订阅；带 paced 的订阅按节拍出帧", async () => {
    const { port, subscriptions } = serve();
    port.postMessage({ kind: "subscribe", id: "a", coreId: "core", address: "t1", paced: true });
    await until(() => subscriptions.length === 1);
    expect(subscriptions[0]?.options).toEqual({ paced: true });
    port.postMessage({ kind: "ready", id: "a" });
    port.postMessage({ kind: "pause", id: "a" });
    port.postMessage({ kind: "resume", id: "a" });
    port.postMessage({ kind: "history", id: "a", first: 512, count: 256 });
    port.postMessage({ kind: "ready", id: "nobody" });
    await until(() => subscriptions[0]?.calls.length === 4);
    expect(subscriptions[0]?.calls).toEqual(["ready", "pause", "resume", "history 512 256"]);
  });

  it("订阅还在解析 socket 时就暂停：接上后立即暂停", async () => {
    const { port, subscriptions } = serve();
    port.postMessage({ kind: "subscribe", id: "a", coreId: "core", address: "t1" });
    port.postMessage({ kind: "pause", id: "a" });
    await until(() => subscriptions.length === 1);
    expect(subscriptions[0]?.calls).toEqual(["pause"]);
  });

  it("没要历史的订阅收不到历史帧（旧渲染端不受新帧类型影响）", async () => {
    const { port, messages, subscriptions } = serve();
    port.postMessage({ kind: "subscribe", id: "old", coreId: "core", address: "t1" });
    port.postMessage({
      kind: "subscribe",
      id: "new",
      coreId: "core",
      address: "t2",
      history: true,
    });
    await until(() => subscriptions.length === 2);
    // 帧头第二个字节是类型：4 = 历史帧，2 = 增量。
    const history = new Uint8Array([1, 4, 3, 0, 2, 0, 0, 0]);
    const delta = new Uint8Array([1, 2, 3, 0, 2, 0, 0, 0]);
    for (const subscription of subscriptions) {
      subscription.emit({ kind: "frame", frame: history });
      subscription.emit({ kind: "frame", frame: delta });
    }
    await until(() => messages.length === 4);
    const kinds = messages.slice(1).map((message) => {
      const parsed = terminalHostMessageSchema.parse(message);
      return parsed.kind === "frame" ? `${parsed.id}:${new Uint8Array(parsed.frame)[1]}` : "";
    });
    expect(kinds).toEqual(["old:2", "new:4", "new:2"]);
  });
});

describe("Host 进程接受窗口连接", () => {
  it("主进程每转来一条端口，就在那条端口上握手；没带端口或不是 connect 的消息不理", async () => {
    const parent = new EventEmitter();
    serveTerminalHostConnections(parent, { kind: "unavailable", reason: "测试" });

    const ignored = channel();
    parent.emit("message", { data: { kind: "connect" }, ports: [] });
    parent.emit("message", { data: { kind: "other" }, ports: [mainPort(ignored.port1)] });

    const windows = [channel(), channel()];
    const greetings = windows.map(async ({ port2 }) => {
      const [data] = (await once(port2, "message")) as [unknown];
      return terminalHostGreetingSchema.parse(data);
    });
    for (const { port1 } of windows)
      parent.emit("message", { data: { kind: "connect" }, ports: [mainPort(port1)] });
    expect(await Promise.all(greetings)).toEqual([
      { kind: "unavailable", reason: "测试" },
      { kind: "unavailable", reason: "测试" },
    ]);

    const silent = await Promise.race([
      once(ignored.port2, "message").then(() => "got message"),
      new Promise((resolve) => setTimeout(resolve, 50, "silent")),
    ]);
    expect(silent).toBe("silent");
  });
});
