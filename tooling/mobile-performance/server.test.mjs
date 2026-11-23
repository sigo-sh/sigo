import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";

import { WebSocket } from "ws";

test("订阅身份不受 JSON 字段顺序影响，退订释放原公共键", async () => {
  const server = spawn(process.execPath, [new URL("./server.mjs", import.meta.url).pathname], {
    env: { ...process.env, SIGLA_REPLAY_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  let socket;
  try {
    const [line] = await once(server.stdout, "data");
    const endpoint = String(line).match(/http:\/\/localhost:\d+/)[0];
    socket = new WebSocket(endpoint.replace("http:", "ws:"));
    await once(socket, "open");
    const send = async (method, subscription) => {
      const ack = new Promise((resolve) => {
        const receive = (raw) => {
          if (JSON.parse(String(raw)).channel !== "subscriptionResponse") return;
          socket.off("message", receive);
          resolve();
        };
        socket.on("message", receive);
      });
      socket.send(JSON.stringify({ method, subscription }));
      await ack;
    };
    await send("subscribe", { type: "l2Book", coin: "BTC" });
    await send("subscribe", { coin: "BTC", type: "l2Book" });
    assert.equal((await (await fetch(`${endpoint}/status`)).json()).subscriptions.length, 1);
    await send("unsubscribe", { coin: "BTC", type: "l2Book" });
    assert.equal((await (await fetch(`${endpoint}/status`)).json()).subscriptions.length, 0);
  } finally {
    socket?.terminate();
    server.kill("SIGTERM");
    await once(server, "exit");
  }
});
