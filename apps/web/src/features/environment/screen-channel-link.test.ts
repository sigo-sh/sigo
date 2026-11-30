import { encodeRemoteRecord } from "@sigo/terminal-host/client";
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

function link() {
  const posted: { message: unknown; transfer: Transferable[] | undefined }[] = [];
  const subject = new ScreenLink(channel, {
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
