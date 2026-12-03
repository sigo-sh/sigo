import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { join } from "node:path";

import { encodeFrame, FRAME_KIND } from "@sigo/hc-rpc";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import type { EnvironmentStreamEvent } from "../contract.ts";
import { CoreInputUnavailable, CoreSessions } from "./core-sessions.ts";
import type { DocInvalidatedEvent, EnvironmentTerminalDelta } from "./environment-projection.ts";

let root: string;
let server: Server | undefined;
const sockets = new Set<Socket>();

interface FakeTerminal {
  address: string;
  name: string | null;
  title?: string;
  state: "live" | "finished";
  cwd?: string;
  exit_code?: number | null;
  finished_ms?: number | null;
}

async function startFakeProjectionCore(socketPath: string) {
  let framedConnections = 0;
  let subscribeCalls = 0;
  let listCalls = 0;
  let getCalls = 0;
  let nextChannel = 1;
  let seq = 10;
  let snapshotTerminals: FakeTerminal[] = [
    { address: "t1", name: "shell", title: "initial", state: "live" },
    { address: "t2", name: "temp", title: "to-delete", state: "live" },
  ];
  let listTerminals: FakeTerminal[] = [
    { address: "t1", name: "shell", title: "initial", state: "live" },
    { address: "t2", name: "temp", title: "to-delete", state: "live" },
    {
      address: "t3",
      name: "done-job",
      title: "job",
      state: "finished",
      exit_code: 137,
      finished_ms: 9_000,
    },
  ];
  let listMachines: Record<string, unknown>[] = [];
  const terminalMap = new Map<string, FakeTerminal>(listTerminals.map((t) => [t.address, t]));

  let activeSocket: Socket | undefined;
  let activeEventChannel: number | undefined;
  let holdList = false;
  const heldLists: { release: () => void }[] = [];
  let notifyListHeld: (() => void) | undefined;
  let coalesceFirstSubscribe:
    | { event: { type: string; terminal: string; data: unknown }; closeAfter?: boolean }
    | undefined;

  const sendFrame = (socket: Socket, channel: number, kind: number, payload: Buffer) => {
    if (socket.destroyed) return;
    socket.write(encodeFrame(channel, kind, payload));
  };

  server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
    let framed = false;
    let buf: Buffer = Buffer.alloc(0);

    const reply = (id: number, result: unknown) => {
      const json = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id, result }));
      if (framed) sendFrame(socket, 0, FRAME_KIND.DATA, json);
      else socket.write(Buffer.concat([json, Buffer.from("\n")]));
    };

    const fail = (id: number, kind: string) => {
      const json = Buffer.from(
        JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, data: { kind } } }),
      );
      if (framed) sendFrame(socket, 0, FRAME_KIND.DATA, json);
      else socket.write(Buffer.concat([json, Buffer.from("\n")]));
    };

    socket.on("data", (chunk: Buffer) => {
      buf = buf.length > 0 ? Buffer.concat([buf, chunk]) : chunk;
      while (buf.length > 0) {
        let payload: Buffer;
        if (framed) {
          if (buf.length < 9) return;
          const ch = buf.readUInt32LE(0);
          const kind = buf.readUInt8(4);
          const len = buf.readUInt32LE(5);
          if (buf.length < 9 + len) return;
          payload = buf.subarray(9, 9 + len);
          buf = buf.subarray(9 + len);
          if (kind === FRAME_KIND.CLOSE) {
            if (activeEventChannel === ch) activeEventChannel = undefined;
            continue;
          }
          if (ch !== 0 || kind !== FRAME_KIND.DATA) continue;
        } else {
          const nl = buf.indexOf(10);
          if (nl < 0) return;
          payload = buf.subarray(0, nl);
          buf = buf.subarray(nl + 1);
        }

        const req = JSON.parse(payload.toString()) as {
          id: number;
          method: string;
          params?: Record<string, unknown>;
        };

        if (req.method === "hello") {
          const wantFramed = req.params?.["framed"] === true;
          reply(req.id, {
            generation: 1,
            framed: wantFramed,
            core: { id: "core-proj-1", name: "mac" },
          });
          framed = wantFramed;
          if (framed) {
            framedConnections += 1;
            activeSocket = socket;
          }
          continue;
        }

        if (req.method === "events.subscribe") {
          subscribeCalls += 1;
          const ch = nextChannel++;
          activeEventChannel = ch;
          if (coalesceFirstSubscribe && subscribeCalls === 1 && framed) {
            const spec = coalesceFirstSubscribe;
            coalesceFirstSubscribe = undefined;
            const replyJson = Buffer.from(
              JSON.stringify({
                jsonrpc: "2.0",
                id: req.id,
                result: {
                  channel: ch,
                  seq,
                  terminals: structuredClone(snapshotTerminals),
                },
              }),
            );
            seq += 1;
            const eventJson = Buffer.from(
              `${JSON.stringify({
                jsonrpc: "2.0",
                method: "event",
                params: {
                  seq,
                  type: spec.event.type,
                  terminal: spec.event.terminal,
                  data: spec.event.data,
                },
              })}\n`,
            );
            const frames = [
              encodeFrame(0, FRAME_KIND.DATA, replyJson),
              encodeFrame(ch, FRAME_KIND.DATA, eventJson),
            ];
            if (spec.closeAfter) {
              activeEventChannel = undefined;
              frames.push(encodeFrame(ch, FRAME_KIND.CLOSE, Buffer.alloc(0)));
            }
            if (!socket.destroyed) socket.write(Buffer.concat(frames));
            continue;
          }
          reply(req.id, {
            channel: ch,
            seq,
            terminals: structuredClone(snapshotTerminals),
          });
          continue;
        }

        if (req.method === "terminal.list") {
          listCalls += 1;
          const payloadObj = {
            terminals: structuredClone(listTerminals),
            machines: structuredClone(listMachines),
          };
          if (holdList) {
            heldLists.push({ release: () => reply(req.id, payloadObj) });
            notifyListHeld?.();
            notifyListHeld = undefined;
            continue;
          }
          reply(req.id, payloadObj);
          continue;
        }

        if (req.method === "terminal.get") {
          getCalls += 1;
          const addr = String(req.params?.["terminal"] ?? "");
          const found = terminalMap.get(addr);
          if (!found) fail(req.id, "not_found");
          else reply(req.id, { ...found });
          continue;
        }

        if (req.method === "terminal.send" || req.method === "terminal.keys") {
          const addr = String(req.params?.["terminal"] ?? "");
          const found = terminalMap.get(addr);
          if (!found) fail(req.id, "not_found");
          else if (found.state === "finished") fail(req.id, "finished");
          else reply(req.id, { ok: true });
          continue;
        }

        reply(req.id, {});
      }
    });
  });

  server.listen(socketPath);
  await once(server, "listening");

  return {
    setCoalesceFirstSubscribe(spec: {
      event: { type: string; terminal: string; data: unknown };
      closeAfter?: boolean;
    }) {
      coalesceFirstSubscribe = spec;
    },
    setHoldList(hold: boolean) {
      holdList = hold;
    },
    waitListHeld() {
      if (heldLists.length > 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        notifyListHeld = resolve;
      });
    },
    releaseHeldLists() {
      for (const item of heldLists.splice(0)) item.release();
    },
    setSnapshotTerminals(next: FakeTerminal[]) {
      snapshotTerminals = next;
    },
    setListTerminals(next: FakeTerminal[]) {
      listTerminals = next;
      terminalMap.clear();
      for (const t of next) terminalMap.set(t.address, t);
    },
    setListMachines(next: Record<string, unknown>[]) {
      listMachines = next;
    },
    pushEvent(type: string, terminal: string, data: unknown) {
      if (!activeSocket || activeEventChannel === undefined) {
        throw new Error("No active event channel");
      }
      seq += 1;
      sendFrame(
        activeSocket,
        activeEventChannel,
        FRAME_KIND.DATA,
        Buffer.from(
          `${JSON.stringify({
            jsonrpc: "2.0",
            method: "event",
            params: { seq, type, terminal, data },
          })}\n`,
        ),
      );
      return seq;
    },
    pushMissed(terminals: FakeTerminal[]) {
      if (!activeSocket || activeEventChannel === undefined) {
        throw new Error("No active event channel");
      }
      seq += 10;
      sendFrame(
        activeSocket,
        activeEventChannel,
        FRAME_KIND.DATA,
        Buffer.from(
          `${JSON.stringify({
            jsonrpc: "2.0",
            method: "missed",
            params: { seq, terminals },
          })}\n`,
        ),
      );
      return seq;
    },
    closeEventChannelOnly() {
      if (!activeSocket || activeEventChannel === undefined) {
        throw new Error("No active event channel");
      }
      const ch = activeEventChannel;
      activeEventChannel = undefined;
      sendFrame(activeSocket, ch, FRAME_KIND.CLOSE, Buffer.alloc(0));
    },
    stats() {
      return { framedConnections, subscribeCalls, listCalls, getCalls, activeEventChannel };
    },
  };
}

beforeEach(() => {
  root = mkdtempSync("/tmp/sigo-env-proj-");
});

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  sockets.clear();
  if (server) {
    const closing = server;
    server = undefined;
    const closed = once(closing, "close");
    closing.close();
    await closed;
  }
  rmSync(root, { recursive: true, force: true });
});

describe("EnvironmentProjection 共享实时投影与寻址", () => {
  test("单连接唯一逻辑事件订阅：增量推送、doc 失效回调、已结束终端补读与防竞态覆盖/复活", async () => {
    const socketPath = join(root, "core.sock");
    const core = await startFakeProjectionCore(socketPath);
    // 先扣住首帧后的 terminal.list { all: true } 补读，以制造并发更新与删除竞态。
    core.setHoldList(true);

    const sessions = new CoreSessions([socketPath], {
      persistent: true,
      environmentId: "env-proj-1",
      environmentName: () => "Mac",
      projection: { resubscribeBaseDelayMs: 40, resubscribeMaxDelayMs: 120 },
    });
    const projection = sessions.projection!;
    const streamEvents: EnvironmentStreamEvent[] = [];
    const deltas: EnvironmentTerminalDelta[] = [];
    const docInvalidations: DocInvalidatedEvent[] = [];
    projection.subscribeStream((event) => streamEvents.push(event));
    projection.subscribeDeltas((delta) => deltas.push(delta));
    projection.onDocInvalidated((event) => docInvalidations.push(event));

    try {
      const initial = await projection.ensureReady();
      expect(initial.revision).toBe(1);
      expect(core.stats().framedConnections).toBe(1);
      expect(core.stats().subscribeCalls).toBe(1);

      // 等待补读请求已经发出并被扣在途中（此时 listTerminals 仍是旧 title 且包含 t2 与已结束的 t3）。
      await core.waitListHeld();

      // 在补读返回前，事件流推送并发更新（t1 改标题）、删除（t2 removed）和 doc 变更。
      core.pushEvent("title", "t1", { title: "concurrent-new-title" });
      core.pushEvent("removed", "t2", null);
      core.pushEvent("doc", "", { name: "herdr-app", version: 5 });

      // 等待微任务/socket 消费事件。
      await new Promise((resolve) => setTimeout(resolve, 40));

      // 放行迟到的 terminal.list { all: true } 响应（包含旧 t1 title "initial"、已删 t2、以及已结束 t3）。
      core.releaseHeldLists();
      await new Promise((resolve) => setTimeout(resolve, 50));

      const after = projection.getSnapshot()!;
      const terminals = after.directory.cores[0]?.terminals ?? [];

      // 1) t1 保留并发更新后的新标题，未被迟到的旧 terminal.list 覆盖！
      expect(terminals.find((t) => t.address === "t1")?.title).toBe("concurrent-new-title");
      // 2) t2 保持已删除状态，未被迟到的旧 terminal.list 复活！
      expect(terminals.find((t) => t.address === "t2")).toBeUndefined();
      // 3) 事件快照未覆盖的已结束终端 t3 通过补读正确展示退出码与结束时间！
      expect(terminals.find((t) => t.address === "t3")).toMatchObject({
        address: "t3",
        state: "finished",
        exitCode: 137,
        finishedAt: 9_000,
      });
      // 4) doc 失效回调收到 version: 5，delta 正确区分 snapshot 与 event 来源。
      expect(docInvalidations).toContainEqual({
        coreId: "core-proj-1",
        docName: "herdr-app",
        version: 5,
        reason: "event",
      });
      expect(deltas.some((d) => d.origin === "snapshot")).toBe(true);
      expect(deltas.some((d) => d.origin === "event" && d.changedAddress === "t1")).toBe(true);

      // 5) 稳态调用 list() 与 find() 走共享投影，绝不额外发起 terminal.list，且实际操作由 core 核验状态。
      const listsBefore = core.stats().listCalls;
      const found = await sessions.find("core-proj-1", AbortSignal.timeout(2_000));
      expect(found?.coreId).toBe("core-proj-1");
      await sessions.list(AbortSignal.timeout(2_000), { finished: true });
      expect(core.stats().listCalls).toBe(listsBefore);

      // 实际输入发往 core：向已结束的 t3 发送输入由 core 核验拒绝并抛 CoreInputUnavailable。
      await expect(
        found!.input("t3", { text: "hello" }, AbortSignal.timeout(2_000)),
      ).rejects.toBeInstanceOf(CoreInputUnavailable);
      // 向不存在的 t999 发送输入也由 core 拒绝。
      await expect(
        found!.input("t999", { text: "hello" }, AbortSignal.timeout(2_000)),
      ).rejects.toBeInstanceOf(CoreInputUnavailable);
    } finally {
      sessions.close();
    }
  });

  test("事件流单独中断保留上次目录、不判失联、同会话自动退避重订阅，missed 快照校正目录并触发 doc 失效", async () => {
    const socketPath = join(root, "core-ev-drop.sock");
    const core = await startFakeProjectionCore(socketPath);

    const sessions = new CoreSessions([socketPath], {
      persistent: true,
      environmentId: "env-proj-2",
      environmentName: () => "Mac",
      projection: { resubscribeBaseDelayMs: 40, resubscribeMaxDelayMs: 120 },
    });
    const projection = sessions.projection!;
    const streamEvents: EnvironmentStreamEvent[] = [];
    const docInvalidations: DocInvalidatedEvent[] = [];
    const deltas: EnvironmentTerminalDelta[] = [];
    projection.subscribeStream((event) => streamEvents.push(event));
    projection.onDocInvalidated((event) => docInvalidations.push(event));
    projection.subscribeDeltas((delta) => deltas.push(delta));

    try {
      await projection.ensureReady();
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(core.stats().framedConnections).toBe(1);
      expect(core.stats().subscribeCalls).toBe(1);

      // 服务端单独关闭事件通道（不关 channel 0）：保留上次目录，状态保持 connected 且标 syncing。
      core.setSnapshotTerminals([
        { address: "t1", name: "shell", title: "after-resub", state: "live" },
      ]);
      core.setListTerminals([
        { address: "t1", name: "shell", title: "after-resub", state: "live" },
      ]);
      core.closeEventChannelOnly();

      await new Promise((resolve) => setTimeout(resolve, 15));
      const duringSync = projection.getSnapshot()!;
      expect(duringSync.localCore.state).toBe("connected");
      expect(duringSync.localCore.freshness).toBe("syncing");
      expect(duringSync.directory.cores[0]?.terminals.length).toBeGreaterThanOrEqual(2);

      // 等待退避自动重订阅完成：复用同一条 framed 连接，freshness 回到 fresh。
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(core.stats().framedConnections).toBe(1);
      expect(core.stats().subscribeCalls).toBe(2);
      const recovered = projection.getSnapshot()!;
      expect(recovered.localCore.state).toBe("connected");
      expect(recovered.localCore.freshness).toBe("fresh");
      expect(recovered.directory.cores[0]?.terminals.find((t) => t.address === "t1")?.title).toBe(
        "after-resub",
      );

      // 下发 missed 快照：校正目录、标记 origin === "missed" 并发出布局失效信号。
      core.setListTerminals([
        { address: "t5", name: "missed-live", state: "live" },
        { address: "t6", name: "missed-fin", state: "finished", exit_code: 1, finished_ms: 5_000 },
      ]);
      core.pushMissed([{ address: "t5", name: "missed-live", state: "live" }]);

      await new Promise((resolve) => setTimeout(resolve, 60));
      const afterMissed = projection.getSnapshot()!;
      const addrs = afterMissed.directory.cores[0]?.terminals.map((t) => t.address) ?? [];
      expect(addrs).toContain("t5");
      expect(addrs).toContain("t6");
      expect(addrs).not.toContain("t1");
      expect(
        afterMissed.directory.cores[0]?.terminals.find((t) => t.address === "t6"),
      ).toMatchObject({ state: "finished", exitCode: 1, finishedAt: 5_000 });
      expect(deltas.some((d) => d.origin === "missed")).toBe(true);
      expect(docInvalidations.some((d) => d.reason === "missed")).toBe(true);
      expect(streamEvents.some((e) => e.kind === "snapshot" && e.reason === "missed")).toBe(true);
    } finally {
      sessions.close();
    }
  });

  test("delta 携带机器目标与移除信号，readTerminal 复用共享会话，missed 同步通知机器目标文档失效", async () => {
    const socketPath = join(root, "core-machine-delta.sock");
    const core = await startFakeProjectionCore(socketPath);
    core.setListMachines([
      {
        id: "machine-tx",
        name: "tx",
        state: "connected",
        since_ms: null,
        why: null,
        host: "tx-host",
        version: "0.1.22",
        target: "tx-host",
        session: null,
        temporary: false,
        via: false,
        keeps_running_after_logout: null,
        logout_linger_user: null,
      },
    ]);

    const sessions = new CoreSessions([socketPath], {
      persistent: true,
      environmentId: "env-proj-3",
      environmentName: () => "Mac",
    });
    const projection = sessions.projection!;
    const deltas: EnvironmentTerminalDelta[] = [];
    const docInvalidations: DocInvalidatedEvent[] = [];
    projection.subscribeDeltas((delta) => deltas.push(delta));
    projection.onDocInvalidated((event) => docInvalidations.push(event));

    try {
      await projection.ensureReady();
      await expect
        .poll(() => deltas.some((d) => d.machines?.some((m) => m.id === "machine-tx")))
        .toBe(true);

      // currentDeltas 返回当前已就绪核心的原始事实与机器列表。
      const current = projection.currentDeltas();
      expect(current).toHaveLength(1);
      expect(current[0]?.coreId).toBe("core-proj-1");
      expect(current[0]?.machines?.map((m) => m.id)).toEqual(["machine-tx"]);

      // readTerminal 复用共享控制会话（零新建 framed 连接）。
      const framedBefore = core.stats().framedConnections;
      const fetched = await projection.readTerminal("core-proj-1", "t1");
      expect(fetched).toMatchObject({ address: "t1", name: "shell" });
      expect(core.stats().framedConnections).toBe(framedBefore);
      expect(core.stats().getCalls).toBe(1);

      // missed 发生后，本机 core 和已连接的机器目标都收到 docInvalidated 信号。
      docInvalidations.length = 0;
      core.pushMissed([{ address: "t1", name: "shell", state: "live" }]);
      await expect
        .poll(() =>
          docInvalidations
            .filter((e) => e.reason === "missed")
            .map((e) => e.coreId)
            .sort(),
        )
        .toEqual(["core-proj-1", "machine-tx"]);

      // reset 时向 delta 订阅者发出 removed 信号。
      projection.reset();
      expect(deltas.at(-1)).toMatchObject({
        coreId: "core-proj-1",
        origin: "snapshot",
        removed: true,
      });
    } finally {
      sessions.close();
    }
  });

  test("机器目标身份失配（identity_mismatch）后不向其误发 docInvalidated，且 readTerminal 拒绝被拦截前缀", async () => {
    const socketPath = join(root, "core-machine-mismatch-doc.sock");
    const core = await startFakeProjectionCore(socketPath);
    const makeMachine = (id: string) => ({
      id,
      name: "tx",
      state: "connected",
      since_ms: null,
      why: null,
      host: "tx-host",
      version: "0.1.22",
      target: "tx-host",
      session: null,
      temporary: false,
      via: false,
      keeps_running_after_logout: null,
      logout_linger_user: null,
    });
    core.setListMachines([makeMachine("machine-tx-old")]);

    const sessions = new CoreSessions([socketPath], {
      persistent: true,
      environmentId: "env-proj-4",
      environmentName: () => "Mac",
    });
    const projection = sessions.projection!;
    const docInvalidations: DocInvalidatedEvent[] = [];
    projection.onDocInvalidated((event) => docInvalidations.push(event));

    try {
      await projection.ensureReady();
      await expect
        .poll(() =>
          projection
            .getSnapshot()
            ?.machines.some((m) => m.id === "machine-tx-old" && m.state === "connected"),
        )
        .toBe(true);

      // 模拟同名机器换了永久身份并收到 missed：必须锁定为 identity_mismatch，绝不向失配目标发 docInvalidated。
      docInvalidations.length = 0;
      core.setListMachines([makeMachine("machine-tx-new")]);
      core.pushMissed([
        { address: "t1", name: "shell", state: "live" },
        { address: "tx/t9", name: "rogue", state: "live" },
      ]);

      await expect
        .poll(
          () => projection.getSnapshot()?.machines.find((m) => m.id === "machine-tx-old")?.state,
        )
        .toBe("identity_mismatch");

      expect(
        docInvalidations.some((e) => e.coreId === "core-proj-1" && e.reason === "missed"),
      ).toBe(true);
      expect(
        docInvalidations.some(
          (e) => e.coreId === "machine-tx-old" || e.coreId === "machine-tx-new",
        ),
      ).toBe(false);
      await expect(projection.readTerminal("core-proj-1", "tx/t9")).rejects.toThrow(
        /identity mismatch/i,
      );
    } finally {
      sessions.close();
    }
  });

  test("events.subscribe 首包与增量事件及 CLOSE 同 chunk 到达时不丢事件、不触发 TDZ 且自动重订阅（Spec C1）", async () => {
    const socketPath = join(root, "core-same-chunk-race.sock");
    const core = await startFakeProjectionCore(socketPath);
    // 扣住补读，避免补读把同包事件覆盖，专门验证 events.subscribe 首包 + 同包增量事件 + CLOSE 的顺序。
    core.setHoldList(true);
    core.setCoalesceFirstSubscribe({
      event: { type: "title", terminal: "t1", data: { title: "same-chunk-title" } },
      closeAfter: true,
    });

    const sessions = new CoreSessions([socketPath], {
      persistent: true,
      environmentId: "env-proj-c1",
      environmentName: () => "Mac",
      projection: { resubscribeBaseDelayMs: 40, resubscribeMaxDelayMs: 120 },
    });
    const projection = sessions.projection!;
    const seenTitles: string[] = [];
    projection.subscribeStream((event) => {
      if (event.kind === "delta" && event.upserts) {
        for (const terminal of event.upserts) {
          seenTitles.push(terminal.title);
        }
      }
    });

    try {
      await projection.ensureReady();
      // 同包增量事件必须在首包初始化之后被消费，而不是先写入再被 terminals.clear() 抹掉。
      expect(seenTitles).toContain("same-chunk-title");

      // 同包 CLOSE 必须触发同会话自动重订阅，而不是 TDZ 崩溃或永久卡住。
      await expect
        .poll(() => core.stats().subscribeCalls, { timeout: 2_000 })
        .toBeGreaterThanOrEqual(2);
      expect(core.stats().framedConnections).toBe(1);
    } finally {
      sessions.close();
    }
  });

  test("全量补读 #supplementDirectory 清理在结果中已消失且 seq <= startSeq 的机器旧终端，保留 seq > startSeq 的新事件终端（Spec C4）", async () => {
    const socketPath = join(root, "core-machine-cleanup.sock");
    const core = await startFakeProjectionCore(socketPath);
    const txMachine = {
      id: "machine-tx",
      name: "tx",
      state: "connected",
      since_ms: null,
      why: null,
      host: "tx-host",
      version: "0.1.22",
      target: "tx-host",
      session: null,
      temporary: false,
      via: false,
      keeps_running_after_logout: null,
      logout_linger_user: null,
    };
    core.setListMachines([txMachine]);
    core.setSnapshotTerminals([
      { address: "t1", name: "shell", title: "local", state: "live" },
      { address: "tx/t1", name: "keep", title: "keep", state: "live" },
      { address: "tx/t2", name: "gone", title: "gone", state: "live" },
    ]);
    core.setListTerminals([
      { address: "t1", name: "shell", title: "local", state: "live" },
      { address: "tx/t1", name: "keep", title: "keep", state: "live" },
      { address: "tx/t2", name: "gone", title: "gone", state: "live" },
    ]);

    const sessions = new CoreSessions([socketPath], {
      persistent: true,
      environmentId: "env-proj-c4",
      environmentName: () => "Mac",
    });
    const projection = sessions.projection!;

    try {
      await projection.ensureReady();
      await expect
        .poll(() =>
          projection
            .getSnapshot()
            ?.directory.cores.find((c) => c.coreId === "machine-tx")
            ?.terminals.map((t) => t.address)
            .sort(),
        )
        .toEqual(["t1", "t2"]);

      // 模拟机器恢复后的全量补读：tx/t2 已在远端退出删除，只剩 tx/t1；
      // 同时在补读发出后、回复返回前，经实时事件新建了 tx/t3（seq > startSeq）。
      core.setHoldList(true);
      core.setListTerminals([
        { address: "t1", name: "shell", title: "local", state: "live" },
        { address: "tx/t1", name: "keep", title: "keep", state: "live" },
      ]);

      void projection.syncHostTerminals(socketPath);
      await core.waitListHeld();

      core.pushEvent("created", "tx/t3", {
        address: "tx/t3",
        name: "fresh",
        title: "fresh",
        state: "live",
      });
      await new Promise((resolve) => setTimeout(resolve, 30));

      core.releaseHeldLists();
      await expect
        .poll(() =>
          projection
            .getSnapshot()
            ?.directory.cores.find((c) => c.coreId === "machine-tx")
            ?.terminals.map((t) => t.address)
            .sort(),
        )
        .toEqual(["t1", "t3"]);
    } finally {
      sessions.close();
    }
  });
});
