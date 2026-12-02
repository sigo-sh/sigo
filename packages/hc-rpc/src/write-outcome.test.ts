import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  callCoreDocument,
  callSessionDocument,
  CoreInputUnavailable,
  CoreRpcError,
  CoreRpcSession,
  CoreSessionError,
  encodeFrame,
  FRAME_KIND,
  isWriteOutcomeUnknown,
  runCoreTerminal,
  runSessionTerminal,
  sendCoreInput,
  sendSessionInput,
} from "./index.ts";

let root: string;
const servers: Server[] = [];
const activeSockets = new Set<Socket>();

interface RpcRequest {
  id: number;
  method: string;
  params: Record<string, unknown>;
}

interface TestPeer {
  socket: Socket;
  sendReply(id: number, result: unknown): void;
  sendError(id: number, kind: string, message?: string): void;
}

async function startTestCore(
  onRequest: (req: RpcRequest, peer: TestPeer) => void | Promise<void>,
  options: { coreId?: string; acceptFramed?: boolean } = {},
): Promise<{ path: string; methodCounts: Record<string, number> }> {
  const path = join(root, `write-core-${servers.length + 1}.sock`);
  const coreId = options.coreId ?? "core-write-1";
  const acceptFramed = options.acceptFramed ?? true;
  const methodCounts: Record<string, number> = {};

  const server = createServer((socket) => {
    activeSockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => activeSockets.delete(socket));

    let framed = false;
    let pending: Buffer = Buffer.alloc(0);

    const writeMessage = (payload: object) => {
      if (socket.destroyed) return;
      const json = Buffer.from(JSON.stringify(payload));
      if (framed) socket.write(encodeFrame(0, FRAME_KIND.DATA, json));
      else socket.write(Buffer.concat([json, Buffer.from("\n")]));
    };

    const peer: TestPeer = {
      socket,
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
        const parsed = JSON.parse(payload.toString()) as RpcRequest;
        if (parsed.method === "hello") {
          const useFramed = acceptFramed && parsed.params["framed"] === true;
          peer.sendReply(parsed.id, {
            generation: 1,
            framed: useFramed,
            core: { id: coreId, name: "write-core" },
          });
          framed = useFramed;
          continue;
        }
        methodCounts[parsed.method] = (methodCounts[parsed.method] ?? 0) + 1;
        void onRequest(parsed, peer);
      }
    });
  });

  server.listen(path);
  await once(server, "listening");
  servers.push(server);
  return { path, methodCounts };
}

beforeEach(() => {
  root = mkdtempSync("/tmp/sigo-hc-write-");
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

describe("写操作结果未知语义（SIGO-260）", () => {
  test("长期会话：terminal.keys / terminal.send / terminal.run / doc.set 发出后回执丢失（超时或断链）一律返回 outcomeUnknown=true 且不重放", async () => {
    const held: { method: string; id: number; peer: TestPeer }[] = [];
    const core = await startTestCore((req, peer) => {
      if (
        req.method === "terminal.keys" ||
        req.method === "terminal.send" ||
        req.method === "terminal.run" ||
        req.method === "doc.set"
      ) {
        held.push({ method: req.method, id: req.id, peer });
        return;
      }
      peer.sendReply(req.id, { ok: true });
    });

    const session = await CoreRpcSession.connect(core.path, {
      requireFramed: true,
      defaultRpcTimeoutMs: 60,
    });
    try {
      // 1. terminal.run 超时 -> outcomeUnknown = true，且绝不自动重试
      await expect(
        runSessionTerminal(session, {
          argv: ["/bin/sh"],
          cwd: "/tmp",
          name: "t-timeout",
          labels: {},
          keep: false,
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          isWriteOutcomeUnknown(error) && error.stage === "rpc" && error.code === "timeout",
      );

      // 2. doc.set 超时 -> outcomeUnknown = true，且绝不自动重试
      await expect(
        callSessionDocument(session, "doc.set", {
          name: "herdr-app",
          version: 1,
          value: { spaces: [] },
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          isWriteOutcomeUnknown(error) && error.stage === "rpc" && error.code === "timeout",
      );

      // 3. terminal.keys 与 terminal.send 发出后中途断链 -> outcomeUnknown = true
      const keysCall = sendSessionInput(session, "t1", { keys: ["a"] });
      const sendCall = sendSessionInput(session, "t1", { text: "hello" });
      await expect.poll(() => held.length).toBe(4);

      // 迟到回复在旧超时后到达，必须安全丢弃
      held[0]?.peer.sendReply(held[0].id, { address: "t99" });
      held[1]?.peer.sendReply(held[1].id, { version: 2 });

      // 断开连接，使在途的 keys/send 回执丢失
      held[2]?.peer.socket.destroy();

      await expect(keysCall).rejects.toSatisfy(
        (error: unknown) =>
          isWriteOutcomeUnknown(error) && error.stage === "stream" && error.code === "closed",
      );
      await expect(sendCall).rejects.toSatisfy(
        (error: unknown) =>
          isWriteOutcomeUnknown(error) && error.stage === "stream" && error.code === "closed",
      );

      // 每种写操作恰好只发送了 1 次，零自动重放
      expect(core.methodCounts["terminal.run"]).toBe(1);
      expect(core.methodCounts["doc.set"]).toBe(1);
      expect(core.methodCounts["terminal.keys"]).toBe(1);
      expect(core.methodCounts["terminal.send"]).toBe(1);
    } finally {
      session.close();
    }
  });

  test("长期会话：区分发出前取消/已关闭（outcomeUnknown=false）与明确拒绝（CoreRpcError/CoreInputUnavailable）", async () => {
    const core = await startTestCore((req, peer) => {
      if (req.method === "terminal.keys") {
        peer.sendError(req.id, "finished", "already exited");
        return;
      }
      if (req.method === "terminal.run") {
        peer.sendError(req.id, "unavailable", "spawn rejected");
        return;
      }
      if (req.method === "doc.set") {
        peer.sendError(req.id, "conflict", "version mismatch");
        return;
      }
    });

    const session = await CoreRpcSession.connect(core.path, { requireFramed: true });
    try {
      // 发出前已 abort -> 未发送（outcomeUnknown = false）
      const preAborted = AbortSignal.abort(new Error("cancelled before send"));
      await expect(sendSessionInput(session, "t1", { keys: ["x"] }, preAborted)).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof CoreSessionError &&
          error.code === "aborted" &&
          !error.outcomeUnknown &&
          !isWriteOutcomeUnknown(error),
      );
      expect(core.methodCounts["terminal.keys"]).toBeUndefined();

      // core 明确拒绝 -> CoreInputUnavailable / CoreRpcError / conflict，绝非 outcomeUnknown
      await expect(sendSessionInput(session, "t1", { keys: ["x"] })).rejects.toSatisfy(
        (error: unknown) => error instanceof CoreInputUnavailable && !isWriteOutcomeUnknown(error),
      );
      await expect(
        runSessionTerminal(session, {
          argv: ["/bin/sh"],
          cwd: "/tmp",
          name: null,
          labels: {},
          keep: false,
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof CoreRpcError &&
          error.kind === "unavailable" &&
          !isWriteOutcomeUnknown(error),
      );
      await expect(
        callSessionDocument(session, "doc.set", {
          name: "herdr-app",
          version: 1,
          value: { spaces: [] },
        }),
      ).resolves.toEqual({ kind: "conflict" });

      // 会话关闭后再调用写操作 -> 未发送（outcomeUnknown = false）
      session.close();
      await expect(
        runSessionTerminal(session, {
          argv: ["/bin/sh"],
          cwd: "/tmp",
          name: null,
          labels: {},
          keep: false,
        }),
      ).rejects.toSatisfy(
        (error: unknown) =>
          error instanceof CoreSessionError &&
          error.code === "closed" &&
          !error.outcomeUnknown &&
          !isWriteOutcomeUnknown(error),
      );
      expect(core.methodCounts["terminal.run"]).toBe(1);
    } finally {
      session.close();
    }
  });

  test("短连接写操作：发出后断链或超时同样返回 outcomeUnknown=true，与发出前取消和明确拒绝区分", async () => {
    const core = await startTestCore((req, peer) => {
      if (req.method === "terminal.keys" && req.params["terminal"] === "t-drop") {
        // 收到写请求后立刻断开 socket（回执丢失）
        peer.socket.destroy();
        return;
      }
      if (req.method === "terminal.send" && req.params["terminal"] === "t-reject") {
        peer.sendError(req.id, "not_found");
        return;
      }
      if (req.method === "terminal.run") {
        // 收到后不回复，由 signal 超时触发
        return;
      }
      if (req.method === "doc.set") {
        peer.socket.destroy();
      }
    });

    // 发出前已 abort -> 未发送（outcomeUnknown = false）
    const preAborted = AbortSignal.abort();
    await expect(
      sendCoreInput(core.path, "core-write-1", "t-drop", { keys: ["a"] }, preAborted),
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof CoreSessionError && !error.outcomeUnknown && !isWriteOutcomeUnknown(error),
    );
    expect(core.methodCounts["terminal.keys"]).toBeUndefined();

    // 发出后断链 -> outcomeUnknown = true
    await expect(
      sendCoreInput(
        core.path,
        "core-write-1",
        "t-drop",
        { keys: ["a"] },
        AbortSignal.timeout(2_000),
      ),
    ).rejects.toSatisfy((error: unknown) => isWriteOutcomeUnknown(error));

    // core 明确拒绝 -> CoreInputUnavailable
    await expect(
      sendCoreInput(
        core.path,
        "core-write-1",
        "t-reject",
        { text: "hi" },
        AbortSignal.timeout(2_000),
      ),
    ).rejects.toBeInstanceOf(CoreInputUnavailable);

    // terminal.run 发出后超时 -> outcomeUnknown = true
    await expect(
      runCoreTerminal(
        core.path,
        "core-write-1",
        { argv: ["/bin/sh"], cwd: "/tmp", name: null, labels: {}, keep: false },
        AbortSignal.timeout(80),
      ),
    ).rejects.toSatisfy((error: unknown) => isWriteOutcomeUnknown(error));

    // doc.set 发出后断链 -> outcomeUnknown = true
    await expect(
      callCoreDocument(
        core.path,
        "core-write-1",
        "doc.set",
        { name: "herdr-app", version: 1, value: { spaces: [] } },
        AbortSignal.timeout(2_000),
      ),
    ).rejects.toSatisfy((error: unknown) => isWriteOutcomeUnknown(error));

    expect(core.methodCounts["terminal.keys"]).toBe(1);
    expect(core.methodCounts["terminal.send"]).toBe(1);
    expect(core.methodCounts["terminal.run"]).toBe(1);
    expect(core.methodCounts["doc.set"]).toBe(1);
  });
});
