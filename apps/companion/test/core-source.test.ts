import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { listCoreCandidates, loadCoreSelection, saveCoreSelection } from "@sigo/environment/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { startCompanion, type Companion } from "../src/daemon.ts";

// core 来源：显式 HC_SOCKET → 状态目录里保存的选择 → 本机扫描。经 startCompanion 公开入口核对，
// core 用只回 hello 与 terminal.list 的协议替身，扫描目录指向临时 XDG_RUNTIME_DIR。

let root: string;
const servers: Server[] = [];
const companions: Companion[] = [];

/** 只认 hello 与 terminal.list 的 core 替身；coreId 由测试给定，便于区分是哪个 core。 */
async function fakeCore(socketPath: string, coreId: string) {
  const server = createServer((socket) => {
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
        const result =
          method === "hello"
            ? { core: { id: coreId }, generation: 1, framed: false }
            : { terminals: [{ address: "t1", name: coreId, state: "live" }] };
        socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
        newline = pending.indexOf("\n");
      }
    });
  });
  server.listen(socketPath);
  await once(server, "listening");
  servers.push(server);
}

async function start(stateDirectory: string) {
  const result = await startCompanion({ host: "cli", stateDirectory, port: 0 });
  if (result.kind !== "started") throw new Error(`Companion already running: ${result.holder.pid}`);
  companions.push(result.companion);
  return result.companion;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "sigo-core-"));
  mkdirSync(join(root, "herdr-core"), { mode: 0o700 });
  vi.stubEnv("XDG_RUNTIME_DIR", root);
  vi.stubEnv("XDG_STATE_HOME", root);
  vi.stubEnv("HC_SOCKET", undefined);
  vi.stubEnv("HC_SESSION", undefined);
});

afterEach(async () => {
  await Promise.all(companions.splice(0).map((companion) => companion.stop()));
  await Promise.all(
    servers.splice(0).map(async (server) => {
      const closed = once(server, "close");
      server.close();
      await closed;
    }),
  );
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

test("保存的选择优先于本机扫描", async () => {
  await fakeCore(join(root, "herdr-core", "scanned.sock"), "scanned-core");
  const chosen = join(root, "chosen.sock");
  await fakeCore(chosen, "chosen-core");
  const state = join(root, "state");
  saveCoreSelection(state, chosen);

  const companion = await start(state);

  expect(await companion.core()).toEqual({
    source: { kind: "selected", sockets: [chosen] },
    state: "reachable",
    coreIds: ["chosen-core"],
  });
});

test("HC_SOCKET 优先于保存的选择", async () => {
  const chosen = join(root, "chosen.sock");
  await fakeCore(chosen, "chosen-core");
  const explicit = join(root, "explicit.sock");
  await fakeCore(explicit, "explicit-core");
  const state = join(root, "state");
  saveCoreSelection(state, chosen);
  vi.stubEnv("HC_SOCKET", explicit);

  const companion = await start(state);

  expect(await companion.core()).toEqual({
    source: { kind: "explicit", sockets: [explicit] },
    state: "reachable",
    coreIds: ["explicit-core"],
  });
});

test("保存的 core 不在时报告不可达，不回退到扫描", async () => {
  await fakeCore(join(root, "herdr-core", "scanned.sock"), "scanned-core");
  const missing = join(root, "gone.sock");
  const state = join(root, "state");
  saveCoreSelection(state, missing);

  const companion = await start(state);

  expect(await companion.core()).toEqual({
    source: { kind: "selected", sockets: [missing] },
    state: "unreachable",
  });
});

test("没选过 core 时用本机扫描", async () => {
  const scanned = join(root, "herdr-core", "scanned.sock");
  await fakeCore(scanned, "scanned-core");

  const companion = await start(join(root, "state"));

  expect(await companion.core()).toEqual({
    source: { kind: "scanned", sockets: [scanned] },
    state: "reachable",
    coreIds: ["scanned-core"],
  });
});

test("保存选择时拒绝相对路径", () => {
  expect(() => saveCoreSelection(join(root, "state"), "relative.sock")).toThrow(/absolute/);
});

test("保存的选择被改坏时按非法记录拒绝，不当作没选过", () => {
  const state = join(root, "state");
  saveCoreSelection(state, join(root, "chosen.sock"));
  const database = new DatabaseSync(join(state, "environment.sqlite"));
  database.prepare("UPDATE core_selection SET socket = ?").run(42);
  database.close();

  expect(() => loadCoreSelection(state)).toThrow(/socket path/);
});

test("给出已扫描的 socket 时只探测这些，不再扫描本机", async () => {
  await fakeCore(join(root, "herdr-core", "other.sock"), "other-core");
  const given = join(root, "given.sock");
  await fakeCore(given, "given-core");

  expect(await listCoreCandidates({ scanned: [given] })).toEqual([
    { socket: given, state: "reachable", coreId: "given-core", terminals: 1 },
  ]);
});
