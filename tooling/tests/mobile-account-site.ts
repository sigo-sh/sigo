// 账号路径的本地验收环境（verify-mobile、verify-web skill 用）：本地 Worker（账号服务 + 中继）、独立端口上的 Web 静态站、
// GitHub 替身、真实 Companion（`sigo login` 挂到同一个账号）。不走真实 OAuth。
//
//   node tooling/tests/mobile-account-site.ts
//
// 环境变量：HC_SOCKET（隔离 core，必填）、SIGO_STATE_DIR（Companion 状态目录，必填）、
// MOBILE_SERVICE_PORT（对 App 暴露的端口，默认 8788）、WEB_PORT（Web 静态站端口，默认 8789），给 0 时自动挑空闲端口；
// MOBILE_SITE_COMPUTER=none（不预先挂电脑，验「还没有电脑」空状态，再在手机上确认 `sigo login` 的短码）；
// MOBILE_SITE_SECOND_COMPUTER=<名字> 再挂第二台电脑（多电脑 Inbox 汇总），另需 MOBILE_SITE_SECOND_CORE（第二个隔离
// core 的 socket）与 MOBILE_SITE_SECOND_STATE（第二个 Companion 的状态目录）；`kill -USR1 <pid>` 停掉 / 重启它的 Companion。
// 挂了电脑时还会打印一行 `ADD_PHONE sigo://add?…`：桌面「添加手机」二维码的同款内容（环境本机签发的 ticket +
// 替身账号的一次性登录交接），模拟器没有相机时用 `xcrun simctl openurl` 注入；`kill -USR2 <pid>` 再签一张新的。App 构建时设
// EXPO_PUBLIC_SIGO_SERVICE_ORIGIN=http://127.0.0.1:<端口>；Android 另需 adb reverse 该端口。
// 锁屏实时活动（SIGO-82）：设 APNS_KEY_ID、APNS_TEAM_ID、APNS_PRIVATE_KEY_FILE（.p8 路径）、APNS_ORIGIN
//（本机 tooling/apns-forwarder 的地址，本地 workerd 连不了 APNs 的 HTTP/2）时传给 Worker，去 APNS_ORIGIN 的外发放行。
//
// 系统浏览器里去 GitHub 授权那一跳由本脚本的前置代理改写：服务把浏览器送去 github.com 授权页时，
// 直接改成带授权码的回调，相当于用户在 GitHub 点了「授权」。其余请求和 WebSocket 原样转给 Worker。
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, request as httpRequest } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

import { fakeGitHub, GITHUB_AUTHORIZE_URL } from "../../apps/relay/test/fake-github.ts";
import { CookieJar, startService } from "../../apps/relay/test/service.ts";
import { Access } from "../../contexts/access/src/application/access.ts";
import { addDeviceLink } from "../../contexts/access/src/contract.ts";
import { loginEnvironment } from "../../contexts/environment/src/infrastructure/account-login.ts";
import { runCompanion, runLogin } from "./companion-fixture.ts";

const MOBILE_ORIGIN = "sigo://";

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
const stateDir = required("SIGO_STATE_DIR");
// 端口给 0 时由系统挑一个空闲端口（多个验收并行时用）。
const port = Number(process.env.MOBILE_SERVICE_PORT ?? 8788) || (await freePort());
const front = `http://127.0.0.1:${port}`;
const apnsOrigin = process.env.APNS_ORIGIN;
const apns =
  apnsOrigin && process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID
    ? {
        APNS_KEY_ID: process.env.APNS_KEY_ID,
        APNS_TEAM_ID: process.env.APNS_TEAM_ID,
        APNS_PRIVATE_KEY: await readFile(required("APNS_PRIVATE_KEY_FILE"), "utf8"),
        APNS_ORIGIN: apnsOrigin,
      }
    : undefined;
const internal = await freePort();
const github = fakeGitHub();
const webPort = Number(process.env.WEB_PORT ?? 8789) || (await freePort());
const webOrigin = `http://127.0.0.1:${webPort}`;
const service = await startService({
  origin: front,
  port: internal,
  webOrigin,
  outbound: (request) =>
    apnsOrigin && new URL(request.url).origin === new URL(apnsOrigin).origin
      ? fetch(request)
      : github.outbound(request),
  ...(apns && { bindings: apns }),
});

// Web 工作台：与服务分开托管的静态站（apps/web/dist，先 pnpm build）。
const webRoot = fileURLToPath(new URL("../../apps/web/dist/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};
const web = createServer((incoming, outgoing) => {
  const path = normalize(new URL(incoming.url ?? "/", webOrigin).pathname).replace(/^\/+/, "");
  const file = join(webRoot, path.startsWith("..") || !path ? "index.html" : path);
  readFile(file)
    .catch(() => readFile(join(webRoot, "index.html")))
    .then(
      (body) => {
        outgoing.writeHead(200, {
          "Content-Type": TYPES[extname(file)] ?? "text/html; charset=utf-8",
          "Referrer-Policy": "no-referrer",
        });
        outgoing.end(body);
      },
      () => outgoing.writeHead(404).end(),
    );
});
await new Promise<void>((resolve) => web.listen(webPort, "127.0.0.1", resolve));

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
    body: JSON.stringify({ provider: "github", callbackURL: "sigo://auth" }),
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
  SIGO_STATE_DIR: stateDir,
  SIGO_SERVICE_ORIGIN: front,
};
delete env.SIGO_RELAY_ORIGIN;
/** Web 入口：独立托管的工作台，带上服务地址。 */
function webEntry() {
  const entry = new URL("/", webOrigin);
  entry.searchParams.set("service", front);
  return entry.href;
}
if (process.env.MOBILE_SITE_COMPUTER === "none") {
  console.log(`READY service=${front} web=${webEntry()} computer=none`);
} else {
  await linkComputer();
}

/** `sigo login` 挂到替身账号并启动 Companion，「我的电脑」里出现一台在线的电脑。 */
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
  if (result.code !== 0) throw new Error(`sigo login failed:\n${result.output}`);

  const companion = runCompanion({ ...env, HC_SOCKET: coreSocket, SIGO_PORT: "0" });
  await companion.origin;
  console.log(`READY service=${front} web=${webEntry()} companion=${await companion.origin}`);
  stopCompanion = () => companion.stop();
  // 基准脚本经父子进程 IPC 获取替身账号会话，避免把会话写进日志。
  if (process.env.MOBILE_SITE_BENCHMARK === "1") {
    if (!process.send) throw new Error("基准模式需要父进程 IPC。");
    process.send({ service: front, webOrigin, origin: await companion.origin, bearer });
    return;
  }
  if (process.env.MOBILE_SITE_SECOND_COMPUTER) await linkSecondComputer(bearer);
  await printAddPhoneLink(bearer);
  process.on("SIGUSR2", () => void printAddPhoneLink(bearer));
}

/** 第二台电脑：用指定名字登记到同一账号，起它自己的 Companion；USR1 停掉或重启它（验离线与恢复）。 */
async function linkSecondComputer(bearer: string) {
  const name = required("MOBILE_SITE_SECOND_COMPUTER");
  const secondEnv: NodeJS.ProcessEnv = {
    ...env,
    HC_SOCKET: required("MOBILE_SITE_SECOND_CORE"),
    SIGO_STATE_DIR: required("MOBILE_SITE_SECOND_STATE"),
    SIGO_PORT: "0",
  };
  const authorization = { Authorization: `Bearer ${bearer}` };
  let showCode: (code: string) => void = () => undefined;
  const userCode = new Promise<string>((resolve) => (showCode = resolve));
  const login = loginEnvironment({
    service: new URL(front),
    stateDirectory: required("MOBILE_SITE_SECOND_STATE"),
    name,
    onCode: (code) => showCode(code.user_code),
  });
  // 与第一台一样：替身账号在「网页」上确认短码。空闲连接可能已被代理关掉，失败时换新连接重试一次。
  const approve = async (code: string) => {
    await fetch(`${front}/api/auth/device?user_code=${code}`, { headers: authorization });
    const approved = await fetch(`${front}/api/auth/device/approve`, {
      method: "POST",
      headers: { ...authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ userCode: code }),
    });
    if (!approved.ok) throw new Error(`Device approval failed: ${approved.status}`);
  };
  const code = await userCode;
  await approve(code).catch(() => approve(code));
  const outcome = await login;
  if (outcome.kind !== "linked") throw new Error(`Second computer login failed: ${outcome.kind}`);
  let second: ReturnType<typeof runCompanion> | undefined;
  async function start() {
    second = runCompanion(secondEnv);
    console.log(`SECOND started ${name} companion=${await second.origin}`);
  }
  await start();
  const stopFirst = stopCompanion;
  stopCompanion = async () => {
    await second?.stop();
    await stopFirst();
  };
  process.on("SIGUSR1", () => {
    if (second) {
      const stopping = second;
      second = undefined;
      void stopping.stop().then(() => console.log(`SECOND stopped ${name}`));
    } else void start();
  });
}

/** 桌面「添加手机」二维码的同款内容：本机签 ticket，替身账号签一次性登录交接。 */
async function printAddPhoneLink(bearer: string) {
  const authorization = { Authorization: `Bearer ${bearer}` };
  const listed = (await (
    await fetch(`${front}/v1/account/environments`, { headers: authorization })
  ).json()) as { environments: { id: string; name: string; publicKey: string }[] };
  const [computer] = listed.environments;
  if (!computer) throw new Error("Missing linked computer.");
  const login = (await (
    await fetch(`${front}/api/auth/add-device-login/issue`, {
      method: "POST",
      headers: { ...authorization, "Content-Type": "application/json" },
      body: "{}",
    })
  ).json()) as { token: string };
  const access = new Access(stateDir);
  const { ticket } = access.issueTicket();
  access.close();
  const link = addDeviceLink({
    service: front,
    environmentId: computer.id,
    fingerprint: createHash("sha256")
      .update(Buffer.from(computer.publicKey, "base64url"))
      .digest("base64url"),
    ticket,
    login: login.token,
    account: "Ada Lovelace",
    provider: "github",
    computer: computer.name.slice(0, 64),
    computers: listed.environments.length,
  });
  console.log(`ADD_PHONE ${link}`);
}

async function stop() {
  await stopCompanion();
  proxy.close();
  web.close();
  await service.dispose();
  process.exit(0);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
