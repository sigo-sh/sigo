import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import {
  CoreIdentityChangedError,
  CoreSessions,
  type CoreDocuments,
  type CoreSession,
} from "@sigo/environment/server";
import { encodeFrame, FRAME_KIND } from "@sigo/hc-rpc";
import type { LayoutDocument } from "@sigo/layout/contract";
import { watchLayout } from "@sigo/layout/server";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test } from "vitest";

import { LayoutWatchHub } from "../src/layout-watch.ts";
import { handleWorkbenchApi, TerminalReruns } from "../src/workbench.ts";

// 布局推送（SIGO-196）：core 的文档通知只带版本，watchLayout 自己补读；版本没变不重复给，
// 自己写入后的重复通知不闪一下旧布局，断线后重连补读断开期间的变化。

/** 内存文档：`watch` 在每次 `notify` 时通知一次，`drop` 让当前订阅抛错（模拟 core 断开）。 */
function fakeDocuments() {
  let current = { version: 1, value: { spaces: [] } as LayoutDocument };
  const waiting = new Set<() => void>();
  let pending = 0;
  let dropped = false;
  function notify() {
    pending += 1;
    for (const resolve of waiting) resolve();
  }
  const documents: CoreDocuments = {
    read: async () => structuredClone(current),
    async write(name, version, value) {
      if (name !== "herdr-app" || version !== current.version) return { kind: "conflict" };
      current = { version: version + 1, value: structuredClone(value) as LayoutDocument };
      notify();
      return { kind: "result", value: { version: current.version } };
    },
    async *watch(_name, signal) {
      yield;
      while (!signal.aborted) {
        while (true) {
          if (pending > 0 || dropped || signal.aborted) break;
          let received!: () => void;
          await new Promise<void>((resolve) => {
            received = resolve;
            waiting.add(resolve);
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          waiting.delete(received);
        }
        if (signal.aborted) return;
        if (dropped) {
          dropped = false;
          throw new Error("Core subscription ended.");
        }
        pending = Math.max(0, pending - 1);
        yield;
      }
    },
  };
  return {
    documents,
    notify,
    /** 外部客户端直接写一版（不经 server）。 */
    async replace(value: LayoutDocument) {
      current = { version: current.version + 1, value };
      notify();
    },
    drop() {
      dropped = true;
      notify();
    },
    version: () => current.version,
  };
}

async function nextWithin<T>(generator: AsyncGenerator<T>, ms = 2000) {
  return Promise.race([
    generator.next(),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Watch did not yield in time.")), ms),
    ),
  ]);
}

test("先给当前快照，文档变化时再给新快照；同一版本不重复给", async () => {
  const layout = fakeDocuments();
  const abort = new AbortController();
  const snapshots = watchLayout(layout.documents, abort.signal);
  expect((await nextWithin(snapshots)).value).toMatchObject({ version: 1 });

  await layout.replace({ spaces: [] });
  expect((await nextWithin(snapshots)).value).toMatchObject({ version: 2 });

  // 重复通知读到同一个版本：不再给，界面不会因为一次写入闪回旧布局。
  layout.notify();
  layout.notify();
  await expect(
    Promise.race([
      snapshots.next(),
      new Promise((resolve) => setTimeout(() => resolve("pending"), 150)),
    ]),
  ).resolves.toBe("pending");

  abort.abort();
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
});

test("断线后重连，补读断开期间写入的最新文档", async () => {
  const layout = fakeDocuments();
  const abort = new AbortController();
  const snapshots = watchLayout(layout.documents, abort.signal);
  expect((await nextWithin(snapshots)).value).toMatchObject({ version: 1 });

  // 断开期间外部客户端改名：订阅收不到通知，重连时的首次通知只要读一次就能补上。
  layout.drop();
  await layout.replace({ spaces: [] });
  const recovered = await nextWithin(snapshots);
  expect(recovered.value).toMatchObject({ version: 2, value: { spaces: [] } });
  abort.abort();
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
});

test("core 身份变化时结束生成器，不再无限重连旧快照（SIGO-195 review C5）", async () => {
  let reads = 0;
  const documents: CoreDocuments = {
    async read() {
      reads += 1;
      return { version: 1, value: { spaces: [] } };
    },
    async write() {
      return { kind: "conflict" };
    },
    async *watch() {
      yield;
      throw new CoreIdentityChangedError();
    },
  };
  const abort = new AbortController();
  const snapshots = watchLayout(documents, abort.signal);
  await expect(snapshots.next()).resolves.toMatchObject({ done: false, value: { version: 1 } });
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
  // 没有退避重连：身份不符时重连只会再失败。
  expect(reads).toBe(1);
});

test("环境不支持文档通知时不产出，调用方退回轮询", async () => {
  const layout = fakeDocuments();
  const documents: CoreDocuments = {
    read: layout.documents.read,
    write: layout.documents.write,
  };
  const abort = new AbortController();
  const snapshots = watchLayout(documents, abort.signal);
  await expect(snapshots.next()).resolves.toEqual({ done: true, value: undefined });
});

/** 一个 core，文档读写由内存替身提供；`watch` 换掉时用来验证旧环境回 501。 */
function fakeCore(documents: (signal: AbortSignal) => CoreDocuments): CoreSession {
  const unused = (): never => {
    throw new Error("这个测试只读布局。");
  };
  return {
    coreId: "core-1",
    name: "core",
    directory: { cores: [] },
    documents,
    follow: unused,
    terminal: unused,
    observe: unused,
    run: unused,
    kill: unused,
    label: unused,
    screen: unused,
    openActive: unused,
    input: unused,
  };
}

function workbench(documents: (signal: AbortSignal) => CoreDocuments) {
  const core = fakeCore(documents);
  class OneCore extends CoreSessions {
    override async find(coreId: string) {
      return coreId === core.coreId ? core : undefined;
    }
  }
  const coreSessions = new OneCore([]);
  const options = {
    coreSessions,
    environmentId: "env-1",
    terminalControl: new TerminalControl(coreSessions, "env-1"),
    reruns: new TerminalReruns(coreSessions, "env-1"),
    layoutWatches: new LayoutWatchHub(),
  };
  let active = true;
  const access = {
    controlScopeId: "scope",
    mayControl: () => true,
    holder: () => ({ kind: "computer" }) as const,
    active: () => active,
    authorize: () => undefined,
    watch: () => () => {},
  };
  return {
    options,
    access,
    close: () => {
      active = false;
    },
  };
}

async function readLines(reader: ReadableStreamDefaultReader<string>, count: number) {
  let text = "";
  while (text.split("\n").length <= count) {
    const { done, value } = await reader.read();
    if (done) break;
    text += value;
  }
  return text
    .split("\n")
    .slice(0, count)
    .map((line): unknown => JSON.parse(line));
}

test("/api/layout/watch：先发快照，文档变化再发；取消后放掉 core 订阅", async () => {
  const layout = fakeDocuments();
  let opened = 0;
  let released = 0;
  const { options, access } = workbench(() => ({
    read: layout.documents.read,
    write: layout.documents.write,
    async *watch(name, watchSignal) {
      opened += 1;
      try {
        yield* layout.documents.watch!(name, watchSignal);
      } finally {
        released += 1;
      }
    },
  }));
  const response = await handleWorkbenchApi(
    {
      method: "POST",
      path: "/api/layout/watch",
      json: async () => ({ coreId: "core-1" }),
    },
    options,
    access,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("application/x-ndjson");
  if (!response.body) throw new Error("布局流没有响应体。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  expect(await readLines(reader, 1)).toEqual([
    { kind: "snapshot", snapshot: { version: 1, value: { spaces: [] } }, home: homedir() },
  ]);
  expect(opened).toBe(1);

  await layout.replace({ spaces: [] });
  expect(await readLines(reader, 1)).toEqual([
    { kind: "snapshot", snapshot: { version: 2, value: { spaces: [] } }, home: homedir() },
  ]);

  await reader.cancel();
  await expect.poll(() => released).toBe(1);
});

test("/api/layout/watch：推送带首终端落点，不读 Git", async () => {
  const layout = fakeDocuments();
  await layout.replace({
    spaces: [
      {
        id: "sp-a",
        name: "",
        folder: "/repo",
        tabs: [
          {
            id: "tb-a",
            name: "",
            root: {
              id: "tb-a",
              type: "row",
              children: [{ id: "p-a", type: "block", content: { terminal: "t1" } }],
            },
          },
        ],
      },
    ],
  });
  const base = workbench(() => layout.documents);
  const options = {
    ...base.options,
    repositories: {
      cwds: () => new Map([["t1", "/repo/apps/web"]]),
      projectorFor: () => ({
        project: async () => undefined,
        addWorktree: async () => ({ kind: "rejected" as const, reason: "failed" as const }),
      }),
    },
  };
  const response = await handleWorkbenchApi(
    { method: "POST", path: "/api/layout/watch", json: async () => ({ coreId: "core-1" }) },
    options,
    base.access,
  );
  expect(response.status).toBe(200);
  if (!response.body) throw new Error("布局流没有响应体。");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  expect(await readLines(reader, 1)).toEqual([
    {
      kind: "snapshot",
      snapshot: { version: 2, value: { spaces: [expect.objectContaining({ id: "sp-a" })] } },
      places: { "sp-a": "/repo/apps/web" },
      home: homedir(),
    },
  ]);
  await reader.cancel();
});

test("/api/layout/watch：旧环境没有文档通知时 501，读不到 core 时 404", async () => {
  const layout = fakeDocuments();
  const old = workbench(() => ({
    read: layout.documents.read,
    write: layout.documents.write,
  }));
  const response = await handleWorkbenchApi(
    { method: "POST", path: "/api/layout/watch", json: async () => ({ coreId: "core-1" }) },
    old.options,
    old.access,
  );
  expect({ status: response.status, body: await response.json() }).toEqual({
    status: 501,
    body: { error: "watch_unavailable" },
  });

  const missing = workbench(() => ({
    read: layout.documents.read,
    write: layout.documents.write,
    ...(layout.documents.watch && {
      watch: layout.documents.watch.bind(layout.documents),
    }),
  }));
  const notFound = await handleWorkbenchApi(
    { method: "POST", path: "/api/layout/watch", json: async () => ({ coreId: "other" }) },
    missing.options,
    missing.access,
  );
  expect(notFound.status).toBe(404);
  await notFound.body?.cancel();
});

test("挂载共享 EnvironmentProjection.onDocInvalidated：零独立 watchCoreDocument、missed 与重连后本机及机器目标布局收敛、旧版本写入 409 不覆盖（SIGO-261）", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sigo-layout-shared-"));
  const socketPath = join(dir, "core.sock");
  let localDoc: { version: number; value: LayoutDocument } = {
    version: 1,
    value: { spaces: [{ id: "sp-local", name: "初始本机", folder: "", tabs: [] }] },
  };
  let machineDoc: { version: number; value: LayoutDocument } = {
    version: 1,
    value: { spaces: [{ id: "sp-remote", name: "初始机器", folder: "", tabs: [] }] },
  };
  let seq = 1;
  let nextChannel = 1;
  let framedConnections = 0;
  let plainConnections = 0;
  let subscribeCalls = 0;
  let dedicatedDocSubscribeCalls = 0;
  const sockets = new Set<Socket>();
  let activeSocket: Socket | undefined;
  let activeEventChannel: number | undefined;

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.once("close", () => {
      sockets.delete(socket);
      if (activeSocket === socket) {
        activeSocket = undefined;
        activeEventChannel = undefined;
      }
    });
    let framed = false;
    let buf: Buffer = Buffer.alloc(0);

    const sendReply = (replyId: number, result: unknown) => {
      if (socket.destroyed) return;
      const json = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: replyId, result }));
      if (framed) socket.write(encodeFrame(0, FRAME_KIND.DATA, json));
      else socket.write(Buffer.concat([json, Buffer.from("\n")]));
    };
    const sendFail = (replyId: number, kind: string) => {
      if (socket.destroyed) return;
      const json = Buffer.from(
        JSON.stringify({ jsonrpc: "2.0", id: replyId, error: { code: -32000, data: { kind } } }),
      );
      if (framed) socket.write(encodeFrame(0, FRAME_KIND.DATA, json));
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
          sendReply(req.id, {
            core: { id: "local-core", name: "mac" },
            generation: 1,
            framed: wantFramed,
          });
          framed = wantFramed;
          if (framed) {
            framedConnections += 1;
            activeSocket = socket;
          } else {
            plainConnections += 1;
          }
          continue;
        }
        if (req.method === "events.subscribe") {
          subscribeCalls += 1;
          const docs = req.params?.["docs"];
          if (Array.isArray(docs) && docs.length > 0) dedicatedDocSubscribeCalls += 1;
          const ch = framed ? nextChannel++ : null;
          if (ch !== null) activeEventChannel = ch;
          sendReply(req.id, { channel: ch, seq, terminals: [] });
          continue;
        }
        if (req.method === "terminal.list") {
          sendReply(req.id, {
            terminals: [],
            machines: [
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
            ],
          });
          continue;
        }
        if (req.method === "doc.get") {
          const on = req.params?.["on"];
          sendReply(req.id, structuredClone(on === "tx" ? machineDoc : localDoc));
          continue;
        }
        if (req.method === "doc.set") {
          const on = req.params?.["on"];
          const target = on === "tx" ? machineDoc : localDoc;
          if (req.params?.["version"] !== target.version) {
            sendFail(req.id, "conflict");
            continue;
          }
          const next = {
            version: target.version + 1,
            value: structuredClone(req.params["value"]) as LayoutDocument,
          };
          if (on === "tx") machineDoc = next;
          else localDoc = next;
          sendReply(req.id, { version: next.version });
          if (!on && activeSocket && activeEventChannel !== undefined) {
            seq += 1;
            activeSocket.write(
              encodeFrame(
                activeEventChannel,
                FRAME_KIND.DATA,
                Buffer.from(
                  JSON.stringify({
                    jsonrpc: "2.0",
                    method: "event",
                    params: {
                      seq,
                      type: "doc",
                      terminal: "",
                      data: { name: "herdr-app", version: next.version },
                    },
                  }),
                ),
              ),
            );
          }
          continue;
        }
        sendReply(req.id, {});
      }
    });
  });
  server.listen(socketPath);
  await once(server, "listening");

  const coreSessions = new CoreSessions([socketPath], {
    persistent: true,
    environmentId: "env-layout-shared",
    reconnectBaseDelayMs: 40,
    reconnectMaxDelayMs: 80,
  });
  const hub = new LayoutWatchHub(coreSessions.projection, coreSessions);
  const options = {
    coreSessions,
    environmentId: "env-layout-shared",
    terminalControl: new TerminalControl(coreSessions, "env-layout-shared"),
    reruns: new TerminalReruns(coreSessions, "env-layout-shared"),
    layoutWatches: hub,
  };
  const access = {
    controlScopeId: "scope",
    mayControl: () => true,
    holder: () => ({ kind: "computer" }) as const,
    active: () => true,
    authorize: () => undefined,
    watch: () => () => {},
  };

  const abortLocal = new AbortController();
  const abortMachine = new AbortController();
  try {
    await coreSessions.projection!.ensureReady();
    await expect
      .poll(async () => Boolean(await coreSessions.find("machine-tx", AbortSignal.timeout(1000))))
      .toBe(true);

    const localCore = (await coreSessions.find("local-core", AbortSignal.timeout(1000)))!;
    const machineCore = (await coreSessions.find("machine-tx", AbortSignal.timeout(1000)))!;

    const localSub = await hub.subscribe(localCore, abortLocal.signal);
    const machineSub = await hub.subscribe(machineCore, abortMachine.signal);

    expect((await nextWithin(localSub.snapshots)).value).toMatchObject({
      version: 1,
      value: { spaces: [expect.objectContaining({ name: "初始本机" })] },
    });
    expect((await nextWithin(machineSub.snapshots)).value).toMatchObject({
      version: 1,
      value: { spaces: [expect.objectContaining({ name: "初始机器" })] },
    });

    // 1. 零独立 watchCoreDocument 连接：复用共享 framed 控制连接与唯一 events.subscribe。
    expect(dedicatedDocSubscribeCalls).toBe(0);
    expect(plainConnections).toBe(0);
    expect(framedConnections).toBe(1);
    expect(subscribeCalls).toBe(1);

    // 2. 经 /api/layout/edit 写入本机新版本，再以旧版本写入应返回 409 且不覆盖新布局。
    const editOk = await handleWorkbenchApi(
      {
        method: "POST",
        path: "/api/layout/edit",
        json: async () => ({
          coreId: "local-core",
          version: 1,
          intent: { kind: "rename", spaceId: "sp-local", name: "端A新布局" },
        }),
      },
      options,
      access,
    );
    expect(editOk.status).toBe(200);
    expect((await nextWithin(localSub.snapshots)).value).toMatchObject({
      version: 2,
      value: { spaces: [expect.objectContaining({ name: "端A新布局" })] },
    });

    const staleEdit = await handleWorkbenchApi(
      {
        method: "POST",
        path: "/api/layout/edit",
        json: async () => ({
          coreId: "local-core",
          version: 1,
          intent: { kind: "rename", spaceId: "sp-local", name: "端B过期覆盖" },
        }),
      },
      options,
      access,
    );
    expect(staleEdit.status).toBe(409);
    expect(await staleEdit.json()).toMatchObject({
      version: 2,
      value: { spaces: [expect.objectContaining({ name: "端A新布局" })] },
    });
    expect(localDoc.value.spaces[0]?.name).toBe("端A新布局");

    // 3. missed 发生时，本机和机器目标布局均自动重新核对并收敛。
    localDoc = {
      version: 3,
      value: { spaces: [{ id: "sp-local", name: "missed后本机", folder: "", tabs: [] }] },
    };
    machineDoc = {
      version: 2,
      value: { spaces: [{ id: "sp-remote", name: "missed后机器", folder: "", tabs: [] }] },
    };
    seq += 10;
    activeSocket!.write(
      encodeFrame(
        activeEventChannel!,
        FRAME_KIND.DATA,
        Buffer.from(
          JSON.stringify({ jsonrpc: "2.0", method: "missed", params: { seq, terminals: [] } }),
        ),
      ),
    );
    expect((await nextWithin(localSub.snapshots)).value).toMatchObject({
      version: 3,
      value: { spaces: [expect.objectContaining({ name: "missed后本机" })] },
    });
    expect((await nextWithin(machineSub.snapshots)).value).toMatchObject({
      version: 2,
      value: { spaces: [expect.objectContaining({ name: "missed后机器" })] },
    });

    // 4. 底层会话断开并重连：断线期间本机和机器布局同时被修改，重连后双目标均自动收敛且无短连接回退。
    localDoc = {
      version: 4,
      value: { spaces: [{ id: "sp-local", name: "重连后本机", folder: "", tabs: [] }] },
    };
    machineDoc = {
      version: 3,
      value: { spaces: [{ id: "sp-remote", name: "重连后机器", folder: "", tabs: [] }] },
    };
    for (const s of sockets) s.destroy();
    sockets.clear();

    expect((await nextWithin(localSub.snapshots, 3000)).value).toMatchObject({
      version: 4,
      value: { spaces: [expect.objectContaining({ name: "重连后本机" })] },
    });
    expect((await nextWithin(machineSub.snapshots, 3000)).value).toMatchObject({
      version: 3,
      value: { spaces: [expect.objectContaining({ name: "重连后机器" })] },
    });
    expect(dedicatedDocSubscribeCalls).toBe(0);
    expect(plainConnections).toBe(0);

    localSub.close();
    machineSub.close();
  } finally {
    abortLocal.abort();
    abortMachine.abort();
    coreSessions.close();
    for (const s of sockets) s.destroy();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
