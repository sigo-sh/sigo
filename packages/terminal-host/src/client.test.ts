import { MessageChannel } from "node:worker_threads";

import { afterEach, describe, expect, it } from "vitest";

import { receiveTerminalHostGreeting, ScreenMirror, subscribeTerminal } from "./client.ts";

const hello = {
  kind: "hello",
  protocol: 2,
  host: {
    version: "0.1.0",
    ghostty: {
      version: "1.3.2-dev",
      commit: "1e5cdb865807abc990181efb8ebfa9122955cce2",
      libVersion: "0.1.0-dev",
      optimize: "ReleaseFast",
    },
  },
};

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** 渲染端拿到的那一头（port1）和 Host 那一头（port2）。 */
function channel() {
  const created = new MessageChannel();
  channels.push(created);
  return created;
}

describe("渲染端接上终端 Host 端口", () => {
  it("收到 Host 的握手：Host 版本与锁定的 Ghostty 提交", async () => {
    const { port1, port2 } = channel();
    const greeting = receiveTerminalHostGreeting(port1);
    port2.postMessage(hello);
    expect(await greeting).toEqual(hello);
  });

  it("握手不合规时当作不可用，原因写明", async () => {
    const { port1, port2 } = channel();
    const greeting = receiveTerminalHostGreeting(port1);
    port2.postMessage({ kind: "hello", protocol: 99 });
    const result = await greeting;
    expect(result.kind).toBe("unavailable");
  });

  it("Host 迟迟不回握手时当作不可用", async () => {
    const { port1 } = channel();
    const result = await receiveTerminalHostGreeting(port1, { timeoutMs: 20 });
    expect(result).toEqual({ kind: "unavailable", reason: "终端 Host 20ms 内没有回握手" });
  });
});

describe("附加内容（SIGO-193）", () => {
  it("给了 extra 回调才要附加内容；剪贴板帧交给 extra，格子像素随 cell 请求发出", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string }[] = [];
    port2.on("message", (data: { kind: string; id: string }) => requests.push(data));
    const extras: unknown[] = [];
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      { frame: () => undefined, end: () => undefined, extra: (frame) => extras.push(frame) },
    );
    subscription.cell(18, 36);
    await until(() => requests.length === 2);
    const [subscribe, cell] = requests;
    expect(subscribe).toMatchObject({ kind: "subscribe", extras: true });
    expect(cell).toEqual({ kind: "cell", id: subscribe?.id, width: 18, height: 36 });
    // 手写的剪贴板帧：版本 1、类型 7、3×2，目标 0，文字 "hi"。
    const clipboard = new Uint8Array([1, 7, 3, 0, 2, 0, 0, 0, 0, 104, 105]).buffer;
    port2.postMessage({ kind: "frame", id: subscribe?.id, frame: clipboard });
    await until(() => extras.length === 1);
    expect(extras).toEqual([
      { kind: "clipboard", cols: 3, rows: 2, target: "standard", text: "hi" },
    ]);
  });
});

describe("在端口上订阅终端", () => {
  it("旧订阅只收原始键，通告传统编辑能力后同一订阅才收到映射意图", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string; event?: unknown }[] = [];
    port2.on("message", (data: (typeof requests)[number]) => requests.push(data));
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame: () => undefined,
        end: () => undefined,
      },
    );
    await until(() => requests.length === 1);
    const raw = { action: "press", code: "ArrowLeft", mods: 4 } as const;
    const edit = { ...raw, legacyEdit: "word-left" } as const;
    subscription.key(edit);
    await until(() => requests.length === 2);
    expect(requests[1]?.event).toEqual(raw);
    port2.postMessage({ kind: "legacy-edit-ready", id: requests[0]?.id });
    await until(() => subscription.legacyEditingSupported?.() === true);
    subscription.key(edit);
    await until(() => requests.length === 3);
    expect(requests[2]?.event).toEqual(edit);
  });

  // 一份手写的 v1 尺寸帧：版本 1、类型 3、3×2。
  const sizeFrame = new Uint8Array([1, 3, 3, 0, 2, 0, 0, 0]).buffer;

  it("恢复只用本订阅匹配世代的快照，旧 Host 仍可显示并处理语义输入", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string; resumeId?: number }[] = [];
    port2.on("message", (data: { kind: string; id: string }) => requests.push(data));
    const mirror = new ScreenMirror();
    let received = 0;
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame(frame) {
          mirror.apply(frame);
          received++;
        },
        modeSnapshotExpected: (resumeId) => mirror.invalidateScreenModes(resumeId),
        end: () => undefined,
      },
    );
    await until(() => requests.length === 1);
    const id = requests[0]?.id;
    function sendFrame(stamp: number, flags: number, kind = 1) {
      const bytes = new Uint8Array([
        1,
        kind,
        3,
        0,
        2,
        0,
        stamp,
        0,
        0,
        0,
        0,
        0,
        0,
        1,
        0,
        flags,
        64,
        0,
        0,
        0,
      ]);
      port2.postMessage({ kind: "frame", id, frame: bytes.buffer });
    }
    sendFrame(0, 0);
    await until(() => received === 1);
    expect(mirror.kittyKeyboardFlags).toBe(0);
    subscription.pause();
    subscription.resume();
    await until(() => requests.length === 3);
    expect(requests[2]).toEqual({ kind: "resume", id, resumeId: 1 });
    // 旧 Host 的无标记快照仍交给画面，但无法恢复模式。一般键盘输入继续走语义端口。
    sendFrame(0, 0);
    sendFrame(1, 192, 2);
    subscription.key({ action: "press", code: "KeyA", mods: 0, text: "a" });
    await until(() => received === 3 && requests.length === 4);
    expect(mirror.kittyKeyboardFlags).toBeUndefined();
    expect(requests[3]).toMatchObject({ kind: "key", id });
    sendFrame(1, 192);
    await until(() => received === 4);
    expect(mirror.kittyKeyboardFlags).toBe(3);
    subscription.pause();
    subscription.resume();
    await until(() => requests.length === 6);
    expect(requests[5]).toEqual({ kind: "resume", id, resumeId: 2 });
    sendFrame(1, 192);
    await until(() => received === 5);
    expect(mirror.kittyKeyboardFlags).toBeUndefined();
    sendFrame(2, 0);
    await until(() => received === 6);
    expect(mirror.kittyKeyboardFlags).toBe(0);
  });

  it("发出订阅请求，按自己的 id 收帧并解码，结束后不再回调；退订发出 unsubscribe", async () => {
    const { port1, port2 } = channel();
    const requests: unknown[] = [];
    port2.on("message", (data: unknown) => requests.push(data));
    const frames: unknown[] = [];
    const ends: string[] = [];
    const stop = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      { frame: (frame) => frames.push(frame), end: (reason) => ends.push(reason) },
    );
    await until(() => requests.length === 1);
    const subscribe = requests[0] as { kind: string; id: string; coreId: string; address: string };
    expect(subscribe).toMatchObject({ kind: "subscribe", coreId: "core", address: "t1" });

    port2.postMessage({ kind: "frame", id: "someone-else", frame: sizeFrame.slice(0) });
    port2.postMessage({ kind: "frame", id: subscribe.id, frame: sizeFrame.slice(0) });
    await until(() => frames.length === 1);
    expect(frames).toEqual([{ kind: "size", cols: 3, rows: 2 }]);

    stop();
    await until(() => requests.length === 2);
    expect(requests[1]).toEqual({ kind: "unsubscribe", id: subscribe.id });
    port2.postMessage({ kind: "end", id: subscribe.id, reason: "cancelled" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ends).toEqual([]);
  });

  it("收到不合规的帧时退订，以 invalid 结束", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string }[] = [];
    port2.on("message", (data: { kind: string; id: string }) => requests.push(data));
    const ends: string[] = [];
    subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      { frame: () => undefined, end: (reason) => ends.push(reason) },
    );
    await until(() => requests.length === 1);
    const id = requests[0]?.id;
    const error = console.error;
    console.error = () => undefined;
    try {
      port2.postMessage({ kind: "frame", id, frame: new Uint8Array([7, 3]).buffer });
      await until(() => ends.length === 1);
    } finally {
      console.error = error;
    }
    expect(ends).toEqual(["invalid"]);
    expect(requests.at(-1)).toEqual({ kind: "unsubscribe", id });
  });

  it("Host 报结束时把原因交给调用方", async () => {
    const { port1, port2 } = channel();
    const requests: { id: string }[] = [];
    port2.on("message", (data: { id: string }) => requests.push(data));
    const ends: string[] = [];
    subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      { frame: () => undefined, end: (reason) => ends.push(reason) },
    );
    await until(() => requests.length === 1);
    port2.postMessage({ kind: "end", id: requests[0]?.id, reason: "closed" });
    await until(() => ends.length === 1);
    expect(ends).toEqual(["closed"]);
  });
});

describe("订阅的节拍、暂停与回看历史（SIGO-181）", () => {
  const sizeFrame = new Uint8Array([1, 3, 3, 0, 2, 0, 0, 0]).buffer;
  // 手写的历史帧：帧头（版本 1、类型 4、3×2、保留 0）、标志 0、最旧 0、末尾 1、首行 0（u64 小端）、1 行；
  // 这一行一个区段：样式 0、默认前景、默认背景、3 格，每格宽 1、1 字节 "a"。
  const sequence = (value: number) => [value, 0, 0, 0, 0, 0, 0, 0];
  const cells = [1, 1, 97, 1, 1, 97, 1, 1, 97];
  const historyFrame = new Uint8Array(
    [1, 4, 3, 0, 2, 0, 0, 0, 0].concat(
      sequence(0),
      sequence(1),
      sequence(0),
      [1, 0, 1, 0, 0, 0, 0, 3, 0],
      cells,
    ),
  ).buffer;

  it("开了节拍：每收到一批帧，下一个显示帧发一次 ready；同一显示帧里的多份帧只发一次", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string }[] = [];
    port2.on("message", (data: { kind: string; id: string }) => requests.push(data));
    const ticks: (() => void)[] = [];
    subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      { frame: () => undefined, end: () => undefined },
      { schedule: (tick) => ticks.push(tick) },
    );
    await until(() => requests.length === 1);
    expect(requests[0]).toMatchObject({ kind: "subscribe", paced: true });
    const id = requests[0]?.id;
    port2.postMessage({ kind: "frame", id, frame: sizeFrame.slice(0) });
    port2.postMessage({ kind: "frame", id, frame: sizeFrame.slice(0) });
    await until(() => ticks.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ticks).toHaveLength(1);
    ticks[0]?.();
    await until(() => requests.length === 2);
    expect(requests[1]).toEqual({ kind: "ready", id });
  });

  it("暂停、恢复与拉历史发出对应请求；给了 history 回调才要历史帧并收到解码后的历史帧", async () => {
    const { port1, port2 } = channel();
    const requests: Record<string, unknown>[] = [];
    port2.on("message", (data: Record<string, unknown>) => requests.push(data));
    const history: unknown[] = [];
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame: () => undefined,
        history: (frame) => history.push(frame),
        end: () => undefined,
      },
    );
    await until(() => requests.length === 1);
    const id = requests[0]?.id;
    expect(requests[0]).toMatchObject({ kind: "subscribe", history: true });
    subscription.pause();
    subscription.resume();
    subscription.requestHistory(256, 256);
    await until(() => requests.length === 4);
    expect(requests.slice(1)).toEqual([
      { kind: "pause", id },
      { kind: "resume", id, resumeId: 1 },
      { kind: "history", id, first: 256, count: 256 },
    ]);
    port2.postMessage({ kind: "frame", id, frame: historyFrame.slice(0) });
    await until(() => history.length === 1);
    expect(history[0]).toMatchObject({ kind: "history", oldest: 0, end: 1, first: 0 });
  });

  async function searchAcrossDelta(textChanged: boolean) {
    const { port1, port2 } = channel();
    const requests: { id: string; seq: number }[] = [];
    port2.on("message", (data: (typeof requests)[number]) => requests.push(data));
    const screen: { cursor: number; text: string | undefined; searchChanged: boolean }[] = [];
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame: (frame, _bytes, _buffer, searchChanged) => {
          if (frame.kind === "delta")
            screen.push({
              cursor: frame.cursor.x,
              text: frame.lines[0]?.cells[0]?.text,
              searchChanged,
            });
        },
        history: () => undefined,
        end: () => undefined,
      },
    );
    await until(() => requests.length === 1);
    const id = requests[0]?.id;
    port2.postMessage({
      kind: "search-ready",
      id,
      version: 1,
      paging: true,
      extensionSha256: "a".repeat(64),
    });
    port2.postMessage({ kind: "frame", id, frame: sizeFrame.slice(0) });
    // 协议 v1 增量：3×2、第一行三个相同字符。先应用原有行，再模拟光标移动重发这行。
    const delta = (cursor: number, text: number) =>
      new Uint8Array([
        1,
        2,
        3,
        0,
        2,
        0,
        0,
        0,
        0,
        cursor,
        0,
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        1,
        0,
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        3,
        0,
        1,
        1,
        text,
        1,
        1,
        text,
        1,
        1,
        text,
      ]).buffer;
    port2.postMessage({ kind: "frame", id, frame: delta(0, 97) });
    port2.postMessage({ kind: "search-display", id, revision: 1, frames: 2, resumeId: 0 });
    await until(() => subscription.searchAvailable?.() === true);
    const snapshot = crypto.randomUUID();
    const match = { start: { row: 0, col: 0 }, end: { row: 0, col: 2 }, rectangle: false };
    const first = subscription.search("hit");
    await until(() => requests.length === 2);
    port2.postMessage({
      kind: "matches",
      id,
      seq: requests[1]?.seq,
      total: 2,
      matches: [match],
      range: { start: 0, end: 1 },
      snapshot,
      display: 1,
    });
    const confirmed = await first;
    expect(confirmed?.isCurrent?.()).toBe(true);
    screen.length = 0;

    const next = subscription.search("hit", { page: { index: 1, snapshot } });
    await until(() => requests.length === 3);
    port2.postMessage({ kind: "frame", id, frame: delta(1, textChanged ? 98 : 97) });
    await until(() => screen.length === 1);
    expect(screen).toEqual([
      { cursor: 1, text: textChanged ? "b" : "a", searchChanged: textChanged },
    ]);
    port2.postMessage({
      kind: "matches",
      id,
      seq: requests[2]?.seq,
      total: 2,
      matches: [match],
      range: { start: 1, end: 2 },
      snapshot,
      display: 1,
    });
    return { page: await next, confirmed, snapshot };
  }

  it("增量只移动光标时保留搜索代次", async () => {
    const { page, confirmed, snapshot } = await searchAcrossDelta(false);
    expect(page).toMatchObject({ total: 2, range: { start: 1, end: 2 }, snapshot });
    expect(page?.isCurrent?.()).toBe(true);
    expect(confirmed?.isCurrent?.()).toBe(true);
  });

  it("增量修改文字时作废旧搜索", async () => {
    const { page, confirmed } = await searchAcrossDelta(true);
    expect(page).toMatchObject({ status: "stale", matches: [] });
    expect(confirmed?.isCurrent?.()).toBe(false);
  });

  it("同网格的搜索回执等到历史和屏幕都应用，再交给渲染端", async () => {
    const { port1, port2 } = channel();
    const requests: { id: string; seq: number }[] = [];
    port2.on("message", (data: (typeof requests)[number]) => requests.push(data));
    const projections: string[] = [];
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame: () => projections.push("screen"),
        history: () => projections.push("history"),
        end: () => undefined,
      },
    );
    await until(() => requests.length === 1);
    const id = requests[0]?.id;
    port2.postMessage({
      kind: "search-ready",
      id,
      version: 1,
      paging: true,
      extensionSha256: "a".repeat(64),
    });
    await until(() => subscription.searchAvailable?.() === true);
    let applied: string[] | undefined;
    const found = subscription.search("new").then((result) => {
      applied = [...projections];
      return result;
    });
    await until(() => requests.length === 2);
    const match = { start: { row: 0, col: 0 }, end: { row: 0, col: 2 }, rectangle: false };
    port2.postMessage({
      kind: "matches",
      id,
      seq: requests[1]?.seq,
      total: 1,
      matches: [match],
      range: { start: 0, end: 1 },
      snapshot: crypto.randomUUID(),
      display: 2,
    });
    port2.postMessage({ kind: "search-display", id, revision: 2, frames: 2, resumeId: 0 });
    port2.postMessage({ kind: "frame", id, frame: historyFrame.slice(0) });
    await until(() => projections.length === 1);
    expect(applied).toBeUndefined();
    port2.postMessage({ kind: "frame", id, frame: sizeFrame.slice(0) });
    const confirmed = await found;
    expect(confirmed).toMatchObject({ total: 1, matches: [match] });
    expect(confirmed?.isCurrent?.()).toBe(true);
    expect(applied).toEqual(["history", "screen"]);

    const controller = new AbortController();
    const cancelled = subscription.search("late", undefined, controller.signal);
    await until(() => requests.length === 3);
    port2.postMessage({
      kind: "matches",
      id,
      seq: requests[2]?.seq,
      total: 1,
      matches: [match],
      range: { start: 0, end: 1 },
      snapshot: crypto.randomUUID(),
      display: 3,
    });
    await new Promise((resolve) => port1.once("message", resolve));
    controller.abort();
    await expect(cancelled).resolves.toBeNull();
    port2.postMessage({ kind: "search-display", id, revision: 3, frames: 2, resumeId: 0 });
    await new Promise((resolve) => port1.once("message", resolve));
    expect(confirmed?.isCurrent?.()).toBe(false);

    const old = subscription.search("old");
    await until(() => requests.length === 4);
    port2.postMessage({
      kind: "matches",
      id,
      seq: requests[3]?.seq,
      total: 1,
      matches: [match],
      range: { start: 0, end: 1 },
      snapshot: crypto.randomUUID(),
      display: 2,
    });
    await expect(old).resolves.toMatchObject({ status: "stale", matches: [] });
  });
});

describe("Host 订阅上的接管与输入", () => {
  it("旧通道的 active 跨过下一次 take 时，不能确认尚在等待的这次接管", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string; takeId?: number }[] = [];
    port2.on("message", (data: (typeof requests)[number]) => requests.push(data));
    const states: string[] = [];
    let barrier = false;
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame: () => undefined,
        end: () => undefined,
        control: (state) => states.push(state),
        written: () => (barrier = true),
      },
    );
    subscription.take({ cols: 80, rows: 24 });
    subscription.release();
    subscription.take({ cols: 90, rows: 30 });
    await until(() => requests.length === 4);
    const first = requests[1]!;
    const second = requests[3]!;
    port2.postMessage({
      kind: "control",
      id: first.id,
      state: "active",
      takeId: first.takeId,
    });
    port2.postMessage({ kind: "control", id: first.id, takeId: first.takeId, state: "lost" });
    port2.postMessage({ kind: "written", id: first.id, seq: 0, at: 1 });
    await until(() => barrier);
    expect(states).toEqual([]);
    expect(first.takeId).not.toBe(second.takeId);
    subscription.release();
    await until(() => requests.length === 5);
    expect(requests[4]?.kind).toBe("release");
  });

  it("接管、输入、尺寸、焦点、放开按调用顺序上端口，输入带递增序号；结果按序号回调", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string; [key: string]: unknown }[] = [];
    port2.on("message", (data: { kind: string; id: string }) => requests.push(data));
    const events: unknown[] = [];
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      {
        frame: () => undefined,
        end: () => undefined,
        control: (state) => events.push(["control", state]),
        written: (seq, at) => events.push(["written", seq, at]),
        unsent: (seq) => events.push(["unsent", seq]),
      },
    );
    subscription.take({ cols: 100, rows: 30 });
    const pooled = new TextEncoder().encode("xay");
    expect(subscription.input(pooled.subarray(1, 2))).toBe(0);
    subscription.resize({ cols: 90, rows: 30 });
    subscription.focus(true);
    expect(subscription.input(new TextEncoder().encode("\r"))).toBe(1);
    subscription.release();
    await until(() => requests.length === 7);
    const id = requests[0]?.id;
    expect(requests.slice(1).every((request) => request.id === id)).toBe(true);
    const text = (data: unknown) =>
      data instanceof ArrayBuffer ? new TextDecoder().decode(data) : undefined;
    expect(requests.slice(1).map((request) => [request.kind, text(request.data)])).toEqual([
      ["take", undefined],
      ["input", "a"],
      ["resize", undefined],
      ["focus", undefined],
      ["input", "\r"],
      ["release", undefined],
    ]);
    expect(requests.slice(1)).toMatchObject([
      { cols: 100, rows: 30 },
      { seq: 0 },
      { cols: 90, rows: 30 },
      { focused: true },
      { seq: 1 },
      {},
    ]);

    port2.postMessage({ kind: "written", id, seq: 0, at: 99.5 });
    port2.postMessage({ kind: "unsent", id: "other", seq: 1 });
    port2.postMessage({ kind: "unsent", id, seq: 1 });
    await until(() => events.length === 2);
    expect(events).toEqual([
      ["written", 0, 99.5],
      ["unsent", 1],
    ]);

    // 退订之后的输入不上端口，直接报没发出。
    subscription();
    expect(subscription.input(new TextEncoder().encode("z"))).toBe(2);
    await until(() => events.length === 3);
    expect(events.at(-1)).toEqual(["unsent", 2]);
  });

  it("语义化按键与鼠标事件（SIGO-186）与文本输入共用递增序号，按调用顺序上端口", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; [key: string]: unknown }[] = [];
    port2.on("message", (data: { kind: string }) => requests.push(data));
    const unsent: number[] = [];
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      { frame: () => undefined, end: () => undefined, unsent: (seq) => unsent.push(seq) },
    );
    const key = { action: "press", code: "ArrowUp", mods: 0 } as const;
    const mouse = {
      action: "press",
      button: "wheelUp",
      mods: 0,
      x: 10,
      y: 20,
      cellWidth: 8,
      cellHeight: 16,
    } as const;
    expect(subscription.key(key)).toBe(0);
    expect(subscription.input(new TextEncoder().encode("你"))).toBe(1);
    expect(subscription.mouse(mouse)).toBe(2);
    await until(() => requests.length === 4);
    expect(requests.slice(1)).toMatchObject([
      { kind: "key", seq: 0, event: key },
      { kind: "input", seq: 1 },
      { kind: "mouse", seq: 2, event: mouse },
    ]);

    subscription();
    expect(subscription.key(key)).toBe(3);
    await until(() => unsent.length === 1);
    expect(unsent).toEqual([3]);
  });

  it("选区手势与回看搜索（SIGO-192）按序号等各自的结果；订阅结束后未回的查询兑现为 null", async () => {
    const { port1, port2 } = channel();
    const requests: { kind: string; id: string; seq: number }[] = [];
    port2.on("message", (data: { kind: string; id: string; seq: number }) => requests.push(data));
    const subscription = subscribeTerminal(
      port1,
      { coreId: "core", address: "t1" },
      { frame: () => undefined, end: () => undefined },
    );
    await until(() => requests.length === 1);
    const id = requests[0]?.id ?? "";
    const readiness = { kind: "search-ready", id, extensionSha256: "a".repeat(64) };
    await expect(subscription.search("旧 Host")).resolves.toMatchObject({ status: "unavailable" });
    port2.postMessage({ ...readiness, version: 2 });
    await new Promise((resolve) => port1.once("message", resolve));
    await expect(subscription.search("未知版本")).resolves.toMatchObject({ status: "unavailable" });
    port2.postMessage({ ...readiness, version: 1 });
    await until(() => subscription.searchAvailable?.() === true);
    const event = { action: "press", row: 3, col: 1, x: 1.5, y: 0.5, rows: 24 } as const;
    const selected = subscription.select(event);
    const found = subscription.search("err");
    await until(() => requests.length === 3);
    const [, select, search] = requests;
    expect(select).toMatchObject({ kind: "select", seq: 0, event });
    expect(search).toMatchObject({ kind: "search", seq: 1, query: "err" });
    // 结果可以乱序回：按序号认领。
    port2.postMessage({ kind: "matches", id, seq: 1, total: 0, matches: [] });
    port2.postMessage({ kind: "selection", id, seq: 0, selection: null, clicks: 1, text: "x" });
    await expect(selected).resolves.toEqual({ selection: null, clicks: 1, text: "x" });
    await expect(found).resolves.toEqual({ total: 0, matches: [] });

    const pending = subscription.search("late");
    subscription();
    await expect(pending).resolves.toBeNull();
    await expect(subscription.search("after")).resolves.toBeNull();
  });
});

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(check()).toBe(true);
}
