#!/usr/bin/env node
// 本地验收用的 APNs 转发器：本地 workerd（wrangler dev / Miniflare）的外发只有 HTTP/1.1，APNs 只收 HTTP/2。
// 把本地 Worker 的 APNS_ORIGIN 指到这里（http://127.0.0.1:<端口>），它按 x-sigo-apns-environment
// 选 sandbox / production 主机，用 HTTP/2 原样转发，并把每条请求的推送类型、priority 和请求体逐行打到
// stdout（JSON Lines），作为「APNs 请求里只有计数和密文」的证据。不改写任何内容，不持有密钥。
//
// 用法：node tooling/apns-forwarder/forward.mjs [端口，默认 8790]
import { createServer } from "node:http";
import { connect } from "node:http2";

const HOSTS = {
  sandbox: "https://api.sandbox.push.apple.com",
  production: "https://api.push.apple.com",
};
const FORWARDED = [
  "authorization",
  "apns-push-type",
  "apns-topic",
  "apns-priority",
  "apns-expiration",
];
const port = Number(process.argv[2] ?? 8790);
const sessions = new Map();

function session(origin) {
  let current = sessions.get(origin);
  if (!current || current.closed || current.destroyed) {
    current = connect(origin);
    current.on("error", () => sessions.delete(origin));
    sessions.set(origin, current);
  }
  return current;
}

const server = createServer(async (incoming, outgoing) => {
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const environment =
    incoming.headers["x-sigo-apns-environment"] === "production" ? "production" : "sandbox";
  const headers = { ":method": incoming.method ?? "POST", ":path": incoming.url ?? "/" };
  for (const name of FORWARDED) if (incoming.headers[name]) headers[name] = incoming.headers[name];
  headers["content-type"] = "application/json";
  const stream = session(HOSTS[environment]).request(headers);
  stream.end(body);
  let status = 502;
  const reply = [];
  stream.on("response", (response) => (status = Number(response[":status"])));
  stream.on("data", (chunk) => reply.push(chunk));
  stream.on("error", () => {
    outgoing.writeHead(502).end();
  });
  stream.on("end", () => {
    const text = Buffer.concat(reply).toString();
    console.log(
      JSON.stringify({
        at: new Date().toISOString(),
        environment,
        pushType: headers["apns-push-type"],
        priority: headers["apns-priority"],
        status,
        body: body.toString(),
        ...(text && { reply: text }),
      }),
    );
    outgoing.writeHead(status, { "content-type": "application/json" }).end(text);
  });
});
server.listen(port, "127.0.0.1", () => console.error(`APNs 转发器：http://127.0.0.1:${port}`));
