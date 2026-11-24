import { createServer } from "node:http";
import { homedir, hostname } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

import { Access } from "@herdbeat/access/server";
import { formatUserCode } from "@herdbeat/accounts/contract";
import {
  CoreSessions,
  loadAccountLink,
  loadEnvironmentId,
  loadRelayIdentity,
  loginEnvironment,
  runRelayConnector,
  type LoginOutcome,
} from "@herdbeat/environment/server";
import { Notifications } from "@herdbeat/notifications/server";
import { readRelayOrigin } from "@herdbeat/relay/contract";
import { readInbox, TerminalControl } from "@herdbeat/terminals/server";
import sirv from "sirv";

import { handleApi } from "./http.ts";

const stateDirectory = process.env.HERDBEAT_STATE_DIR || join(homedir(), ".herdbeat");
function relayLinkSettings() {
  const relay = readRelayOrigin(process.env.HERDBEAT_RELAY_ORIGIN);
  const web = readRelayOrigin(process.env.HERDBEAT_WEB_ORIGIN);
  if (!relay || !web || relay.origin === web.origin)
    throw new Error("Set distinct HERDBEAT_RELAY_ORIGIN and HERDBEAT_WEB_ORIGIN origins.");
  return { relay, web };
}

/**
 * 中继地址：显式的 HERDBEAT_RELAY_ORIGIN 优先，否则用 `herdbeat login` 挂上的服务（中继与账号服务同一个 Worker）。
 * 都没有时不连中继，只在本机提供服务。
 */
function relayOrigin(): URL | undefined {
  const configured = process.env.HERDBEAT_RELAY_ORIGIN;
  if (configured) {
    const relay = readRelayOrigin(configured);
    if (!relay)
      throw new Error("HERDBEAT_RELAY_ORIGIN must be an HTTPS origin or http://127.0.0.1.");
    return relay;
  }
  const link = loadAccountLink(stateDirectory);
  return link && readRelayOrigin(link.service);
}

/** `herdbeat login` 的结果文案；成功返回 0，其余都让进程以 1 退出。 */
function reportLogin(outcome: LoginOutcome): number {
  switch (outcome.kind) {
    case "linked":
      console.log(`这台电脑已挂到账号 ${outcome.account.name}（${outcome.account.email}）。`);
      return 0;
    case "denied":
      console.error("登录已被拒绝，这台电脑没有挂到账号。");
      return 1;
    case "expired":
      console.error("短码已过期，请重新运行 herdbeat login。");
      return 1;
    case "quota_reached":
      console.error(
        `账号 ${outcome.account.name} 的电脑已达上限（${outcome.quota} / ${outcome.quota} 台），这台电脑没有挂上。` +
          "手机和浏览器不占名额。",
      );
      return 1;
    case "environment_taken":
      console.error("这台电脑已经挂在另一个账号上，没有改挂到 " + outcome.account.name + "。");
      return 1;
  }
}

const command = process.argv[2];
if (command === "login") {
  const service = readRelayOrigin(process.env.HERDBEAT_SERVICE_ORIGIN);
  if (!service) throw new Error("Set HERDBEAT_SERVICE_ORIGIN to the Herdbeat service origin.");
  const outcome = await loginEnvironment({
    service,
    stateDirectory,
    name: hostname().slice(0, 64) || "Herdbeat",
    onCode(code) {
      console.log(`在手机或浏览器上打开下面的地址，核对短码 ${formatUserCode(code.user_code)}：`);
      console.log(code.verification_uri_complete);
      console.log(`等待确认…（${Math.round(code.expires_in / 60)} 分钟内有效）`);
    },
  });
  process.exitCode = reportLogin(outcome);
} else if (command === "invite") {
  const access = new Access(stateDirectory);
  try {
    console.log(access.createInvitation());
  } finally {
    access.close();
  }
} else if (command === "relay-link") {
  const { relay, web } = relayLinkSettings();
  const access = new Access(stateDirectory);
  try {
    const id = loadEnvironmentId(stateDirectory);
    const identity = await loadRelayIdentity(stateDirectory);
    web.searchParams.set("relay", relay.origin);
    web.searchParams.set("remote", id);
    web.hash = "pin=" + identity.publicKey;
    console.log(web.href);
  } finally {
    access.close();
  }
} else if (command === undefined) {
  const socketPath = process.env.HC_SOCKET;
  if (!socketPath || !isAbsolute(socketPath))
    throw new Error("Set HC_SOCKET to the absolute path of an existing core socket.");

  const additionalSockets: unknown = JSON.parse(process.env.HERDBEAT_CORE_SOCKETS || "[]");
  if (
    !Array.isArray(additionalSockets) ||
    !additionalSockets.every((path): path is string => typeof path === "string" && isAbsolute(path))
  )
    throw new Error("HERDBEAT_CORE_SOCKETS must be a JSON array of absolute socket paths.");
  const coreSessions = new CoreSessions([socketPath, ...additionalSockets]);

  const port = Number(process.env.HERDBEAT_PORT ?? 8787);
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new Error("Invalid HERDBEAT_PORT.");
  const configuredOrigin = process.env.HERDBEAT_ORIGIN;
  const loopbackOrigin = new URL(`http://127.0.0.1:${port}`);
  let origin = configuredOrigin ? new URL(configuredOrigin) : loopbackOrigin;
  if (
    (origin.protocol !== "https:" && origin.origin !== loopbackOrigin.origin) ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  ) {
    throw new Error("HERDBEAT_ORIGIN must be an HTTPS origin or the loopback listener origin.");
  }

  const assets = dirname(fileURLToPath(import.meta.resolve("@herdbeat/web/assets")));
  const serveAssets = sirv(assets, { etag: true });
  const access = new Access(stateDirectory);
  const environmentId = loadEnvironmentId(stateDirectory);
  const notifications = new Notifications(
    stateDirectory,
    process.env.HERDBEAT_EXPO_PUSH_ORIGIN,
    process.env.HERDBEAT_EXPO_ACCESS_TOKEN,
  );
  const terminalControl = new TerminalControl(coreSessions, environmentId);
  const pendingApi = new Set<Promise<void>>();
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 5_000 },
    (request, response) => {
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      );
      if (request.headers.host !== origin.host) {
        response.writeHead(421).end();
        return;
      }
      if (request.url?.startsWith("/api/")) {
        const handled = handleApi(request, response, {
          access,
          notifications,
          coreSessions,
          terminalControl,
          environmentId,
          origin,
        }).catch((error: unknown) => {
          console.error(error);
          if (!response.headersSent) response.writeHead(500);
          response.end();
        });
        pendingApi.add(handled);
        void handled.then(() => pendingApi.delete(handled));
        return;
      }
      if (request.method === "GET" || request.method === "HEAD") {
        serveAssets(request, response, () => {
          response.writeHead(404).end();
        });
        return;
      }
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
    },
  );
  const shutdown = new AbortController();
  const notifying = notifications.run(
    (signal) => readInbox(coreSessions, environmentId, signal),
    () => access.trustedDeviceIds(),
    shutdown.signal,
  );
  server.listen(port, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing TCP listener.");
    if (!configuredOrigin) origin = new URL(`http://127.0.0.1:${address.port}`);
    console.log(`Listening at ${origin.origin}`);
    const relay = relayOrigin();
    if (relay) void startRelay(relay, address.port).catch((error: unknown) => console.error(error));
  });
  async function startRelay(relay: URL, localPort: number) {
    const identity = await loadRelayIdentity(stateDirectory);
    await runRelayConnector(
      {
        relay,
        environmentId,
        identity,
        local: { port: localPort, origin },
      },
      shutdown.signal,
    );
  }
  server.once("close", () => {
    // 套接字关闭后，已开始的 API 仍可能需要检查访问会话。
    void Promise.allSettled([...pendingApi, notifying]).then(() => {
      notifications.close();
      access.close();
    });
  });
  function stop() {
    shutdown.abort();
    server.close();
    server.closeAllConnections();
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
} else {
  throw new Error("Usage: herdbeat [login|invite|relay-link]");
}
