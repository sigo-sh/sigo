import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Access } from "@herdbeat/access/server";
import {
  CoreSessions,
  loadEnvironmentId,
  loadRelayIdentity,
  runRelayConnector,
} from "@herdbeat/environment/server";
import { isAccountKey, readRelayOrigin } from "@herdbeat/relay/contract";
import { Notifications } from "@herdbeat/notifications/server";
import { readInbox, TerminalControl } from "@herdbeat/terminals/server";
import sirv from "sirv";
import { handleApi } from "./http.js";

const stateDirectory =
  process.env.HERDBEAT_STATE_DIR || join(homedir(), ".herdbeat");
function relaySettings() {
  const relay = readRelayOrigin(process.env.HERDBEAT_RELAY_ORIGIN);
  const web = readRelayOrigin(process.env.HERDBEAT_WEB_ORIGIN);
  const connectorKey = process.env.HERDBEAT_RELAY_CONNECTOR_KEY;
  if (
    !relay ||
    !web ||
    relay.origin === web.origin ||
    !isAccountKey(connectorKey)
  )
    throw new Error(
      "Set distinct HERDBEAT_RELAY_ORIGIN and HERDBEAT_WEB_ORIGIN origins, and HERDBEAT_RELAY_CONNECTOR_KEY.",
    );
  return { relay, web, connectorKey };
}

const command = process.argv[2];
if (command === "invite") {
  const access = new Access(stateDirectory);
  try {
    console.log(access.createInvitation());
  } finally {
    access.close();
  }
} else if (command === "relay-link") {
  const { relay, web } = relaySettings();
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
    throw new Error(
      "Set HC_SOCKET to the absolute path of an existing core socket.",
    );

  const additionalSockets: unknown = JSON.parse(
    process.env.HERDBEAT_CORE_SOCKETS || "[]",
  );
  if (
    !Array.isArray(additionalSockets) ||
    !additionalSockets.every(
      (path): path is string => typeof path === "string" && isAbsolute(path),
    )
  )
    throw new Error(
      "HERDBEAT_CORE_SOCKETS must be a JSON array of absolute socket paths.",
    );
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
    throw new Error(
      "HERDBEAT_ORIGIN must be an HTTPS origin or the loopback listener origin.",
    );
  }

  const assets = dirname(
    fileURLToPath(import.meta.resolve("@herdbeat/web/assets")),
  );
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
    if (!address || typeof address === "string")
      throw new Error("Missing TCP listener.");
    if (!configuredOrigin) origin = new URL(`http://127.0.0.1:${address.port}`);
    console.log(`Listening at ${origin.origin}`);
    if (process.env.HERDBEAT_RELAY_ORIGIN) {
      void startRelay(address.port).catch((error: unknown) =>
        console.error(error),
      );
    }
  });
  async function startRelay(localPort: number) {
    const { relay, connectorKey } = relaySettings();
    const identity = await loadRelayIdentity(stateDirectory);
    await runRelayConnector(
      {
        relay,
        connectorKey,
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
  throw new Error("Usage: herdbeat [invite|relay-link]");
}
