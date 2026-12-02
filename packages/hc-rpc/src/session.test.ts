import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  CoreIdentityChangedError,
  CoreRpcError,
  CoreRpcSession,
  CoreSessionError,
  encodeFrame,
  FRAME_KIND,
  probeCoreAlive,
  readSessionMachines,
  type CoreSessionNotification,
} from "./index.ts";

let root: string;
const servers: Server[] = [];
const activeSockets = new Set<Socket>();

interface FramedRequest {
  id: number;
  method: string;
  params: Record<string, unknown>;
}

interface TestPeer {
  socket: Socket;
  framed: boolean;
  sendReply(id: number, result: unknown): void;
  sendError(id: number, kind: string, message?: string): void;
  sendNotification(method: string, params?: unknown): void;
  sendRaw(buffer: Buffer): void;
}

async function startFramedCore(
  onRequest: (req: FramedRequest, peer: TestPeer) => void | Promise<void>,
  options: {
    coreId?: string;
    coreName?: string | null;
    acceptFramed?: boolean;
    hangHello?: boolean;
  } = {},
): Promise<{ path: string; sockets: Set<Socket> }> {
  const path = join(root, `core-${servers.length + 1}.sock`);
  const coreId = options.coreId ?? "core-1";
  const coreName = options.coreName ?? "local-core";
  const acceptFramed = options.acceptFramed ?? true;
  const serverSockets = new Set<Socket>();

  const server = createServer((socket) => {
    activeSockets.add(socket);
    serverSockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      activeSockets.delete(socket);
      serverSockets.delete(socket);
    });

    let framed = false;
    let pending: Buffer = Buffer.alloc(0);

    const writeMessage = (payload: object) => {
      const json = Buffer.from(JSON.stringify(payload));
      if (socket.destroyed) return;
      if (framed) {
        socket.write(encodeFrame(0, FRAME_KIND.DATA, json));
      } else {
        socket.write(Buffer.concat([json, Buffer.from("\n")]));
      }
    };

    const peer: TestPeer = {
      socket,
      get framed() {
        return framed;
      },
      sendReply(id, result) {
        writeMessage({ jsonrpc: "2.0", id, result });
      },
      sendError(id, kind, message) {
        writeMessage({
          jsonrpc: "2.0",
          id,
          error: { code: -32000, ...(message && { message }), data: { kind } },
        });
      },
      sendNotification(method, params) {
        writeMessage({ jsonrpc: "2.0", method, ...(params !== undefined && { params }) });
      },
      sendRaw(buffer) {
        if (!socket.destroyed) socket.write(buffer);
      },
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

        const parsed = JSON.parse(payload.toString()) as FramedRequest;
        if (parsed.method === "hello") {
          if (options.hangHello) continue;
          const useFramed = acceptFramed && parsed.params["framed"] === true;
          peer.sendReply(parsed.id, {
            generation: 1,
            framed: useFramed,
            core: { id: coreId, ...(coreName !== null && { name: coreName }) },
          });
          framed = useFramed;
          continue;
        }
        void onRequest(parsed, peer);
      }
    });
  });

  server.listen(path);
  await once(server, "listening");
  servers.push(server);
  return { path, sockets: serverSockets };
}

beforeEach(() => {
  root = mkdtempSync("/tmp/sigo-hc-rpc-");
});

afterEach(async () => {
  for (const socket of activeSockets) socket.destroy();
  activeSockets.clear();
  await Promise.all(
    servers.splice(0).map(async (server) => {
      const closed = once(server, "close");
      server.close();
      await closed;
    }),
  );
  rmSync(root, { recursive: true, force: true });
});

describe("CoreRpcSession", () => {
  test("长期 framed 会话支持 channel 0 多路复用并发请求并按 id 乱序匹配回复", async () => {
    const held: { id: number; peer: TestPeer }[] = [];
    const core = await startFramedCore((req, peer) => {
      if (req.method === "slow") {
        held.push({ id: req.id, peer });
        return;
      }
      if (req.method === "fast") {
        peer.sendReply(req.id, { echoed: req.params["value"] });
      }
    });

    const session = await CoreRpcSession.connect(core.path, { requireFramed: true });
    try {
      expect(session.coreId).toBe("core-1");
      expect(session.coreName).toBe("local-core");
      expect(session.framed).toBe(true);
      expect(session.state).toBe("open");

      const slowPromise = session.call("slow", { tag: "first" }, { timeoutMs: 2_000 });
      const fastPromise = session.call("fast", { value: "second" }, { timeoutMs: 2_000 });

      await expect(fastPromise).resolves.toEqual({ echoed: "second" });
      expect(held).toHaveLength(1);
      held[0]?.peer.sendReply(held[0].id, { done: true });
      await expect(slowPromise).resolves.toEqual({ done: true });
      expect(session.pendingCount).toBe(0);
      expect(core.sockets.size).toBe(1);
    } finally {
      session.close();
    }
  });

  test("单次 RPC 超时只清理该调用，不中断会话，迟到与未知 id 回复不会串扰其他请求", async () => {
    const slowReplies: (() => void)[] = [];
    let lastPeer: TestPeer | undefined;
    const core = await startFramedCore((req, peer) => {
      lastPeer = peer;
      if (req.method === "terminal.list") {
        slowReplies.push(() => peer.sendReply(req.id, { terminals: [{ address: "late" }] }));
        return;
      }
      if (req.method === "doc.get") {
        peer.sendReply(req.id, { version: 3, value: { ok: true } });
      }
    });

    const session = await CoreRpcSession.connect(core.path, { requireFramed: true });
    try {
      const slow = session.call("terminal.list", { all: true }, { timeoutMs: 80 });
      await expect(slow).rejects.toSatisfy((error: unknown) => {
        return (
          error instanceof CoreSessionError &&
          error.stage === "rpc" &&
          error.code === "timeout" &&
          error.method === "terminal.list"
        );
      });

      // 会话仍保持打开，且待处理请求已清理。
      expect(session.state).toBe("open");
      expect(session.pendingCount).toBe(0);

      // 迟到的 terminal.list 回复和未知 id 回复都应被安全丢弃。
      slowReplies[0]?.();
      lastPeer?.sendReply(99_999, { bogus: true });

      // 同一会话上的后续请求仍准确收到自己的回复。
      await expect(session.call("doc.get", { name: "herdr-app" })).resolves.toEqual({
        version: 3,
        value: { ok: true },
      });
      expect(session.state).toBe("open");
    } finally {
      session.close();
    }
  });

  test("单次 RPC 经 AbortSignal 取消时只拒绝该调用，会话继续服务后续请求", async () => {
    const held: { id: number; peer: TestPeer }[] = [];
    const core = await startFramedCore((req, peer) => {
      if (req.method === "terminal.list") {
        held.push({ id: req.id, peer });
        return;
      }
      peer.sendReply(req.id, { ok: req.method });
    });

    const session = await CoreRpcSession.connect(core.path, { requireFramed: true });
    try {
      const controller = new AbortController();
      const pending = session.call(
        "terminal.list",
        {},
        { signal: controller.signal, timeoutMs: 5_000 },
      );
      controller.abort();

      await expect(pending).rejects.toSatisfy((error: unknown) => {
        return (
          error instanceof CoreSessionError && error.stage === "rpc" && error.code === "aborted"
        );
      });
      expect(session.state).toBe("open");
      expect(session.pendingCount).toBe(0);

      // 迟到回复到达后安全丢弃。
      held[0]?.peer.sendReply(held[0].id, { stale: true });

      await expect(session.call("ping", {})).resolves.toEqual({ ok: "ping" });
    } finally {
      session.close();
    }
  });

  test("服务端通知（event / missed / heartbeat）经预留钩子分发，不干扰在途 RPC", async () => {
    const received: CoreSessionNotification[] = [];
    const core = await startFramedCore((req, peer) => {
      peer.sendNotification("heartbeat");
      peer.sendNotification("event", { seq: 1, type: "status", terminal: "t1", data: {} });
      peer.sendNotification("missed", { seq: 5, terminals: [] });
      peer.sendReply(req.id, { matched: true });
    });

    const session = await CoreRpcSession.connect(core.path, {
      requireFramed: true,
      onNotification: (notification) => received.push(notification),
    });
    try {
      await expect(session.call("terminal.get", { terminal: "t1" })).resolves.toEqual({
        matched: true,
      });
      expect(received.map((n) => n.method)).toEqual(["heartbeat", "event", "missed"]);
    } finally {
      session.close();
    }
  });

  test("RPC 业务错误抛出 CoreRpcError；连接关闭时批量拒绝在途调用并标出写操作 outcomeUnknown", async () => {
    const core = await startFramedCore((req, peer) => {
      if (req.method === "terminal.get") {
        peer.sendError(req.id, "not_found", "missing terminal");
        return;
      }
      if (req.method === "terminal.run") {
        // 收到写请求后直接断链，模拟回执丢失。
        peer.socket.destroy();
      }
    });

    const session = await CoreRpcSession.connect(core.path, { requireFramed: true });
    await expect(session.call("terminal.get", { terminal: "t9" })).rejects.toSatisfy(
      (error: unknown) => error instanceof CoreRpcError && error.kind === "not_found",
    );

    const writeCall = session.call("terminal.run", { argv: ["/bin/sh"] }, { write: true });
    await expect(writeCall).rejects.toSatisfy((error: unknown) => {
      return (
        error instanceof CoreSessionError &&
        error.stage === "stream" &&
        error.code === "closed" &&
        error.outcomeUnknown
      );
    });
    const closedError = await session.closed;
    expect(closedError.stage).toBe("stream");
    expect(session.state).toBe("closed");
  });

  test("建连失败、握手超时与身份不匹配返回对应类型化错误", async () => {
    // 建连失败
    await expect(
      CoreRpcSession.connect(join(root, "missing.sock"), { connectTimeoutMs: 500 }),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof CoreSessionError && error.stage === "connect",
    );

    // 握手超时
    const hung = await startFramedCore(() => {}, { hangHello: true });
    await expect(CoreRpcSession.connect(hung.path, { handshakeTimeoutMs: 80 })).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof CoreSessionError &&
        error.stage === "handshake" &&
        error.code === "timeout",
    );

    // 身份变化
    const other = await startFramedCore(() => {}, { coreId: "core-new" });
    await expect(
      CoreRpcSession.connect(other.path, { expectedCoreId: "core-old" }),
    ).rejects.toBeInstanceOf(CoreIdentityChangedError);
  });

  test("probeCoreAlive 能确认活跃 core、发现身份变化并在挂死时超时", async () => {
    const alive = await startFramedCore(() => {}, { coreId: "core-live" });
    await expect(probeCoreAlive(alive.path, { expectedCoreId: "core-live" })).resolves.toEqual({
      coreId: "core-live",
      coreName: "local-core",
    });

    await expect(
      probeCoreAlive(alive.path, { expectedCoreId: "core-other" }),
    ).rejects.toBeInstanceOf(CoreIdentityChangedError);

    const hung = await startFramedCore(() => {}, { hangHello: true });
    await expect(probeCoreAlive(hung.path, { timeoutMs: 80 })).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof CoreSessionError &&
        error.stage === "handshake" &&
        error.code === "timeout",
    );
  });

  test("readSessionMachines 通过长期会话调用 machine.list；超时或业务错误不破坏底层会话", async () => {
    let listAttempts = 0;
    const { path } = await startFramedCore((req, peer) => {
      if (req.method === "machine.list") {
        listAttempts += 1;
        if (listAttempts === 1) {
          peer.sendReply(req.id, {
            machines: [
              { id: "machine-a", name: "alpha", state: "connected", since_ms: null, why: null },
              {
                id: "machine-b",
                name: "beta",
                state: "unreachable",
                since_ms: 1234,
                why: "ssh closed",
              },
            ],
          });
          return;
        }
        if (listAttempts === 2) {
          // 模拟慢响应触发单次调用超时
          return;
        }
        peer.sendError(req.id, "method_not_found", "unsupported");
        return;
      }
      if (req.method === "terminal.get") {
        peer.sendReply(req.id, { address: "t1", state: "live" });
      }
    });

    const session = await CoreRpcSession.connect(path);
    try {
      const reply = await readSessionMachines(session);
      expect(reply).toEqual({
        machines: [
          { id: "machine-a", name: "alpha", state: "connected", since_ms: null, why: null },
          {
            id: "machine-b",
            name: "beta",
            state: "unreachable",
            since_ms: 1234,
            why: "ssh closed",
          },
        ],
      });

      await expect(readSessionMachines(session, { timeoutMs: 60 })).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof CoreSessionError && error.stage === "rpc" && error.code === "timeout",
      );
      expect(session.state).toBe("open");

      // 同一会话其他 RPC 继续可用
      await expect(session.call("terminal.get", { terminal: "t1" })).resolves.toEqual({
        address: "t1",
        state: "live",
      });

      // core 明确返回业务错误时原样抛出 CoreRpcError，不破坏会话
      await expect(readSessionMachines(session)).rejects.toBeInstanceOf(CoreRpcError);
      expect(session.state).toBe("open");
    } finally {
      session.close();
    }
  });
});
