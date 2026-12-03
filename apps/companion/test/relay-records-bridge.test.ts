import { once } from "node:events";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";

import { bridgeRecords } from "@sigo/environment/server";
import { RELAY_RECORDS_PROTOCOL, responseFrame } from "@sigo/relay/contract";
import { afterEach, expect, test } from "vitest";

import { acceptWebSocket } from "../src/websocket-server.ts";

// 中继隧道 ↔ 本机数据通道的桥（SIGO-293）：Companion 的数据通道在 WebSocket 打开后立刻发 hello。
// 桥要先把下行监听挂好，再发响应头；否则响应头加密发出的这段时间里到的 hello 会丢，浏览器一直等不到握手。

let server: Server | undefined;

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

/** 本机数据通道替身：握手完成就发 `hello`，稍后关闭。 */
async function localChannel(hello: Uint8Array) {
  server = createServer();
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const connection = acceptWebSocket(request, socket, head, RELAY_RECORDS_PROTOCOL, 1024, () => ({
      message: () => undefined,
      close: () => undefined,
    }));
    connection.send(hello);
    setTimeout(() => connection.close(1000, "done"), 100);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("缺少监听地址。");
  return address.port;
}

test("本机数据通道一打开就发的 hello 不丢：排在 200 响应头之后转发，随后发结束帧", async () => {
  const hello = Uint8Array.of(1, 2, 3, 4);
  const port = await localChannel(hello);
  const frames: { kind: number; content: number[] }[] = [];
  await bridgeRecords({
    local: { port, origin: new URL(`http://127.0.0.1:${port}`), tunnelKey: "tunnel" },
    proof: "",
    cookie: undefined,
    signal: new AbortController().signal,
    async send(kind, content) {
      // 响应头加密发出要一段时间：这期间 hello 已经到了本机 WebSocket。
      if (kind === responseFrame.headers) await new Promise((resolve) => setTimeout(resolve, 30));
      frames.push({ kind, content: [...(content ?? [])] });
    },
    followUps: (async function* () {
      // 浏览器不发上行。
    })(),
  });
  expect(frames.map(({ kind }) => kind)).toEqual([
    responseFrame.headers,
    responseFrame.data,
    responseFrame.end,
  ]);
  const [headers, data] = frames;
  expect(JSON.parse(new TextDecoder().decode(Uint8Array.from(headers?.content ?? [])))).toEqual({
    status: 200,
    contentType: expect.any(String),
  });
  expect(data?.content).toEqual([...hello]);
});
