import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { issueLocalOwnerToken, readLocalCredential } from "@sigo/access/server";
import { encodeFrame, FRAME_KIND } from "@sigo/hc-rpc";
import { terminalDirectorySchema } from "@sigo/terminals/contract";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { startCompanion, type Companion } from "../src/daemon.ts";

// SIGO-256：验证本机 core 的长期 framed 会话与单次目录 RPC 超时隔离。
// 经 startCompanion 公开 HTTP 入口验证：单次 terminal.list 超过 3 秒时限时保留上次目录快照、
// 标为待同步（stale）、同会话上的 doc.get 不受阻塞、迟到回复安全丢弃、后续读成功清除待同步；
// 而 core 真正挂死（目录与独立探活均超时）时正确回 503 并记入连接日志。

let root: string;
let companion: Companion | undefined;
let server: Server | undefined;
const sockets = new Set<Socket>();

interface FakeFramedCore {
  socketPath: string;
  setTerminals(terminals: { address: string; name: string; state: "live" | "finished" }[]): void;
  holdNextList(): {
    requested: Promise<void>;
    releaseLateReply(): void;
  };
  setFrozen(frozen: boolean): void;
  stats(): { framedConnections: number; listCalls: number; docCalls: number };
}

async function startFakeFramedCore(socketPath: string): Promise<FakeFramedCore> {
  let terminals: { address: string; name: string; state: "live" | "finished" }[] = [
    { address: "t1", name: "shell", state: "live" },
  ];
  let frozen = false;
  let framedConnections = 0;
  let listCalls = 0;
  let docCalls = 0;
  let holdList:
    | {
        notifyRequested: () => void;
        release: () => void;
      }
    | undefined;

  server = createServer((socket) => {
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

        const { id, method, params } = JSON.parse(payload.toString()) as {
          id: number;
          method: string;
          params?: Record<string, unknown>;
        };
        if (method === "hello") {
          const useFramed = params?.["framed"] === true;
          writeMessage({
            jsonrpc: "2.0",
            id,
            result: { generation: 1, framed: useFramed, core: { id: "core-slow-1" } },
          });
          framed = useFramed;
          if (framed) framedConnections += 1;
          continue;
        }
        if (method === "terminal.list") {
          listCalls += 1;
          const snapshot = { terminals: [...terminals] };
          if (holdList) {
            const currentHold = holdList;
            holdList = undefined;
            currentHold.release = () => {
              writeMessage({ jsonrpc: "2.0", id, result: snapshot });
            };
            currentHold.notifyRequested();
            continue;
          }
          writeMessage({ jsonrpc: "2.0", id, result: snapshot });
          continue;
        }
        if (method === "doc.get") {
          docCalls += 1;
          writeMessage({
            jsonrpc: "2.0",
            id,
            result: { version: 1, value: { spaces: [] } },
          });
          continue;
        }
        if (method === "events.subscribe") {
          writeMessage({
            jsonrpc: "2.0",
            id,
            result: { channel: null, seq: 1, terminals: [...terminals] },
          });
          continue;
        }
        writeMessage({ jsonrpc: "2.0", id, result: {} });
      }
    });
  });

  server.listen(socketPath);
  await once(server, "listening");

  return {
    socketPath,
    setTerminals(next) {
      terminals = next;
    },
    holdNextList() {
      let notifyRequested = () => {};
      const requested = new Promise<void>((resolve) => {
        notifyRequested = resolve;
      });
      const holder = {
        notifyRequested,
        release: () => {},
      };
      holdList = holder;
      return {
        requested,
        releaseLateReply() {
          holder.release();
        },
      };
    },
    setFrozen(next) {
      frozen = next;
    },
    stats() {
      return { framedConnections, listCalls, docCalls };
    },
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

beforeEach(() => {
  root = mkdtempSync("/tmp/sigo-slow-dir-");
  vi.stubEnv("XDG_RUNTIME_DIR", root);
  vi.stubEnv("XDG_STATE_HOME", root);
  vi.stubEnv("HC_SESSION", undefined);
});

afterEach(async () => {
  await companion?.stop();
  companion = undefined;
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  if (server) {
    const closed = once(server, "close");
    server.close();
    await closed;
    server = undefined;
  }
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

test("单次目录超时保留上次目录并标待同步，同会话其他 RPC 照常完成，后续恢复清除待同步", async () => {
  const socketPath = join(root, "core.sock");
  const core = await startFakeFramedCore(socketPath);
  vi.stubEnv("HC_SOCKET", socketPath);
  const state = join(root, "state");
  const started = await startCompanion({ host: "cli", stateDirectory: state, port: 0 });
  if (started.kind !== "started") throw new Error("Companion already running.");
  companion = started.companion;
  const api = await ownerApi(state, companion);

  // 首次读目录成功：建立长期 framed 会话，新鲜度为 fresh。
  const first = await api("/api/terminals");
  expect(first.status).toBe(200);
  const firstDirectory = terminalDirectorySchema.parse(first.body);
  expect(firstDirectory.freshness).toBe("fresh");
  expect(firstDirectory.coreStatus).toMatchObject({
    state: "connected",
    freshness: "fresh",
  });
  expect(firstDirectory.cores[0]?.terminals).toContainEqual(
    expect.objectContaining({ address: "t1", name: "shell", state: "live" }),
  );
  const framedBefore = core.stats().framedConnections;
  expect(framedBefore).toBe(1);

  // 稳态读目录直接复用共享事件投影，不再额外触发 terminal.list。
  const listCallsBeforeSteady = core.stats().listCalls;
  const steady = await api("/api/terminals");
  expect(steady.status).toBe(200);
  expect(core.stats().listCalls).toBe(listCallsBeforeSteady);

  // 扣住下一次显式目录补读（terminal.list），使其超过原 3 秒时限。
  const held = core.holdNextList();
  const slowDirectoryPromise = api("/api/terminals", { refresh: true });
  await held.requested;

  // 在 terminal.list 卡住期间，同一长期会话上的 doc.get 应立刻完成，不被阻塞。
  const layoutStarted = performance.now();
  const layoutReply = await api("/api/layout", { coreId: "core-slow-1" });
  expect(layoutReply.status).toBe(200);
  expect(performance.now() - layoutStarted).toBeLessThan(1_000);
  expect(core.stats().docCalls).toBeGreaterThanOrEqual(1);

  // 目录请求超过 3 秒超时后，因核心仍存活，返回 200 + 上次缓存目录 + freshness: "stale"。
  const slowReply = await slowDirectoryPromise;
  expect(slowReply.status).toBe(200);
  const staleDirectory = terminalDirectorySchema.parse(slowReply.body);
  expect(staleDirectory.freshness).toBe("stale");
  expect(staleDirectory.coreStatus).toMatchObject({
    state: "connected",
    freshness: "stale",
    lastErrorStage: "rpc",
    lastErrorCode: "timeout",
  });
  expect(staleDirectory.cores[0]?.terminals).toContainEqual(
    expect.objectContaining({ address: "t1", name: "shell", state: "live" }),
  );

  // 连接日志不应误报 core 失联。
  const logReply = await api("/api/core/log");
  expect(logReply.status).toBe(200);
  expect(
    (logReply.body as { entries: { kind: string }[] }).entries.some(
      (entry) => entry.kind === "unreachable",
    ),
  ).toBe(false);

  // 迟到的 terminal.list 回复到达后被安全丢弃；更新目录后下一次读取成功并清除待同步。
  held.releaseLateReply();
  core.setTerminals([
    { address: "t1", name: "shell", state: "live" },
    { address: "t2", name: "build", state: "live" },
  ]);

  const recovered = await api("/api/terminals", { refresh: true });
  expect(recovered.status).toBe(200);
  const recoveredDirectory = terminalDirectorySchema.parse(recovered.body);
  expect(recoveredDirectory.freshness).toBe("fresh");
  expect(recoveredDirectory.coreStatus).toMatchObject({
    state: "connected",
    freshness: "fresh",
  });
  expect(recoveredDirectory.cores[0]?.terminals).toHaveLength(2);
  // 整个过程只复用一条长期 framed 控制连接（没有因单次 RPC 超时销毁重建）。
  expect(core.stats().framedConnections).toBe(framedBefore);
});

test("core 真正无响应（目录与独立探活均超时）时判为 unreachable 并返回 503，恢复后重新连上", async () => {
  const socketPath = join(root, "core.sock");
  const core = await startFakeFramedCore(socketPath);
  vi.stubEnv("HC_SOCKET", socketPath);
  const state = join(root, "state");
  const started = await startCompanion({ host: "cli", stateDirectory: state, port: 0 });
  if (started.kind !== "started") throw new Error("Companion already running.");
  companion = started.companion;
  const api = await ownerApi(state, companion);

  expect((await api("/api/terminals")).status).toBe(200);

  // 模拟 core 进程被 SIGSTOP 冻住：socket 未关但完全不响应（连 hello 也不回），显式补读与探活均超时。
  core.setFrozen(true);
  const lost = await api("/api/terminals", { refresh: true });
  expect(lost).toEqual({ status: 503, body: { error: "core_unavailable" } });

  const logReply = await api("/api/core/log");
  expect(
    (logReply.body as { entries: { kind: string }[] }).entries.some(
      (entry) => entry.kind === "unreachable",
    ),
  ).toBe(true);

  // 解冻后重连并恢复目录。
  core.setFrozen(false);
  const back = await api("/api/terminals");
  expect(back.status).toBe(200);
  expect(terminalDirectorySchema.parse(back.body).freshness).toBe("fresh");
});
