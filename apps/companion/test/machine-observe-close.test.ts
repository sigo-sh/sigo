import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { observeCore } from "@sigo/hc-rpc";
import { afterEach, expect, test } from "vitest";

// SIGO-200 review M4：机器观察流用轮询跟踪尺寸；画面流先关闭时必须立刻停掉轮询，
// 不能再等一秒或开第二条连接。

let server: Server | undefined;
let root: string | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function frame(channel: number, kind: number, data: Buffer): Buffer {
  const header = Buffer.alloc(9);
  header.writeUInt32LE(channel);
  header[4] = kind;
  header.writeUInt32LE(data.length, 5);
  return Buffer.concat([header, data]);
}

test("attach 后马上 CLOSE：观察流在 100ms 内结束，不再开轮询连接", async () => {
  root = mkdtempSync(join(tmpdir(), "sigo-observe-close-"));
  const socketPath = join(root, "core.sock");
  let connections = 0;
  server = createServer((socket) => {
    connections += 1;
    let framed = false;
    let pending = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      if (typeof chunk === "string") throw new TypeError("观察流夹具只接收字节流。");
      pending = Buffer.concat([pending, chunk]);
      while (true) {
        if (!framed) {
          const newline = pending.indexOf(10);
          if (newline < 0) return;
          const request = JSON.parse(pending.subarray(0, newline).toString());
          pending = pending.subarray(newline + 1);
          if (request.method !== "hello") return;
          socket.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: request.id,
              result: { core: { id: "core-1" }, generation: 1, framed: true },
            }) + "\n",
          );
          framed = true;
          continue;
        }
        if (pending.length < 9) return;
        const length = pending.readUInt32LE(5);
        if (pending.length < 9 + length) return;
        const payload = JSON.parse(pending.subarray(9, 9 + length).toString());
        pending = pending.subarray(9 + length);
        if (payload.method !== "terminal.attach") return;
        socket.write(
          frame(
            0,
            0,
            Buffer.from(
              JSON.stringify({
                jsonrpc: "2.0",
                id: payload.id,
                result: {
                  channel: 1,
                  resize_notifications: false,
                  terminal: { address: "tx/t1", cols: 100, rows: 30 },
                },
              }),
            ),
          ),
        );
        socket.write(frame(1, 2, Buffer.alloc(0)));
      }
    });
  });
  server.listen(socketPath);
  await once(server, "listening");

  const started = Date.now();
  const events: string[] = [];
  for await (const event of observeCore(
    socketPath,
    "core-1",
    "tx/t1",
    new AbortController().signal,
  ))
    events.push(event.kind);
  expect(Date.now() - started).toBeLessThan(100);
  expect(events).toEqual(["resize"]);
  await new Promise((resolve) => setTimeout(resolve, 150));
  expect(connections).toBe(1);
});
