import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, test } from "vitest";

// `sigo start` must exit promptly on SIGTERM: even if the Relay connection close handshake gets no response,
// the process must not hang waiting for it. The Relay stub accepts the WebSocket upgrade without sending a
// challenge or close frame, simulating an unresponsive Relay under load.

const main = fileURLToPath(new URL("../src/main.ts", import.meta.url));
let root: string | undefined;
let relay: Server | undefined;
const relaySockets = new Set<Socket>();
let child: ChildProcess | undefined;

/** Relay stub that accepts the upgrade and stays silent afterward; `connected` resolves when the first upgrade finishes. */
async function silentRelay() {
  let upgraded: () => void = () => {};
  const connected = new Promise<void>((resolve) => {
    upgraded = resolve;
  });
  const server = createServer((_request, response) => response.writeHead(404).end());
  server.on("upgrade", (request, socket: Socket) => {
    relaySockets.add(socket);
    socket.once("close", () => relaySockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const accept = createHash("sha1")
      .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    socket.write(
      [
        "HTTP/1.1 101 Switching Protocols",
        "Upgrade: websocket",
        "Connection: Upgrade",
        `Sec-WebSocket-Accept: ${accept}`,
        `Sec-WebSocket-Protocol: ${request.headers["sec-websocket-protocol"]?.split(",")[0]?.trim()}`,
        "",
        "",
      ].join("\r\n"),
    );
    upgraded();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  relay = server;
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing relay listener.");
  return { origin: `http://127.0.0.1:${address.port}`, connected };
}

afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }
  child = undefined;
  if (relay) {
    for (const socket of relaySockets) socket.destroy();
    const closed = once(relay, "close");
    relay.close();
    await closed;
    relay = undefined;
  }
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

test("中继不回应关闭握手时 sigo start 收到 SIGTERM 仍及时退出", async () => {
  root = mkdtempSync(join(tmpdir(), "sigo-cli-stop-"));
  const { origin, connected } = await silentRelay();
  const started = spawn(process.execPath, [main, "start"], {
    env: {
      ...process.env,
      SIGO_STATE_DIR: join(root, "state"),
      SIGO_RELAY_ORIGIN: origin,
      HC_SOCKET: join(root, "missing-core.sock"),
      XDG_RUNTIME_DIR: root,
      XDG_STATE_HOME: root,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child = started;
  let output = "";
  started.stdout?.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  started.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    output += chunk;
  });
  await connected;
  await expect.poll(() => output, { timeout: 10_000 }).toMatch(/Listening at /);

  const exited = once(started, "exit");
  const stopping = performance.now();
  started.kill("SIGTERM");
  const timedOut = new Promise<"timed out">((resolve) => {
    setTimeout(() => resolve("timed out"), 5_000).unref();
  });
  expect(await Promise.race([exited.then(() => "exited" as const), timedOut])).toBe("exited");
  expect(performance.now() - stopping).toBeLessThan(5_000);
  expect(started.exitCode).toBe(0);
});
