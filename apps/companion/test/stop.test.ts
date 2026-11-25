import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { proofMessage, type ProofPurpose } from "@sigo/access/contract";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { startCompanion, type Companion } from "../src/daemon.ts";

// 停止时不等 core 回复：进行中的请求卡在 core 上（doc.get 永远不回），stop() 也要及时返回。
// 经 startCompanion 公开入口，用本机所有者签出的 ticket 让测试设备拿到 AccessSession，再发起布局读取。

let root: string;
let core: Server | undefined;
const coreSockets = new Set<Socket>();
let companion: Companion | undefined;

/** 回 hello 与 terminal.list，收到 doc.get 只记下、永远不回。 */
async function silentDocumentCore(socketPath: string) {
  let documentRequested: () => void = () => {};
  const requested = new Promise<void>((resolve) => {
    documentRequested = resolve;
  });
  const server = createServer((socket) => {
    coreSockets.add(socket);
    socket.once("close", () => coreSockets.delete(socket));
    socket.on("error", () => socket.destroy());
    let pending = "";
    socket.setEncoding("utf8").on("data", (chunk: string) => {
      pending += chunk;
      let newline = pending.indexOf("\n");
      while (newline >= 0) {
        const { id, method } = JSON.parse(pending.slice(0, newline)) as {
          id: number;
          method: string;
        };
        pending = pending.slice(newline + 1);
        newline = pending.indexOf("\n");
        if (method === "doc.get") {
          documentRequested();
          continue;
        }
        const result =
          method === "hello"
            ? { core: { id: "silent-core" }, generation: 1, framed: false }
            : { terminals: [] };
        socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
      }
    });
  });
  server.listen(socketPath);
  await once(server, "listening");
  core = server;
  return { requested };
}

async function createDevice() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const key = { kty: "EC", crv: "P-256", x: jwk.x ?? "", y: jwk.y ?? "" };
  return {
    key,
    async prove(purpose: ProofPurpose, challenge: string) {
      const signature = await crypto.subtle.sign(
        { name: "ECDSA", hash: "SHA-256" },
        keys.privateKey,
        new TextEncoder().encode(proofMessage(purpose, challenge)),
      );
      return { challenge, key, signature: Buffer.from(signature).toString("base64url") };
    },
  };
}

/** 本机 API 客户端：带上 Origin，记住环境下发的 AccessSession cookie。 */
function localClient(port: number) {
  const origin = `http://127.0.0.1:${port}`;
  let cookie: string | undefined;
  return async function post(path: string, body: object) {
    const response = await fetch(new URL(path, origin), {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(cookie && { Cookie: cookie }),
      },
      body: JSON.stringify(body),
    });
    const set = response.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return { status: response.status, body: await response.json() };
  };
}

function challengeOf(body: unknown) {
  if (typeof body === "object" && body && "challenge" in body && typeof body.challenge === "string")
    return body.challenge;
  throw new Error("Missing challenge.");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sigo-stop-"));
  vi.stubEnv("XDG_RUNTIME_DIR", root);
  vi.stubEnv("XDG_STATE_HOME", root);
  vi.stubEnv("HC_SESSION", undefined);
});

afterEach(async () => {
  await companion?.stop();
  companion = undefined;
  if (core) {
    const closed = once(core, "close");
    for (const socket of coreSockets) socket.destroy();
    core.close();
    await closed;
    core = undefined;
  }
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

test("core 不回复时 stop() 中止进行中的请求并及时返回", async () => {
  const socket = join(root, "core.sock");
  const { requested: documentRequested } = await silentDocumentCore(socket);
  vi.stubEnv("HC_SOCKET", socket);
  const result = await startCompanion({
    host: "cli",
    stateDirectory: join(root, "state"),
    port: 0,
  });
  if (result.kind !== "started") throw new Error("Companion already running.");
  companion = result.companion;

  const post = localClient(companion.port);
  const device = await createDevice();
  const { ticket } = await companion.tickets.issue();
  const ticketChallenge = challengeOf((await post("/api/challenge", { purpose: "ticket" })).body);
  const redeemed = await post("/api/ticket", {
    ...(await device.prove("ticket", ticketChallenge)),
    ticket,
  });
  expect(redeemed.status).toBe(200);
  const readChallenge = challengeOf(
    (await post("/api/challenge", { purpose: "layout-read" })).body,
  );
  const layout = post("/api/layout", {
    ...(await device.prove("layout-read", readChallenge)),
    coreId: "silent-core",
  }).catch(() => undefined);
  await documentRequested;

  const started = performance.now();
  await companion.stop();
  companion = undefined;
  // core RPC 自带 3 秒超时；停止必须明显早于它，而不是等请求超时。
  expect(performance.now() - started).toBeLessThan(1_000);
  await layout;
});
