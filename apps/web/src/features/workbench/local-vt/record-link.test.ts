import { MessageChannel as NodeMessageChannel } from "node:worker_threads";

import { RECORD_PORT_ACK_BYTES } from "@sigo/terminals/contract";
import { expect, test } from "vitest";

import { openPortLink } from "./record-link.ts";

// 数据通道 worker 的端口传输（SIGO-289）：桌面托管 Companion 时记录经 MessagePort 直达 worker。
// 另一头（Companion）用真实 MessageChannel 的对端观察：worker 处理完下行字节回确认，关端口两头都知道。

function nextMessage(port: MessagePort) {
  return new Promise<unknown>((resolve) =>
    port.addEventListener("message", (event) => resolve(event.data), { once: true }),
  );
}

/** Companion 一侧发一条消息（MessagePort.postMessage 没有 targetOrigin）。 */
function deliver(port: MessagePort, data: unknown) {
  port.postMessage(data);
}

function setup() {
  // jsdom 没有 MessageChannel：用 Node 的（同样是 EventTarget 接口，关掉一头另一头收到 close）。
  const channel = new NodeMessageChannel();
  const companion = channel.port1 as unknown as MessagePort;
  const worker = channel.port2 as unknown as MessagePort;
  companion.start();
  const received: Uint8Array[] = [];
  let closes = 0;
  let opens = 0;
  const link = openPortLink(worker, {
    open: () => void opens++,
    message: (bytes) => void received.push(bytes),
    close: () => void closes++,
  });
  return { companion, link, received, opens: () => opens, closes: () => closes };
}

test("端口接上后（调用方拿到传输之后）就算打开；上行字节原样发给 Companion", async () => {
  const { companion, link, opens } = setup();
  expect(opens()).toBe(0);
  await Promise.resolve();
  expect(opens()).toBe(1);
  const arriving = nextMessage(companion);
  link.send(new Uint8Array([1, 2, 3]));
  expect(Array.from((await arriving) as Uint8Array)).toEqual([1, 2, 3]);
  companion.close();
});

test("下行字节交给 worker，处理完回确认；多条消息合并确认，总数等于收到的字节", async () => {
  const { companion, received } = setup();
  const acks: number[] = [];
  companion.addEventListener("message", (event) => {
    const data: unknown = event.data;
    if (typeof data === "object" && data && "ack" in data && typeof data.ack === "number")
      acks.push(data.ack);
  });
  deliver(companion, new Uint8Array(10));
  deliver(companion, new Uint8Array(RECORD_PORT_ACK_BYTES));
  deliver(companion, new Uint8Array(5));
  await expect
    .poll(() => acks.reduce((total, ack) => total + ack, 0))
    .toBe(10 + RECORD_PORT_ACK_BYTES + 5);
  expect(received.map((bytes) => bytes.byteLength)).toEqual([10, RECORD_PORT_ACK_BYTES, 5]);
  companion.close();
});

test("Companion 关掉端口：worker 收到一次 close", async () => {
  const { companion, closes } = setup();
  companion.close();
  await expect.poll(closes).toBe(1);
});

test("worker 自己关：只回一次 close，之后不再发", async () => {
  const { link, closes } = setup();
  link.close();
  link.close();
  expect(closes()).toBe(1);
  expect(() => link.send(new Uint8Array([1]))).not.toThrow();
});

test("不是字节的下行消息：按协议错误关闭", async () => {
  const { companion, received, closes } = setup();
  deliver(companion, "hello");
  await expect.poll(closes).toBe(1);
  expect(received).toEqual([]);
});
