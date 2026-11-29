import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { subscribeCore, watchCoreDocument } from "@sigo/hc-rpc";
import { expect, test } from "vitest";

// 订阅对象必须能显式关闭（SIGO-196 review F2）：对从未 next() 过的 async generator 调 return()
// 不会执行 body/finally；换 core 时靠 close() 释放 socket 和 45 秒心跳定时器。

/** 一个只说 hello / events.subscribe 的 core：记录每条连接，关闭时从集合移除。 */
async function fakeCore() {
  const root = mkdtempSync("/tmp/hb-subscribe-close-");
  const path = join(root, "core.sock");
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
    let pending = "";
    socket.on("data", (chunk) => {
      pending += chunk.toString();
      while (pending.includes("\n")) {
        const end = pending.indexOf("\n");
        const line = pending.slice(0, end);
        pending = pending.slice(end + 1);
        const request = JSON.parse(line) as { id: number; method: string };
        const result =
          request.method === "hello"
            ? { core: { id: "core-1" }, generation: 1, framed: false }
            : { channel: null, seq: 0, terminals: [] };
        socket.write(JSON.stringify({ jsonrpc: "2.0", id: request.id, result }) + "\n");
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(path, resolve);
  });
  return {
    path,
    sockets,
    async stop() {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("不迭代 messages 直接 close：socket 关闭，重复 close 安全", async () => {
  const core = await fakeCore();
  const abort = new AbortController();
  try {
    const subscription = await subscribeCore(core.path, abort.signal);
    expect(core.sockets.size).toBe(1);
    subscription.close();
    subscription.close();
    await expect.poll(() => core.sockets.size).toBe(0);
  } finally {
    abort.abort();
    await core.stop();
  }
});

test("core 身份不符时 watchCoreDocument 关闭刚建立的订阅", async () => {
  const core = await fakeCore();
  const abort = new AbortController();
  try {
    const watching = watchCoreDocument(core.path, "other-core", "herdr-app", abort.signal);
    await expect(watching.next()).rejects.toThrow("Core identity changed.");
    await expect.poll(() => core.sockets.size).toBe(0);
  } finally {
    abort.abort();
    await core.stop();
  }
});

test("调用方提前放弃 watchCoreDocument：finally 关闭 socket", async () => {
  const core = await fakeCore();
  const abort = new AbortController();
  try {
    const watching = watchCoreDocument(core.path, "core-1", "herdr-app", abort.signal);
    await expect(watching.next()).resolves.toMatchObject({ done: false });
    expect(core.sockets.size).toBe(1);
    await watching.return(undefined);
    await expect.poll(() => core.sockets.size).toBe(0);
  } finally {
    abort.abort();
    await core.stop();
  }
});
