import { encodeRemoteRecord, SCREEN_PROTOCOL_VERSION } from "@sigo/terminal-host/client";
import { describe, expect, it } from "vitest";

import { ScreenLink, type ScreenConnection } from "./screen-channel-link.ts";

const channel = "5d3c2b1a-0f9e-4d8c-b7a6-123456789abc";
const id = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

/** 可手动推字节的连接；解压用恒等变换（测试直接喂未压缩的记录）。 */
function connection(status = 200) {
  const sent: unknown[] = [];
  const queue: (Uint8Array | undefined)[] = [];
  let waiter: ((chunk: Uint8Array | undefined) => void) | undefined;
  let closed = false;
  async function* chunks() {
    for (;;) {
      const next = queue.length
        ? queue.shift()
        : await new Promise<Uint8Array | undefined>((resolve) => {
            waiter = resolve;
          });
      if (!next) return;
      yield next;
    }
  }
  const value: ScreenConnection = {
    status,
    session: "s2",
    chunks: chunks(),
    send: async (body) => {
      sent.push(JSON.parse(body));
    },
    close: () => {
      closed = true;
    },
  };
  return {
    value,
    sent,
    closed: () => closed,
    push: (chunk: Uint8Array | undefined) => {
      const resolve = waiter;
      waiter = undefined;
      if (resolve) resolve(chunk);
      else queue.push(chunk);
    },
  };
}

function link(versioned = false) {
  const posted: { message: unknown; transfer: Transferable[] | undefined }[] = [];
  const subject = new ScreenLink(channel, {
    versioned,
    post: (message, transfer) => posted.push({ message, transfer }),
    decompress: () => new TransformStream<Uint8Array, Uint8Array>(),
  });
  return { posted, subject };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const hostHello = {
  kind: "hello",
  protocol: 2,
  host: {
    version: "0.1.0",
    ghostty: { version: "1", commit: "c".repeat(40), libVersion: "1", optimize: "ReleaseFast" },
  },
} as const;
const greeting = encodeRemoteRecord(hostHello);

describe("远程 Host 通道的 Worker 一侧（SIGO-189）", () => {
  it("版本握手失败时关闭隧道，未提交的输入报未写入", async () => {
    const { posted, subject } = link(true);
    const link$ = connection();
    const starting = subject.start(async () => link$.value);
    subject.request({
      kind: "take",
      id,
      cols: 80,
      rows: 24,
      takeId: 41,
      requestId: 1,
      screen: { streamId: id, generation: channel, visibilityRevision: 1 },
    });
    subject.request({ kind: "input", id, seq: 1, data: Uint8Array.of(65).buffer });
    await settle();
    expect(link$.sent).toEqual([]);
    link$.push(encodeRemoteRecord({ kind: "unavailable", reason: "旧版握手" }));
    await starting;
    expect(link$.closed()).toBe(true);
    expect(link$.sent).toEqual([]);
    expect(posted.map(({ message }) => message)).toEqual([
      { kind: "unsent", id, seq: 1, requestId: 1 },
      { sigo: "screen-failed", status: 426 },
    ]);
    link$.push(undefined);
  });

  it("中继接管等待两层握手，待发松键在暂停前保留原代次", async () => {
    const { posted, subject } = link(true);
    const transport = connection();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = subject.start(async () => ({
      ...transport.value,
      async send(body) {
        await transport.value.send(body);
        await held;
      },
    }));
    const take = {
      kind: "take",
      id,
      cols: 80,
      rows: 24,
      takeId: 41,
      requestId: 1,
      screen: { streamId: id, generation: channel, visibilityRevision: 1 },
    };
    const press = {
      kind: "key",
      id,
      seq: 0,
      event: { action: "press", code: "KeyA", mods: 0, text: "a" },
    };
    const keyUp = { ...press, seq: 2, event: { action: "release", code: "KeyA", mods: 0 } };
    try {
      subject.request(take);
      subject.request(press);
      transport.push(
        encodeRemoteRecord({ kind: "screen-hello", version: SCREEN_PROTOCOL_VERSION }),
      );
      await settle();
      expect(posted).toEqual([]);
      expect(transport.sent).toEqual([]);

      transport.push(greeting);
      await expect.poll(() => transport.sent.length).toBe(1);
      subject.request({ ...press, seq: 1, event: { action: "press", code: "KeyB", mods: 0 } });
      subject.request({ kind: "resize", id, cols: 120, rows: 30 });
      subject.request(keyUp);
      subject.request({ kind: "pause", id });
      release();
      await expect.poll(() => transport.sent.length).toBe(2);
      expect(transport.sent).toEqual([
        { channel, messages: [take, { ...press, requestId: 1 }] },
        {
          channel,
          messages: [
            { ...keyUp, requestId: 1 },
            { kind: "pause", id },
          ],
        },
      ]);
      expect(posted.map(({ message }) => message)).toEqual([
        { sigo: "screen-opened", session: "s2" },
        { kind: "unsent", id, seq: 1, requestId: 1 },
      ]);
    } finally {
      release();
      transport.push(undefined);
      await running;
    }
  });

  it("上行积压时，连续尺寸只发送反向拖回的最终网格，焦点保留原顺序", async () => {
    const { subject } = link();
    const transport = connection();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = subject.start(async () => ({
      ...transport.value,
      async send(body) {
        await transport.value.send(body);
        await held;
      },
    }));
    transport.push(greeting);
    const resize = (cols: number) => ({ kind: "resize", id, cols, rows: 24 });
    const focus = { kind: "focus", id, focused: true };
    try {
      subject.request(resize(80));
      await expect.poll(() => transport.sent.length).toBe(1);
      const sibling = { ...resize(40), id: "other" };
      subject.request(resize(110));
      subject.request(sibling);
      subject.request({ kind: "ready", id });
      subject.request(resize(98));
      subject.request(focus);
      subject.request(resize(85));
      subject.request(resize(75));
      release();
      await expect.poll(() => transport.sent.length).toBe(2);
      expect(transport.sent[1]).toEqual({
        channel,
        messages: [
          sibling,
          { kind: "ready", id, received: greeting.length },
          resize(98),
          focus,
          resize(75),
        ],
      });
    } finally {
      release();
      transport.push(undefined);
      await running;
    }
  });

  it("本机回环放开输入权时，已排队的旧尺寸失效", async () => {
    const { subject } = link();
    const transport = connection();
    const running = subject.start(async () => transport.value);
    try {
      subject.request({ kind: "resize", id, cols: 110, rows: 30 });
      subject.request({ kind: "release", id });
      transport.push(greeting);
      await expect.poll(() => transport.sent.length).toBe(1);
      expect(transport.sent[0]).toEqual({ channel, messages: [{ kind: "release", id }] });
    } finally {
      transport.push(undefined);
      await running;
    }
  });

  it("过大的单次搜索报错，其他订阅与下行画面继续", async () => {
    const { posted, subject } = link();
    const transport = connection();
    void subject.start(async () => transport.value);
    transport.push(greeting);
    await settle();
    const another = "b1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    subject.request({ kind: "search", id, seq: 7, query: "\0".repeat(900) });
    subject.request({ kind: "subscribe", id: another, coreId: "c", address: "t2" });
    subject.request({ kind: "search", id, seq: 8, query: "中Ab " });
    transport.push(encodeRemoteRecord({ kind: "frame", id: another, frame: new ArrayBuffer(3) }));
    await settle();
    expect(posted.map(({ message }) => message)).toEqual([
      { sigo: "screen-opened", session: "s2" },
      { kind: "matches", id, seq: 7, status: "error", total: 0, matches: [] },
      { kind: "frame", id: another, frame: new ArrayBuffer(3) },
    ]);
    expect(transport.sent).toEqual([
      {
        channel,
        messages: [
          { kind: "subscribe", id: another, coreId: "c", address: "t2" },
          { kind: "search", id, seq: 8, query: "中Ab " },
        ],
      },
    ]);
    expect(transport.closed()).toBe(false);
    transport.push(undefined);
  });

  it("有一批已发时合并同订阅的待发搜索，保留最终清空和其他请求", async () => {
    const { subject } = link();
    const transport = connection();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    void subject.start(async () => ({
      ...transport.value,
      async send(body) {
        await transport.value.send(body);
        await held;
      },
    }));
    transport.push(greeting);
    await settle();
    const search = (seq: number, query: string) => ({ kind: "search", id, seq, query });
    subject.request(search(10, "已发送"));
    await settle();
    subject.request(search(11, "旧词"));
    await settle();
    const other = { ...search(12, "其他终端"), id: "other" };
    subject.request(other);
    subject.request(search(13, "替换词"));
    await settle();
    subject.request(search(14, ""));
    release();
    await settle();
    expect(transport.sent).toEqual([
      { channel, messages: [search(10, "已发送")] },
      { channel, messages: [other, search(14, "")] },
    ]);
    transport.push(undefined);
  });

  it.each(["清空先到", "超限先到"])("有在途请求时，%s仍单独回错并发送清空", async (order) => {
    const { posted, subject } = link();
    const transport = connection();
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const running = subject.start(async () => ({
      ...transport.value,
      async send(body) {
        await transport.value.send(body);
        await held;
      },
    }));
    try {
      transport.push(greeting);
      await settle();
      const first = { kind: "search", id, seq: 20, query: "已发送" };
      const clear = { kind: "search", id, seq: order === "清空先到" ? 21 : 22, query: "" };
      const oversized = {
        kind: "search",
        id,
        seq: order === "清空先到" ? 22 : 21,
        query: "\0".repeat(900),
      };
      subject.request(first);
      await settle();
      expect(transport.sent).toEqual([{ channel, messages: [first] }]);
      for (const request of order === "清空先到" ? [clear, oversized] : [oversized, clear]) {
        subject.request(request);
      }
      release();
      await settle();
      expect(posted.map(({ message }) => message)).toEqual([
        { sigo: "screen-opened", session: "s2" },
        { kind: "matches", id, seq: oversized.seq, status: "error", total: 0, matches: [] },
      ]);
      expect(transport.sent).toEqual([
        { channel, messages: [first] },
        { channel, messages: [clear] },
      ]);
      expect(transport.closed()).toBe(false);
    } finally {
      release();
      transport.push(undefined);
      await running;
    }
  });

  it("旧 Companion 的真实格式 hello 立即拒绝，不开放端口或上行写入", async () => {
    const { posted, subject } = link();
    const link$ = connection();
    const running = subject.start(async () => link$.value);
    await settle();
    expect(posted).toEqual([]);
    const old = Buffer.from(encodeRemoteRecord(hostHello));
    old[old.indexOf('"protocol":2') + '"protocol":'.length] = 49;
    link$.push(old);
    link$.push(undefined);
    await running;
    subject.request({ kind: "take", id, cols: 80, rows: 24, takeId: 41 });
    expect(posted.map(({ message }) => message)).toEqual([{ sigo: "screen-failed", status: 426 }]);
    expect(link$.sent).toEqual([]);
    expect(link$.closed()).toBe(true);
  });

  it("连上后报会话；下行记录还原成端口消息，帧以转移方式交出；ready 带上累计收到的字节", async () => {
    const { posted, subject } = link();
    const link$ = connection();
    void subject.start(async () => link$.value);
    link$.push(greeting);
    await settle();
    await settle();
    expect(posted[0]?.message).toEqual({ sigo: "screen-opened", session: "s2" });

    const record = encodeRemoteRecord({ kind: "frame", id, frame: Uint8Array.of(9, 8, 7).buffer });
    link$.push(record);
    await settle();
    await settle();
    const frame = posted[1];
    expect(frame?.message).toMatchObject({ kind: "frame", id });
    expect(frame?.transfer).toHaveLength(1);

    subject.request({ kind: "subscribe", id, coreId: "c", address: "t1", paced: true });
    subject.request({ kind: "ready", id });
    await settle();
    expect(link$.sent).toEqual([
      {
        channel,
        messages: [
          { kind: "subscribe", id, coreId: "c", address: "t1", paced: true },
          { kind: "ready", id, received: greeting.length + record.length },
        ],
      },
    ]);
  });

  it("长输入拆成 base64 段，前几段标 more，每次上行不超过 4 KiB", async () => {
    const { subject } = link();
    const link$ = connection();
    void subject.start(async () => link$.value);
    link$.push(greeting);
    await settle();
    await settle();
    const data = new Uint8Array(5000).fill(65);
    subject.request({ kind: "input", id, seq: 3, data: data.buffer });
    subject.request({ kind: "release", id });
    await settle();
    await settle();
    const messages = link$.sent.flatMap((update) => (update as { messages: unknown[] }).messages);
    expect(messages.map((message) => (message as { more?: boolean }).more ?? false)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    const bytes = messages
      .slice(0, 3)
      .map((message) => atob((message as { data: string }).data).length);
    expect(bytes).toEqual([2048, 2048, 904]);
    for (const update of link$.sent)
      expect(new TextEncoder().encode(JSON.stringify(update)).length).toBeLessThanOrEqual(4096);
  });

  it("页面送来的端口请求按远程协议校验：形状不对或不能经远程通道送的丢弃，不上行", async () => {
    const { subject } = link();
    const link$ = connection();
    void subject.start(async () => link$.value);
    link$.push(greeting);
    await settle();
    await settle();
    subject.request({ kind: "take", id, cols: -1, rows: 24, takeId: 41 });
    subject.request({ kind: "resize", id, cols: "80", rows: 24 });
    subject.request({ kind: "subscribe", id });
    subject.request({ kind: "shutdown", id });
    subject.request({ kind: "take", id, cols: 80, rows: 24 });
    subject.request({ kind: "take", id, cols: 80, rows: 24, takeId: 41 });
    await settle();
    await settle();
    const messages = link$.sent.flatMap((update) => (update as { messages: unknown[] }).messages);
    expect(messages).toEqual([{ kind: "take", id, cols: 80, rows: 24, takeId: 41 }]);
  });

  it("回复不是 200 时报失败（页面报「终端 Host 不可用」）；下行结束时报通道关闭", async () => {
    const refused = link();
    await refused.subject.start(async () => connection(503).value);
    expect(refused.posted.map(({ message }) => message)).toEqual([
      { sigo: "screen-failed", status: 503 },
    ]);

    const { posted, subject } = link();
    const link$ = connection();
    const running = subject.start(async () => link$.value);
    await settle();
    link$.push(undefined);
    await running;
    expect(posted.at(-1)?.message).toEqual({ sigo: "screen-closed", reason: "下行流结束" });
    expect(link$.closed()).toBe(true);
  });
});
