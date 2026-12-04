import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { issueLocalOwnerToken, readLocalCredential } from "@sigo/access/server";
import {
  CORE_LOG_PATH,
  CORE_POWER_PATH,
  coreLogSchema,
  corePowerReplySchema,
} from "@sigo/environment/contract";
import { encodeFrame, FRAME_KIND } from "@sigo/hc-rpc";
import { terminalDirectorySchema } from "@sigo/terminals/contract";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { startCompanion, type Companion } from "../src/daemon.ts";

// SIGO-257: Verify real local core disconnect recovery, sleep/wake re-verification, identity checks, and structured diagnostic logs across Companion's public HTTP boundary.

let root: string;
let companion: Companion | undefined;
let server: Server | undefined;
const sockets = new Set<Socket>();

interface FakeRecoveryCore {
  readonly socketPath: string;
  setCoreId(id: string): void;
  setFrozen(frozen: boolean): void;
  setTerminals(terminals: { address: string; name: string; state: "live" | "finished" }[]): void;
  closeAllConnections(): void;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

async function startFakeRecoveryCore(
  socketPath: string,
  initialCoreId = "core-comp-1",
): Promise<FakeRecoveryCore> {
  let coreId = initialCoreId;
  let frozen = false;
  let terminals: { address: string; name: string; state: "live" | "finished" }[] = [
    { address: "t1", name: "shell", state: "live" },
  ];

  const listen = async () => {
    rmSync(socketPath, { force: true });
    const next = createServer((socket) => {
      sockets.add(socket);
      socket.on("error", () => socket.destroy());
      socket.once("close", () => sockets.delete(socket));

      let framed = false;
      let pending: Buffer = Buffer.alloc(0);
      const writeMessage = (payload: object) => {
        if (socket.destroyed) return;
        const json = Buffer.from(JSON.stringify(payload));
        if (framed) socket.write(encodeFrame(0, FRAME_KIND.DATA, json));
        else socket.write(Buffer.concat([json, Buffer.from("\n")]));
      };

      socket.on("data", (chunk: Buffer) => {
        pending = Buffer.concat([pending, chunk]);
        while (pending.length > 0) {
          let payload: Buffer;
          if (framed) {
            if (pending.length < 9) return;
            const length = pending.readUInt32LE(5);
            if (pending.length < 9 + length) return;
            payload = pending.subarray(9, 9 + length);
            pending = pending.subarray(9 + length);
          } else {
            const newline = pending.indexOf(10);
            if (newline < 0) return;
            payload = pending.subarray(0, newline);
            pending = pending.subarray(newline + 1);
          }
          if (frozen) continue;
          const req = JSON.parse(payload.toString()) as {
            id: number;
            method: string;
            params?: Record<string, unknown>;
          };
          if (req.method === "hello") {
            const useFramed = req.params?.["framed"] === true;
            writeMessage({
              jsonrpc: "2.0",
              id: req.id,
              result: { generation: 1, framed: useFramed, core: { id: coreId, name: "comp-core" } },
            });
            framed = useFramed;
            continue;
          }
          if (req.method === "terminal.list") {
            writeMessage({ jsonrpc: "2.0", id: req.id, result: { terminals: [...terminals] } });
            continue;
          }
          if (req.method === "events.subscribe") {
            writeMessage({
              jsonrpc: "2.0",
              id: req.id,
              result: { channel: null, seq: 1, terminals: [...terminals] },
            });
            continue;
          }
          writeMessage({ jsonrpc: "2.0", id: req.id, result: {} });
        }
      });
    });
    next.listen(socketPath);
    await once(next, "listening");
    server = next;
  };

  const stop = async () => {
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    if (server) {
      const target = server;
      server = undefined;
      const closed = once(target, "close");
      target.close();
      await closed;
    }
  };

  await listen();

  return {
    socketPath,
    setCoreId(next) {
      coreId = next;
    },
    setFrozen(next) {
      frozen = next;
    },
    setTerminals(next) {
      terminals = next;
    },
    closeAllConnections() {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
    },
    async restart() {
      await stop();
      await listen();
    },
    stop,
  };
}

async function ownerApi(stateDirectory: string, started: Companion) {
  const origin = `http://127.0.0.1:${started.port}`;
  const credential = readLocalCredential(stateDirectory);
  if (!credential) throw new Error("没有本机凭据。");
  const redeemed = await fetch(new URL("/api/local/session", origin), {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ token: issueLocalOwnerToken(credential) }),
  });
  const cookie = redeemed.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  return async (path: string, body: object = {}) => {
    const response = await fetch(new URL(path, origin), {
      method: "POST",
      headers: { Origin: origin, "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
}

/**
 * 反复调用 `read` 直到 `done` 成立，返回那一次的结果。不设自己的时限：条件成立就返回，状态始终不到时由
 * 用例时限兜底失败。
 */
async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

beforeEach(() => {
  root = mkdtempSync("/tmp/sigo-comp-recovery-");
  vi.stubEnv("XDG_RUNTIME_DIR", root);
  vi.stubEnv("XDG_STATE_HOME", root);
  vi.stubEnv("HC_SESSION", undefined);
  vi.stubEnv("SIGO_CORE_IDLE_HEARTBEAT_MS", "90");
  vi.stubEnv("SIGO_CORE_PROBE_TIMEOUT_MS", "120");
  vi.stubEnv("SIGO_CORE_RECONNECT_BASE_MS", "50");
  vi.stubEnv("SIGO_CORE_RECONNECT_MAX_MS", "160");
});

afterEach(async () => {
  await companion?.stop();
  companion = undefined;
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  if (server) {
    const target = server;
    server = undefined;
    const closed = once(target, "close");
    target.close();
    await closed;
  }
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

test("POST /api/core/power 支持休眠暂停不计失败与唤醒立即复核，并校验参数", async () => {
  // 探活超时用产品默认值（不像其他用例缩到 120 ms）：本例不靠探活超时推进，缩短的超时只会在负载下把
  // 假 core 的正常回复判成超时、提前误报失联。心跳间隔仍是 90 ms，休眠前心跳照常在跑。
  // 心跳若没在休眠时暂停，冻住期间发出的探活被吞掉，唤醒复核会共用这一轮挂起的探活、超时后重连推进代次，
  // 下面的代次断言变红。
  vi.stubEnv("SIGO_CORE_PROBE_TIMEOUT_MS", undefined);
  const socketPath = join(root, "core.sock");
  const core = await startFakeRecoveryCore(socketPath, "core-power-comp");
  vi.stubEnv("HC_SOCKET", socketPath);
  const state = join(root, "state");
  const started = await startCompanion({ host: "desktop", stateDirectory: state, port: 0 });
  if (started.kind !== "started") throw new Error("Companion already running.");
  companion = started.companion;
  const api = await ownerApi(state, companion);

  // Invalid parameters return 400.
  const invalid = await api(CORE_POWER_PATH, { event: "reboot", at: Date.now() });
  expect(invalid).toEqual({ status: 400, body: { error: "invalid_request" } });

  // Establish connection.
  const first = await api("/api/terminals");
  expect(first.status).toBe(200);
  const initialGen = terminalDirectorySchema.parse(first.body).coreStatus?.generation ?? 0;
  expect(initialGen).toBeGreaterThanOrEqual(1);

  // After reporting suspend, do not mark core unreachable even if frozen across multiple heartbeat rounds.
  const suspended = await api(CORE_POWER_PATH, { event: "suspend", at: Date.now() });
  expect(suspended.status).toBe(200);
  expect(corePowerReplySchema.parse(suspended.body)).toEqual({ ok: true, state: "suspended" });
  core.setFrozen(true);
  await new Promise((resolve) => setTimeout(resolve, 260));

  // Inspect only entries after power_suspend: slice by log order, not wall clock.
  const log = coreLogSchema.parse((await api(CORE_LOG_PATH)).body).entries;
  const suspendedAt = log.findIndex((entry) => entry.code === "power_suspend");
  expect(suspendedAt).toBeGreaterThanOrEqual(0);
  expect(log.slice(suspendedAt).filter((entry) => entry.kind === "unreachable")).toEqual([]);

  // Unfreeze before wake: resume proactively re-verifies immediately and preserves the same generation.
  core.setFrozen(false);
  const resumed = await api(CORE_POWER_PATH, { event: "resume", at: Date.now() });
  expect(resumed.status).toBe(200);
  expect(corePowerReplySchema.parse(resumed.body)).toEqual({ ok: true, state: "probing" });

  const afterResume = await api("/api/terminals");
  expect(afterResume.status).toBe(200);
  expect(terminalDirectorySchema.parse(afterResume.body).coreStatus?.generation).toBe(initialGen);
});

test("core 关闭与重启后自动恢复推进代次，连接日志结构化记录阶段与结果", async () => {
  const socketPath = join(root, "core-restart.sock");
  const core = await startFakeRecoveryCore(socketPath, "core-restart-comp");
  vi.stubEnv("HC_SOCKET", socketPath);
  const state = join(root, "state");
  const started = await startCompanion({ host: "desktop", stateDirectory: state, port: 0 });
  if (started.kind !== "started") throw new Error("Companion already running.");
  companion = started.companion;
  const api = await ownerApi(state, companion);

  const first = await api("/api/terminals");
  expect(first.status).toBe(200);
  const firstDir = terminalDirectorySchema.parse(first.body);
  const gen1 = firstDir.coreStatus?.generation ?? 0;

  // Stop core to simulate connection close: wait until Companion reports unavailable (condition-based, not fixed delay).
  await core.stop();
  const lost = await until(
    () => api("/api/terminals"),
    (reply) => reply.status === 503,
  );
  expect(lost).toEqual({ status: 503, body: { error: "core_unavailable" } });

  // Restart core with the same identity; automatically reconnect with backoff and recover.
  core.setTerminals([
    { address: "t1", name: "shell", state: "live" },
    { address: "t2", name: "restarted", state: "live" },
  ]);
  await core.restart();

  // 退避重连恢复后目录回来（按状态等：负载下退避定时器晚到也只是多等几轮）。
  const back = await until(
    () => api("/api/terminals"),
    (reply) => reply.status === 200,
  );
  const backDir = terminalDirectorySchema.parse(back.body);
  expect(backDir.coreStatus?.generation).toBeGreaterThan(gen1);
  expect(backDir.cores[0]?.terminals).toHaveLength(2);

  const logs = coreLogSchema.parse((await api(CORE_LOG_PATH)).body).entries;
  expect(logs.some((entry) => entry.stage === "close")).toBe(true);
  expect(logs.some((entry) => entry.outcome === "recovered")).toBe(true);
  expect(logs.every((entry) => entry.scope === "local_core")).toBe(true);
});
