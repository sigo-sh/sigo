import { inflateRawSync } from "node:zlib";

import { describe, expect, it, vi } from "vitest";

import type { LoadedTerminalHost, NativeTerminalEvent, TerminalHostNative } from "./native.ts";
import { serveRemoteTerminalHost } from "./remote-serve.ts";
import { RemoteRecordReader } from "./remote.ts";

const info = {
  version: "0.1.0",
  ghostty: {
    version: "1.3.2-dev",
    commit: "c".repeat(40),
    libVersion: "0.1.0-dev",
    optimize: "ReleaseFast",
  },
} as const;
const id = "0b6d7c1e-2f3a-4b5c-8d9e-0a1b2c3d4e5f";

function fakeHost(guardedPaste = false) {
  const subscriptions: {
    coreId: string;
    address: string;
    options: { paced?: boolean } | undefined;
    emit: (event: NativeTerminalEvent) => void;
    calls: unknown[];
  }[] = [];
  const native: TerminalHostNative = {
    observeTerminal(_sockets, coreId, address, onEvent, options) {
      const calls: unknown[] = [];
      subscriptions.push({ coreId, address, options, emit: onEvent, calls });
      return {
        close() {
          calls.push("close");
          onEvent({ kind: "end", reason: "cancelled" });
        },
        ready: () => calls.push("ready"),
        pause: () => calls.push("pause"),
        resume: (resumeId?: number) =>
          calls.push(resumeId === undefined ? "resume" : ["resume", resumeId]),
        requestHistory: (first, count) => calls.push(`history ${first} ${count}`),
        cell: (width, height) => calls.push(`cell ${width} ${height}`),
        stats: () => ({ bytesIn: 0, batches: 0, frames: 0, bytesOut: 0, maxFrame: 0, maxBatch: 0 }),
        take: (cols, rows, takeId) => calls.push(["take", cols, rows, takeId]),
        input: (seq, bytes) => calls.push(["input", seq, new TextDecoder().decode(bytes)]),
        ...(guardedPaste && {
          guardedPaste: (seq: number, bytes: Uint8Array, takeId: number, bracketed: boolean) =>
            calls.push(["guarded-paste", seq, new TextDecoder().decode(bytes), takeId, bracketed]),
        }),
        key: (seq, event) =>
          calls.push(event.legacyEdit ? ["key-edit", seq, event] : ["key", seq, event.code]),
        mouse: (seq) => calls.push(["mouse", seq]),
        resize: () => calls.push("resize"),
        focus: () => calls.push("focus"),
        release: () => calls.push("release"),
        search: (query, caseSensitive) => {
          calls.push(["search", query, caseSensitive]);
          return { total: 1, matches: [] };
        },
      };
    },
    createScreenDiffer: () => {
      throw new Error("测试不用");
    },
  };
  const host: LoadedTerminalHost = {
    kind: "loaded",
    source: "build",
    path: "/x.node",
    info,
    native,
  };
  return { host, subscriptions };
}

/** 读下行流：累计压缩字节，解压后按记录还原。 */
function downstream(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const compressed: Uint8Array[] = [];
  const messages: unknown[] = [];
  let received = 0;
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      received += value.length;
      compressed.push(value);
      // 同步刷出的流每次都能解到当前为止（Z_SYNC_FLUSH = 2）：从头解一遍，取全部记录。
      const all = inflateRawSync(Buffer.concat(compressed), { finishFlush: 2 });
      messages.splice(0, messages.length, ...new RemoteRecordReader().push(all));
    }
  })();
  return {
    messages,
    received: () => received,
    cancel: () => reader.cancel(),
  };
}

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
}

describe("远程 Host 通道（SIGO-189）", () => {
  it("远程 Host 转发编辑能力通知，原始键及编辑意图经过租约队列后一起送达", async () => {
    const { host, subscriptions } = fakeHost();
    let held = false;
    const remote = serveRemoteTerminalHost(
      { ...host, info: { ...info, legacyEditing: true } },
      { authorizeInput: () => held },
    );
    const down = downstream(remote.body);
    try {
      remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
      await until(() => down.messages.length === 2);
      expect(down.messages[1]).toEqual({ kind: "legacy-edit-ready", id });
      subscriptions[0]?.emit({ kind: "route", direct: true });
      subscriptions[0]?.emit({ kind: "control", state: "active", takeId: 0 });
      await until(() => down.messages.length >= 3);
      expect(down.messages[2]).toMatchObject({ kind: "control", id });
      expect(down.messages).not.toContainEqual(expect.objectContaining({ kind: "route" }));
      const event = {
        action: "press",
        code: "ArrowLeft",
        mods: 4,
        legacyEdit: "word-left",
      } as const;
      remote.deliver([
        { kind: "take", id, cols: 90, rows: 20, takeId: 41 },
        { kind: "key", id, seq: 1, event },
      ]);
      expect(subscriptions[0]?.calls).toEqual([]);
      held = true;
      remote.deliver([{ kind: "input", id, seq: 2, data: "Yg==" }]);
      await until(() => subscriptions[0]?.calls.length === 3);
      expect(subscriptions[0]?.calls).toEqual([
        ["take", 90, 20, 41],
        ["key-edit", 1, event],
        ["input", 2, "b"],
      ]);
    } finally {
      remote.close();
    }
  });

  it("只在原生 Host 支持时通告粘贴，并按租约队列顺序拼接粘贴与后续按键", async () => {
    const { host, subscriptions } = fakeHost(true);
    let held = false;
    const remote = serveRemoteTerminalHost(host, { authorizeInput: () => held });
    const down = downstream(remote.body);
    try {
      remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
      await until(() => down.messages.length === 2);
      expect(down.messages[1]).toEqual({ kind: "guarded-paste-ready", id });
      const paste = { kind: "guarded-paste" as const, id, seq: 7, takeId: 41, bracketed: true };
      remote.deliver([
        { kind: "take", id, cols: 80, rows: 24, takeId: 41 },
        { ...paste, data: Buffer.from("\x1b[200~一").toString("base64"), more: true },
        { ...paste, data: Buffer.from("次\x1b[201~").toString("base64") },
        { kind: "key", id, seq: 8, event: { code: "KeyX", action: "press", mods: 0 } },
      ]);
      expect(subscriptions[0]?.calls).toEqual([]);
      held = true;
      await until(() => subscriptions[0]?.calls.length === 3);
      expect(subscriptions[0]?.calls).toEqual([
        ["take", 80, 24, 41],
        ["guarded-paste", 7, "\x1b[200~一次\x1b[201~", 41, true],
        ["key", 8, "KeyX"],
      ]);
    } finally {
      remote.close();
    }
  });

  it("屏幕隧道按 Relay 租约拼接粘贴，并把原生结果关联到原租约", async () => {
    const { host, subscriptions } = fakeHost(true);
    const generation = "1a2b3c4d-5555-4aaa-8bbb-0cc1dd2ee3ff";
    const receipt = "2b3c4d5e-6666-4bbb-8ccc-1dd2ee3ff4aa";
    const release = vi.fn();
    const remote = serveRemoteTerminalHost(host, {
      screenControl: () => ({
        result: { status: 200, generation, receipt },
        valid: () => true,
        release,
      }),
    });
    const down = downstream(remote.body);
    try {
      const target = { id, coreId: "core", address: "t1" };
      const screen = { streamId: id, generation, visibilityRevision: 0 };
      remote.deliver([{ kind: "subscribe", ...target }]);
      await until(() => subscriptions.length === 1);
      remote.deliver([
        { kind: "take", id, cols: 80, rows: 24, takeId: 41, screen, requestId: 1 },
        { kind: "take", id, cols: 90, rows: 25, takeId: 42, screen, requestId: 2 },
      ]);
      const subscription = subscriptions[0];
      if (!subscription) throw new Error("缺少屏幕订阅");
      subscription.emit({ kind: "control", state: "lost", takeId: 41 });
      subscription.emit({ kind: "control", state: "active", takeId: 42 });
      expect(release).not.toHaveBeenCalled();

      const paste = { kind: "guarded-paste" as const, id, seq: 5, takeId: 42, bracketed: true };
      remote.deliver([
        { ...paste, data: "eA==", requestId: 2, part: 0, more: true },
        { ...paste, data: "eQ==", requestId: 2, part: 1 },
      ]);
      expect(subscription.calls).toEqual([
        ["take", 80, 24, 41],
        ["take", 90, 25, 42],
        ["guarded-paste", 5, "xy", 42, true],
      ]);
      subscription.emit({ kind: "unknown", seq: 5 });
      await until(() => down.messages.length >= 8);
      expect(down.messages).toContainEqual({ kind: "unknown", id, seq: 5, requestId: 2 });
    } finally {
      remote.close();
    }
  });

  it("旧原生 Host 不通告粘贴能力，收到受保护粘贴也不会降级成普通字节", async () => {
    const { host, subscriptions } = fakeHost();
    const remote = serveRemoteTerminalHost(host, { authorizeInput: () => true });
    const down = downstream(remote.body);
    try {
      remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
      await until(() => subscriptions.length === 1);
      remote.deliver([
        { kind: "take", id, cols: 80, rows: 24, takeId: 41 },
        {
          kind: "guarded-paste",
          id,
          seq: 7,
          takeId: 41,
          bracketed: false,
          data: Buffer.from("discard").toString("base64"),
        },
        { kind: "input", id, seq: 8, data: Buffer.from("legacy").toString("base64") },
      ]);
      await until(() => down.messages.length === 2);
      expect(down.messages[1]).toEqual({ kind: "unsent", id, seq: 7 });
      expect(subscriptions[0]?.calls).toEqual([
        ["take", 80, 24, 41],
        ["input", 8, "legacy"],
      ]);
    } finally {
      remote.close();
    }
  });
  it("先推握手；订阅一律按节拍推帧，帧经压缩流原样送到远端", async () => {
    const { host, subscriptions } = fakeHost();
    const remote = serveRemoteTerminalHost(host);
    const down = downstream(remote.body);
    await until(() => down.messages.length === 1);
    expect(down.messages[0]).toMatchObject({ kind: "hello", protocol: 2 });

    remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1", history: true }]);
    await until(() => subscriptions.length === 1);
    expect(subscriptions[0]?.options).toEqual({ paced: true });
    const frame = Uint8Array.from([1, 2, 3, 4, 5]);
    subscriptions[0]?.emit({ kind: "frame", frame });
    await until(() => down.messages.length === 2);
    const message = down.messages[1] as { kind: string; id: string; frame: ArrayBuffer };
    expect(message.kind).toBe("frame");
    expect(message.id).toBe(id);
    expect([...new Uint8Array(message.frame)]).toEqual([1, 2, 3, 4, 5]);
    remote.close();
  });

  it("远程 Host 转发恢复世代且保持下行帧的原始标记", async () => {
    const { host, subscriptions } = fakeHost();
    const remote = serveRemoteTerminalHost(host);
    const down = downstream(remote.body);
    try {
      remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
      await until(() => subscriptions.length === 1);
      remote.deliver([
        { kind: "pause", id },
        { kind: "resume", id, resumeId: 65535 },
      ]);
      const sub = subscriptions[0];
      await until(() => (sub?.calls.length ?? 0) >= 2);
      expect(sub?.calls).toContainEqual(["resume", 65535]);
      const frame = Uint8Array.from([
        1, 1, 3, 0, 2, 0, 255, 255, 0, 0, 0, 0, 0, 1, 0, 0, 64, 0, 0, 0,
      ]);
      sub?.emit({ kind: "frame", frame });
      await until(() => down.messages.length === 2);
      expect(down.messages[1]).toEqual({ kind: "frame", id, frame: frame.buffer });
    } finally {
      remote.close();
    }
  });

  it("远端的 ready 当确认用：在途字节确认后才给 Host 下一个 ready", async () => {
    const { host, subscriptions } = fakeHost();
    const remote = serveRemoteTerminalHost(host);
    const down = downstream(remote.body);
    remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
    await until(() => subscriptions.length === 1);
    const subscription = subscriptions[0];
    if (!subscription) throw new Error("missing subscription");
    // 一批大到超过起始预算的帧（随机字节压不小）。
    const big = new Uint8Array(200 * 1024);
    for (let offset = 0; offset < big.length; offset += 65536)
      crypto.getRandomValues(big.subarray(offset, offset + 65536));
    subscription.emit({ kind: "frame", frame: big });
    await until(() => down.received() > 0 && remote.stats().inflight > 64 * 1024);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(subscription.calls).not.toContain("ready");
    remote.deliver([{ kind: "ready", id, received: down.received() }]);
    await until(() => subscription.calls.includes("ready"));
    remote.close();
  });

  it("接管与输入只在这个会话持有输入权时交给 Host；等不到租约时接管报 unavailable、输入报 unsent", async () => {
    const { host, subscriptions } = fakeHost();
    let held = false;
    const remote = serveRemoteTerminalHost(host, {
      authorizeInput: (terminal) => held && terminal.address === "t1",
      leaseWaitMs: 50,
    });
    const down = downstream(remote.body);
    remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
    await until(() => subscriptions.length === 1);
    const subscription = subscriptions[0];
    if (!subscription) throw new Error("missing subscription");
    remote.deliver([
      { kind: "take", id, cols: 80, rows: 24, takeId: 41 },
      { kind: "input", id, seq: 0, data: "aGk=" },
      { kind: "pause", id },
    ]);
    await until(() => subscription.calls.includes("pause"));
    expect(subscription.calls).toEqual(["pause"]);
    await until(() => down.messages.length >= 3);
    expect(down.messages.slice(1)).toEqual([
      { kind: "control", id, state: "unavailable", takeId: 41 },
      { kind: "unsent", id, seq: 0 },
    ]);

    held = true;
    // 长输入拆段：最后一段到了才整段写给 Host。
    remote.deliver([
      { kind: "take", id, cols: 100, rows: 30, takeId: 41 },
      { kind: "input", id, seq: 1, data: "aGVs", more: true },
      { kind: "input", id, seq: 1, data: "bG8=" },
      { kind: "key", id, seq: 2, event: { action: "press", code: "KeyA", mods: 0, text: "a" } },
      { kind: "release", id },
    ]);
    await until(() => subscription.calls.includes("release"));
    expect(subscription.calls.slice(1)).toEqual([
      ["take", 100, 30, 41],
      ["input", 1, "hello"],
      ["key", 2, "KeyA"],
      "release",
    ]);
    remote.close();
  });

  it("回看搜索（SIGO-192）不要输入权：没接管也交给 Host，结果经下行流回来", async () => {
    const { host, subscriptions } = fakeHost();
    const remote = serveRemoteTerminalHost(
      { ...host, info: { ...info, searchExtensionSha256: "a".repeat(64) } },
      { authorizeInput: () => false },
    );
    const down = downstream(remote.body);
    remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
    await until(() => subscriptions.length === 1);
    remote.deliver([{ kind: "search", id, seq: 3, query: "Err", caseSensitive: true }]);
    await until(() => down.messages.length >= 3);
    expect(subscriptions[0]?.calls).toEqual([["search", "Err", true]]);
    expect(down.messages[1]).toEqual({
      kind: "search-ready",
      id,
      version: 1,
      extensionSha256: "a".repeat(64),
    });
    expect(down.messages[2]).toEqual({
      kind: "matches",
      id,
      seq: 3,
      total: 1,
      matches: [],
      range: { start: 0, end: 0 },
    });
    remote.close();
  });

  it("接管先于 Companion 记下租约到达：接管与之后的输入按序暂存，租约一到就照原顺序交给 Host", async () => {
    const { host, subscriptions } = fakeHost();
    let held = false;
    const remote = serveRemoteTerminalHost(host, { authorizeInput: () => held });
    downstream(remote.body);
    remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
    await until(() => subscriptions.length === 1);
    const subscription = subscriptions[0];
    if (!subscription) throw new Error("missing subscription");
    remote.deliver([
      { kind: "take", id, cols: 90, rows: 20, takeId: 41 },
      { kind: "input", id, seq: 0, data: "YQ==" },
    ]);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(subscription.calls).toEqual([]);
    held = true;
    remote.deliver([{ kind: "input", id, seq: 1, data: "Yg==" }]);
    await until(() => subscription.calls.length === 3);
    expect(subscription.calls).toEqual([
      ["take", 90, 20, 41],
      ["input", 0, "a"],
      ["input", 1, "b"],
    ]);
    remote.close();
  });

  it("远端取消下行流时取消全部订阅", async () => {
    const { host, subscriptions } = fakeHost();
    const remote = serveRemoteTerminalHost(host);
    const down = downstream(remote.body);
    remote.deliver([{ kind: "subscribe", id, coreId: "core", address: "t1" }]);
    await until(() => subscriptions.length === 1);
    await down.cancel();
    await until(() => subscriptions[0]?.calls.includes("close") === true);
    expect(remote.stats().inflight).toBeGreaterThanOrEqual(0);
  });
});
