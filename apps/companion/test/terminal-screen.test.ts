import { inflateRawSync } from "node:zlib";

import { CoreSessions, type CoreSession } from "@sigo/environment/server";
import { RemoteRecordReader } from "@sigo/terminal-host/node";
import type { LoadedTerminalHost } from "@sigo/terminal-host/node";
import { TerminalControl } from "@sigo/terminals/server";
import { expect, test } from "vitest";

import { TerminalScreenChannels } from "../src/terminal-screen-channel.ts";
import { handleWorkbenchApi, TerminalReruns, type WorkbenchAccess } from "../src/workbench.ts";

// 远程 Host 通道（SIGO-189）的 Companion 接口：`/api/terminal/screen` 开一条压缩下行流，
// `/api/terminal/screen/update` 往同一个访问会话的通道里送上行请求。

const info = {
  version: "0.1.0",
  ghostty: { version: "1", commit: "c".repeat(40), libVersion: "1", optimize: "ReleaseFast" },
} as const;

function fakeHost() {
  const subscribed: string[] = [];
  const closed: string[] = [];
  const host: LoadedTerminalHost = {
    kind: "loaded",
    source: "build",
    path: "/x.node",
    info,
    native: {
      observeTerminal(sockets, coreId, address, onEvent) {
        subscribed.push(`${sockets.join(",")} ${coreId} ${address}`);
        queueMicrotask(() => onEvent({ kind: "frame", frame: Uint8Array.of(1, 1, 0, 80, 0, 24) }));
        return {
          close() {
            closed.push(address);
            onEvent({ kind: "end", reason: "cancelled" });
          },
          ready: () => undefined,
          pause: () => undefined,
          resume: () => undefined,
          requestHistory: () => undefined,
          cell: () => undefined,
          stats: () => ({
            bytesIn: 0,
            batches: 0,
            frames: 0,
            bytesOut: 0,
            maxFrame: 0,
            maxBatch: 0,
          }),
          take: () => undefined,
          input: () => undefined,
          key: () => undefined,
          mouse: () => undefined,
          resize: () => undefined,
          focus: () => undefined,
          release: () => undefined,
        };
      },
      createScreenDiffer: () => {
        throw new Error("unused");
      },
    },
  };
  return { host, subscribed, closed };
}

function session(scope: string, proof: "ok" | "bad" = "ok") {
  const lifetime = new AbortController();
  const access: WorkbenchAccess = {
    controlScopeId: scope,
    holder: () => ({ kind: "device", deviceId: "d1", name: "phone" }),
    active: () => !lifetime.signal.aborted,
    mayControl: () => true,
    authorize: () => (proof === "ok" ? undefined : "invalid_proof"),
    watch(controller) {
      const abort = () => controller.abort();
      lifetime.signal.addEventListener("abort", abort, { once: true });
      return () => lifetime.signal.removeEventListener("abort", abort);
    },
  };
  return { access, end: () => lifetime.abort() };
}

function setup(host: LoadedTerminalHost) {
  const coreSessions = new CoreSessions([]);
  return {
    coreSessions,
    environmentId: "env-1",
    terminalControl: new TerminalControl(coreSessions, "env-1"),
    reruns: new TerminalReruns(coreSessions, "env-1"),
    screens: new TerminalScreenChannels({
      host: () => host,
      sockets: async () => ["/tmp/core.sock"],
      mayWrite: () => false,
    }),
  };
}

const channel = "5d3c2b1a-0f9e-4d8c-b7a6-123456789abc";
const id = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";

function call(
  options: ReturnType<typeof setup>,
  access: WorkbenchAccess,
  path: string,
  body: object,
) {
  return handleWorkbenchApi({ method: "POST", path, json: async () => body }, options, access);
}

function records(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  const messages: unknown[] = [];
  let done = false;
  void (async () => {
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        done = true;
        return;
      }
      chunks.push(next.value);
      const plain = inflateRawSync(Buffer.concat(chunks), { finishFlush: 2 });
      messages.splice(0, messages.length, ...new RemoteRecordReader().push(plain));
    }
  })();
  return { messages, done: () => done };
}

test("旧缓存 Web 缺版本或仍请求 v1 时无远程通道可写，v2 通道也拒绝旧 take", async () => {
  const { host, subscribed } = fakeHost();
  const options = setup(host);
  const device = session("scope-1");
  for (const body of [{ channel }, { channel, protocol: 1 }]) {
    const refused = await call(options, device.access, "/api/terminal/screen", body);
    await refused.body?.cancel();
    expect(refused.status).toBe(426);
  }
  const noChannel = await call(options, device.access, "/api/terminal/screen/update", {
    channel,
    messages: [{ kind: "subscribe", id, coreId: "core-1", address: "t1" }],
  });
  expect(noChannel.status).toBe(404);
  expect(subscribed).toEqual([]);

  const current = await call(options, device.access, "/api/terminal/screen", {
    channel,
    protocol: 2,
  });
  try {
    expect(current.status).toBe(200);
    const oldTake = await call(options, device.access, "/api/terminal/screen/update", {
      channel,
      messages: [{ kind: "take", id, cols: 80, rows: 24 }],
    });
    expect(oldTake.status).toBe(400);
  } finally {
    await current.body?.cancel();
    device.end();
  }
});

test("开通道先收到握手；同一会话送来的订阅按 Companion 的 core socket 接上 Host，帧随下行流送到", async () => {
  const { host, subscribed } = fakeHost();
  const options = setup(host);
  const device = session("scope-1");
  const opened = await call(options, device.access, "/api/terminal/screen", {
    channel,
    protocol: 2,
  });
  expect(opened.status).toBe(200);
  expect(opened.headers.get("content-type")).toBe("application/octet-stream");
  if (!opened.body) throw new Error("missing body");
  const down = records(opened.body);
  await expect.poll(() => down.messages.length).toBe(1);
  expect(down.messages[0]).toMatchObject({ kind: "hello", protocol: 2 });

  const update = await call(options, device.access, "/api/terminal/screen/update", {
    channel,
    messages: [{ kind: "subscribe", id, coreId: "core-1", address: "t1", history: true }],
  });
  expect(update.status).toBe(204);
  await expect.poll(() => subscribed).toEqual(["/tmp/core.sock core-1 t1"]);
  await expect.poll(() => down.messages.length).toBe(2);
  expect(down.messages[1]).toMatchObject({ kind: "frame", id });
});

test("别的访问会话碰不到这条通道；会话失效时通道结束、订阅放掉", async () => {
  const { host, closed } = fakeHost();
  const options = setup(host);
  const device = session("scope-1");
  const opened = await call(options, device.access, "/api/terminal/screen", {
    channel,
    protocol: 2,
  });
  if (!opened.body) throw new Error("missing body");
  const down = records(opened.body);
  await call(options, device.access, "/api/terminal/screen/update", {
    channel,
    messages: [{ kind: "subscribe", id, coreId: "core-1", address: "t1" }],
  });
  const other = session("scope-2");
  const foreign = await call(options, other.access, "/api/terminal/screen/update", {
    channel,
    messages: [{ kind: "unsubscribe", id }],
  });
  expect(foreign.status).toBe(404);
  expect(closed).toEqual([]);

  device.end();
  await expect.poll(() => closed).toEqual(["t1"]);
  await expect.poll(() => down.done()).toBe(true);
});

test("受信设备没有持钥证明打不开；Host 加载不了时回 503，远端退回 Companion 的终端流", async () => {
  const { host } = fakeHost();
  const options = setup(host);
  const refused = await call(options, session("scope-1", "bad").access, "/api/terminal/screen", {
    channel,
    protocol: 2,
  });
  expect(refused.status).toBe(403);

  const missing = setup({ kind: "unavailable", reason: "没有原生模块" });
  const unavailable = await call(missing, session("scope-1").access, "/api/terminal/screen", {
    channel,
    protocol: 2,
  });
  expect(unavailable.status).toBe(503);
  expect(await unavailable.json()).toEqual({ error: "terminal_host_unavailable" });

  // 没装远程通道的装配（桌面主进程的工作台协议）：没有这个接口。
  const { coreSessions, environmentId, terminalControl, reruns } = options;
  const without = await handleWorkbenchApi(
    { method: "POST", path: "/api/terminal/screen", json: async () => ({ channel }) },
    { coreSessions, environmentId, terminalControl, reruns },
    session("scope-1").access,
  );
  expect(without.status).toBe(404);
});

test("受信设备以 delegated 接管后，远程通道上的接管与输入才交给 Host；被别处接管后又拒绝", async () => {
  const calls: unknown[] = [];
  const { host } = fakeHost();
  const native = host.kind === "loaded" ? host.native : undefined;
  if (!native) throw new Error("unreachable");
  const observe = native.observeTerminal.bind(native);
  native.observeTerminal = (sockets, coreId, address, onEvent, options) => {
    const observation = observe(sockets, coreId, address, onEvent, options);
    return {
      ...observation,
      take: (cols, rows) => calls.push(["take", cols, rows]),
      input: (seq, bytes) => calls.push(["input", seq, new TextDecoder().decode(bytes)]),
    };
  };
  const core: CoreSession = {
    coreId: "core-1",
    name: "core",
    directory: { terminals: [{ address: "t1", state: "live" }] },
    async *observe(_address, signal) {
      yield { kind: "resize", cols: 80, rows: 24 };
      await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
    },
  } as CoreSession;
  class OneCore extends CoreSessions {
    override async find(coreId: string) {
      return coreId === core.coreId ? core : undefined;
    }
  }
  const coreSessions = new OneCore([]);
  const terminalControl = new TerminalControl(coreSessions, "env-1");
  const options = {
    coreSessions,
    environmentId: "env-1",
    terminalControl,
    reruns: new TerminalReruns(coreSessions, "env-1"),
    screens: new TerminalScreenChannels({
      host: () => host,
      sockets: async () => [],
      mayWrite: (scope, terminal) => terminalControl.holdsInput(scope, terminal),
    }),
  };
  const reference = { environmentId: "env-1", coreId: "core-1", address: "t1" };
  const device = session("scope-1");
  // 控制事件流（不带输出）：拿到 streamId 与代次。
  const stream = await call(options, device.access, "/api/observe", { reference, output: false });
  if (!stream.body) throw new Error("missing stream");
  const lines = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  while (!text.includes('"control"')) text += (await lines.read()).value ?? "";
  const control = JSON.parse(
    text.split("\n").find((line) => line.includes('"control"')) ?? "{}",
  ) as { streamId: string; generation: string };

  const opened = await call(options, device.access, "/api/terminal/screen", {
    channel,
    protocol: 2,
  });
  if (!opened.body) throw new Error("missing body");
  records(opened.body);
  const send = (messages: object[]) =>
    call(options, device.access, "/api/terminal/screen/update", { channel, messages });
  await send([{ kind: "subscribe", id, coreId: "core-1", address: "t1" }]);
  await send([{ kind: "input", id, seq: 0, data: "bm8=" }]);
  expect(calls).toEqual([]);

  const taken = await call(options, device.access, "/api/terminal/control", {
    streamId: control.streamId,
    generation: control.generation,
    grid: { cols: 100, rows: 30 },
    delegated: true,
  });
  expect(taken.status).toBe(200);
  await send([
    { kind: "take", id, cols: 100, rows: 30, takeId: 41 },
    { kind: "input", id, seq: 1, data: "eWVz" },
  ]);
  await expect
    .poll(() => calls)
    .toEqual([
      ["take", 100, 30],
      ["input", 1, "yes"],
    ]);

  // 别的会话接管：这个会话的输入不再交给 Host。
  const other = session("scope-2");
  const otherStream = await call(options, other.access, "/api/observe", {
    reference,
    output: false,
  });
  if (!otherStream.body) throw new Error("missing stream");
  const otherLines = otherStream.body.pipeThrough(new TextDecoderStream()).getReader();
  let otherText = "";
  while (!otherText.includes('"control"')) otherText += (await otherLines.read()).value ?? "";
  const otherControl = JSON.parse(
    otherText.split("\n").find((line) => line.includes('"control"')) ?? "{}",
  ) as { streamId: string; generation: string };
  const stolen = await call(options, other.access, "/api/terminal/control", {
    streamId: otherControl.streamId,
    generation: otherControl.generation,
    grid: { cols: 90, rows: 20 },
    delegated: true,
  });
  expect(stolen.status).toBe(200);
  await send([{ kind: "input", id, seq: 2, data: "bm8=" }]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(calls).toHaveLength(2);
});
