// 手机账号路径的本地验收环境（mobile skill「账号与中继」一节用）：本地 Worker（账号服务 + 中继）、
// GitHub 替身、真实 Companion（`herdbeat login` 挂到同一个账号）。不走真实 OAuth。
//
//   node tooling/tests/mobile-account-site.ts
//
// 环境变量：HC_SOCKET（隔离 core，必填）、HERDBEAT_STATE_DIR（Companion 状态目录，必填）、
// MOBILE_SERVICE_PORT（对 App 暴露的端口，默认 8788）、MOBILE_SITE_COMPUTER=none（不预先挂电脑，
// 验「还没有电脑」空状态，再在手机上确认 `herdbeat login` 的短码）。App 构建时设
// EXPO_PUBLIC_HERDBEAT_SERVICE_ORIGIN=http://127.0.0.1:<端口>；Android 另需 adb reverse 该端口。
//
// 系统浏览器里去 GitHub 授权那一跳由本脚本的前置代理改写：服务把浏览器送去 github.com 授权页时，
// 直接改成带授权码的回调，相当于用户在 GitHub 点了「授权」。其余请求和 WebSocket 原样转给 Worker。
import { createServer, request as httpRequest } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";

import { fakeGitHub, GITHUB_AUTHORIZE_URL } from "../../apps/relay/test/fake-github.ts";
import { CookieJar, startService } from "../../apps/relay/test/service.ts";
import { runCompanion, runLogin } from "./companion-fixture.ts";

const MOBILE_ORIGIN = "herdbeat://";

function required(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}.`);
  return value;
}

async function freePort() {
  const server = createTcpServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (!address || typeof address === "string") throw new Error("No free port.");
  return address.port;
}

const coreSocket = required("HC_SOCKET");
const stateDir = required("HERDBEAT_STATE_DIR");
const port = Number(process.env.MOBILE_SERVICE_PORT ?? 8788);
const front = `http://127.0.0.1:${port}`;
const internal = await freePort();
const github = fakeGitHub();
const service = await startService({ origin: front, port: internal, outbound: github.outbound });

/** 服务把浏览器送去 GitHub 授权页时，改写成带授权码的回调。 */
function rewriteLocation(location: string | undefined) {
  if (!location?.startsWith(GITHUB_AUTHORIZE_URL)) return location;
  const authorize = new URL(location);
  const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", github.authorize());
  callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
  return callback.href;
}

let stopCompanion: () => Promise<unknown> = async () => undefined;

const proxy = createServer((incoming, outgoing) => {
  const forward = httpRequest(
    {
      host: "127.0.0.1",
      port: internal,
      method: incoming.method,
      path: incoming.url,
      headers: incoming.headers,
    },
    (response) => {
      const headers = { ...response.headers };
      const location = rewriteLocation(response.headers.location);
      if (location) headers.location = location;
      outgoing.writeHead(response.statusCode ?? 502, headers);
      response.pipe(outgoing);
    },
  );
  forward.on("error", () => outgoing.destroy());
  incoming.pipe(forward);
});
// WebSocket（Companion 接入、手机隧道）按原始字节转发。
proxy.on("upgrade", (incoming, socket, head) => {
  const upstream = connect(internal, "127.0.0.1", () => {
    let raw = `${incoming.method} ${incoming.url} HTTP/1.1\r\n`;
    for (let index = 0; index < incoming.rawHeaders.length; index += 2)
      raw += `${incoming.rawHeaders[index]}: ${incoming.rawHeaders[index + 1]}\r\n`;
    upstream.write(raw + "\r\n");
    upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});
await new Promise<void>((resolve) => proxy.listen(port, "127.0.0.1", resolve));

/** 以 GitHub 替身用户走一遍手机登录（与 App 同一条 expo 流程），拿到该账号的 Bearer。 */
async function signInAsGitHubUser() {
  const app = new CookieJar();
  const started = await fetch(`${front}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "expo-origin": MOBILE_ORIGIN },
    body: JSON.stringify({ provider: "github", callbackURL: "herdbeat://auth" }),
  });
  app.store(started);
  const { url } = (await started.json()) as { url: string };
  const browser = new CookieJar();
  let next = new URL(
    `/api/auth/expo-authorization-proxy?${new URLSearchParams({ authorizationURL: url })}`,
    front,
  );
  while (next.origin === front) {
    const response = await fetch(next, {
      redirect: "manual",
      headers: { cookie: browser.header() },
    });
    browser.store(response);
    next = new URL(response.headers.get("location") ?? "", front);
  }
  const cookie = next.searchParams.get("cookie") ?? "";
  const match = /better-auth\.session_token=([^;,\s]+)/.exec(cookie);
  if (!match?.[1]) throw new Error(`Sign-in failed: ${next.href}`);
  return match[1];
}

const env: NodeJS.ProcessEnv = {
  ...process.env,
  HERDBEAT_STATE_DIR: stateDir,
  HERDBEAT_SERVICE_ORIGIN: front,
};
delete env.HERDBEAT_RELAY_ORIGIN;
if (process.env.MOBILE_SITE_COMPUTER === "none") {
  console.log(`READY service=${front} computer=none`);
} else {
  await linkComputer();
}

/** `herdbeat login` 挂到替身账号并启动 Companion，「我的电脑」里出现一台在线的电脑。 */
async function linkComputer() {
  const bearer = await signInAsGitHubUser();
  const login = runLogin(env);
  const userCode = (await login.verification).searchParams.get("user_code") ?? "";
  const authorization = { Authorization: `Bearer ${bearer}` };
  await fetch(`${front}/api/auth/device?user_code=${userCode}`, { headers: authorization });
  const approved = await fetch(`${front}/api/auth/device/approve`, {
    method: "POST",
    headers: { ...authorization, "Content-Type": "application/json" },
    body: JSON.stringify({ userCode }),
  });
  if (!approved.ok) throw new Error(`Device approval failed: ${approved.status}`);
  const result = await login.exit;
  if (result.code !== 0) throw new Error(`herdbeat login failed:\n${result.output}`);

  const companion = runCompanion({ ...env, HC_SOCKET: coreSocket, HERDBEAT_PORT: "0" });
  await companion.origin;
  console.log(`READY service=${front} companion=${await companion.origin}`);
  stopCompanion = () => companion.stop();
}

async function stop() {
  await stopCompanion();
  proxy.close();
  await service.dispose();
  process.exit(0);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
