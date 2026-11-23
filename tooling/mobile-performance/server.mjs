import { createServer } from "node:http";

import { WebSocketServer } from "ws";

import { fixtureIdentity, frame, info } from "./fixtures.mjs";

const subscribers = new Map();
const errors = [];
let ticks = 0;
let delivered = 0;
let reconnects = 0;
let recoveredMessages = 0;
const byChannel = {};
let timer;
let window = "";
const nativeCosts = [];
const demandEvents = [];
const server = createServer(async (request, response) => {
  response.setHeader("Content-Type", "application/json");
  try {
    if (request.url === "/") {
      const upstream = await fetch("http://localhost:8081", {
        headers: { "expo-platform": "ios", accept: "application/expo+json" },
      });
      const manifest = await upstream.json();
      const bundle = new URL(manifest.launchAsset.url);
      bundle.pathname = bundle.pathname.replace("/index.bundle", "/index.performance.bundle");
      bundle.searchParams.set("dev", "false");
      bundle.searchParams.set("lazy", "false");
      bundle.searchParams.set("minify", "true");
      manifest.launchAsset.url = bundle.toString();
      response.setHeader("Content-Type", "application/expo+json");
      response.setHeader("expo-protocol-version", "0");
      response.end(JSON.stringify(manifest));
    } else if (request.url.startsWith("/start?") && request.method === "POST") {
      window = new URL(request.url, "http://localhost").searchParams.get("market") ?? "unknown";
      clearInterval(timer);
      ticks = 0;
      delivered = 0;
      reconnects = 0;
      recoveredMessages = 0;
      for (const key of Object.keys(byChannel)) delete byChannel[key];
      timer = setInterval(() => {
        ticks++;
        for (const [socket, subscriptions] of subscribers) {
          for (const subscription of subscriptions.values()) emit(socket, subscription, ticks);
        }
        // 同一消息重复、突发与真实 socket 断开；恢复后由 SDK 重订阅取得快照。
        if (ticks === 30)
          for (let burst = 0; burst < 10; burst++) {
            for (const [socket, subscriptions] of subscribers)
              for (const subscription of subscriptions.values()) emit(socket, subscription, ticks);
          }
        if (ticks === 60) {
          reconnects++;
          for (const socket of subscribers.keys()) socket.terminate();
        }
        if (ticks === fixtureIdentity.ticks) {
          clearInterval(timer);
          timer = undefined;
        }
      }, fixtureIdentity.intervalMs);
      response.end(JSON.stringify(fixtureIdentity));
    } else if (request.url === "/native-status") {
      response.end(JSON.stringify({ window, ticks, active: Boolean(timer) }));
    } else if (request.url === "/status") {
      response.end(
        JSON.stringify({
          fixtureIdentity,
          demandKeyRevision: 1,
          window,
          nativeCosts,
          demandEvents,
          ticks,
          delivered,
          byChannel,
          reconnects,
          recoveredMessages,
          active: Boolean(timer),
          errors,
          subscriptions: [...subscribers.values()].flatMap((subs) =>
            [...subs.values()].map(({ user, ...subscription }) => ({
              ...subscription,
              ...(user ? { user: "redacted" } : {}),
            })),
          ),
        }),
      );
    } else if (request.url === "/native-cost" && request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      nativeCosts.push(JSON.parse(Buffer.concat(chunks).toString()));
      response.end("{}");
    } else if (request.url === "/info" && request.method === "POST") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const input = JSON.parse(Buffer.concat(chunks).toString());
      demandEvents.push({ tick: ticks, kind: "info", type: input.type, dex: input.dex });
      response.end(JSON.stringify(info(input)));
    } else {
      // 测量会话不向交易所写入；缺失接线也不能伪造成功 ack。
      response.statusCode = 403;
      response.end(JSON.stringify({ error: "此回放仅开放固定只读输入" }));
    }
  } catch (error) {
    if (errors.length < 50) errors.push(error.message);
    response.statusCode = 500;
    response.end(JSON.stringify({ error: error.message }));
  }
});
function emit(socket, subscription, tick, snapshot = false) {
  try {
    const payload = frame(subscription, tick, snapshot);
    if (payload && socket.readyState === 1) {
      socket.send(JSON.stringify(payload));
      delivered++;
      if (tick > 60) recoveredMessages++;
      byChannel[payload.channel] = (byChannel[payload.channel] ?? 0) + 1;
    }
  } catch (error) {
    if (!errors.includes(error.message)) if (errors.length < 50) errors.push(error.message);
  }
}
const websocket = new WebSocketServer({ server });
websocket.on("connection", (socket) => {
  const subscriptions = new Map();
  subscribers.set(socket, subscriptions);
  socket.on("close", () => subscribers.delete(socket));
  socket.on("message", (bytes) => {
    try {
      const message = JSON.parse(bytes.toString());
      if (message.method === "ping") {
        socket.send(JSON.stringify({ channel: "pong" }));
        return;
      }
      // 协议键不受 JSON 字段次序影响，避免重订阅留下重复 fixture 推送。
      const key = JSON.stringify(
        Object.fromEntries(
          Object.entries(message.subscription).sort(([a], [b]) => a.localeCompare(b)),
        ),
      );
      const { user, ...publicKey } = message.subscription;
      demandEvents.push({
        tick: ticks,
        kind: message.method,
        ...publicKey,
        ...(user ? { user: "redacted" } : {}),
      });
      if (message.method === "subscribe") {
        subscriptions.set(key, message.subscription);
        socket.send(JSON.stringify({ channel: "subscriptionResponse", data: message }));
        emit(socket, message.subscription, ticks, true);
      } else if (message.method === "unsubscribe") {
        subscriptions.delete(key);
        socket.send(JSON.stringify({ channel: "subscriptionResponse", data: message }));
      }
    } catch (error) {
      if (errors.length < 50) errors.push(error.message);
    }
  });
});
function stop() {
  clearInterval(timer);
  for (const socket of subscribers.keys()) socket.terminate();
  websocket.close();
  server.close();
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
server.listen(Number(process.env.SIGLA_REPLAY_PORT ?? 9898), "127.0.0.1", () =>
  process.stdout.write(`固定行情回放 http://localhost:${server.address().port}\n`),
);
