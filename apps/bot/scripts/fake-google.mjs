// 本地 Google 替身（SIGLA-2391）：把 `@sigla/bot/testing` 的 Google 授权服务器 + Calendar API 替身起成一个 HTTP 服务，供本地 bot
// 在 Google OAuth app（SIGLA-2381）建好之前跑通「连接 Calendar → 读日程」全链路。
//
//   pnpm exec tsx scripts/fake-google.mjs            # 默认 127.0.0.1:8798（tsx：要 import 工作区 TS）
//
// bot 本地起时带三项（只认 SIGLA_ENV=local，部署环境带了 GOOGLE_OAUTH_BASE_URL 即按未配置处理）：
//   --var GOOGLE_OAUTH_BASE_URL:http://127.0.0.1:8798
//   --var GOOGLE_OAUTH_CLIENT_ID:sigla-test.apps.googleusercontent.com
//   --var GOOGLE_OAUTH_CLIENT_SECRET:fake-google-client-secret
//
// 路径首段选主机：/accounts → accounts.google.com（同意页，可选账号 / 拒绝）、/oauth2 → oauth2.googleapis.com（token / 控制面）、
// /www → www.googleapis.com（Calendar v3、Drive v3）、/sheets → sheets.googleapis.com（Sheets v4）、/apis → apis.google.com（Picker 加载
// 脚本，SIGLA-2401）、/gmail → gmail.googleapis.com（Gmail v1，SIGLA-2402）。Drive 还要 bot 带 `--var GOOGLE_PICKER_API_KEY:fake-picker-api-key --var GOOGLE_CLOUD_PROJECT_NUMBER:123456789012`。
import { createServer } from "node:http";

import { handleFakeGoogleRequest } from "@sigla/bot/testing";

const HOSTS = {
  accounts: "accounts.google.com",
  oauth2: "oauth2.googleapis.com",
  www: "www.googleapis.com",
  sheets: "sheets.googleapis.com",
  apis: "apis.google.com",
  gmail: "gmail.googleapis.com",
};
const port = Number(process.env.FAKE_GOOGLE_PORT ?? "8798");

const server = createServer(async (incoming, outgoing) => {
  const url = new URL(incoming.url ?? "/", "http://localhost");
  const [, prefix, ...rest] = url.pathname.split("/");
  const host = Object.hasOwn(HOSTS, prefix) ? HOSTS[prefix] : undefined;
  if (host === undefined) {
    outgoing.writeHead(404).end("unknown host prefix");
    return;
  }
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  const request = new Request(`https://${host}/${rest.join("/")}${url.search}`, {
    method: incoming.method,
    headers: Object.fromEntries(
      Object.entries(incoming.headers).filter(([, value]) => typeof value === "string"),
    ),
    ...(chunks.length > 0 ? { body: Buffer.concat(chunks) } : {}),
  });
  const response =
    (await handleFakeGoogleRequest(request)) ?? new Response("not found", { status: 404 });
  const headers = Object.fromEntries(response.headers.entries());
  outgoing.writeHead(response.status, headers);
  outgoing.end(Buffer.from(await response.arrayBuffer()));
});

server.listen(port, "127.0.0.1", () => {
  console.warn(`fake Google on http://127.0.0.1:${String(port)}`);
});
