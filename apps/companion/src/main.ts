import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Access } from "@herdbeat/access/server";
import { CoreSessions, loadEnvironmentId } from "@herdbeat/environment/server";
import { TerminalControl } from "@herdbeat/terminals/server";
import sirv from "sirv";
import { handleApi } from "./http.js";

const stateDirectory =
  process.env.HERDBEAT_STATE_DIR || join(homedir(), ".herdbeat");
const command = process.argv[2];
if (command === "invite") {
  const access = new Access(stateDirectory);
  try {
    console.log(access.createInvitation());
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
  const terminalControl = new TerminalControl(coreSessions, environmentId);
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
        void handleApi(request, response, {
          access,
          coreSessions,
          terminalControl,
          environmentId,
          origin,
        }).catch((error: unknown) => {
          console.error(error);
          if (!response.headersSent) response.writeHead(500);
          response.end();
        });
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
  server.listen(port, "127.0.0.1", () => {
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing TCP listener.");
    if (!configuredOrigin) origin = new URL(`http://127.0.0.1:${address.port}`);
    console.log(`Listening at ${origin.origin}`);
  });
  server.once("close", () => access.close());
  function stop() {
    server.close();
    server.closeAllConnections();
  }
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
} else {
  throw new Error("Usage: herdbeat [invite]");
}
