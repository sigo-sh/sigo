import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { proofMessage, type DeviceProof, type ProofPurpose } from "@sigo/access/contract";
import { Access, SESSION_LIFETIME_SECONDS } from "@sigo/access/server";
import { CoreSessions, type CoreSession } from "@sigo/environment/server";
import { RELAY_RECORDS_PATH, RELAY_RECORDS_PROTOCOL } from "@sigo/relay/contract";
import {
  decodeDownstreamRecord,
  encodeTerminalRecords,
  TERMINAL_RECORDS_PATH,
  TERMINAL_RECORDS_PROTOCOL,
  TerminalRecordReader,
  type DownstreamRecord,
  type UpstreamRecord,
} from "@sigo/terminals/contract";
import { TerminalControl } from "@sigo/terminals/server";
import { afterEach, expect, test, vi } from "vitest";

import { deviceAccess } from "../src/device-api.ts";
import { TerminalDataChannels } from "../src/terminal-data-channel.ts";
import type { OpenImageLanding } from "../src/terminal-data-images.ts";
import type { WorkbenchAccess } from "../src/workbench.ts";

// 终端数据通道（SIGO-284，ADR-0028）与传输无关的一层：一条通道挂多个终端、按 Access 授权、撤权即结束。
// core 用协议替身（终端字节逐字节可控）；受信设备用真实 Access（临时状态目录、真实签名的 ticket 与证明）。
// 真实 core 与 WebSocket 传输见 tooling/tests/terminal-data-channel.spec.ts。

const ENVIRONMENT = "env-1";
const reference = (address: string) => ({ environmentId: ENVIRONMENT, coreId: "core-1", address });

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function unused(): never {
  throw new Error("这个测试用不到。");
}

/** 图片落盘替身：记下每一片与收尾，`hold` 让第一片停住（模拟 core 落盘慢），路径固定。 */
function fakeLanding(path = "/tmp/core 终端/sigo-clipboard.png") {
  const events: string[] = [];
  let release: (() => void) | undefined;
  let holding = false;
  const open: OpenImageLanding = async (route, name, total) => {
    events.push(`open ${route.address} pid${route.pid} ${name} ${total}`);
    return {
      async chunk(offset, data) {
        if (holding) await new Promise<void>((resolve) => (release = resolve));
        holding = false;
        events.push(`chunk ${offset}+${data.length}`);
      },
      async finish() {
        events.push("finish");
        return { path };
      },
      close: () => events.push("close"),
    };
  };
  return {
    events,
    open,
    hold: () => (holding = true),
    release: () => release?.(),
  };
}

/** 一个 core 替身：t1、t2 两个运行中终端，各自先给尺寸再给 `outputs` 里的字节；接管后记下写入的命令。 */
function fakeCore(
  outputs: Record<string, Uint8Array[]>,
  openImageLanding?: OpenImageLanding,
  /** 给出时这些终端的查看流发完字节就结束，`terminal.get` 回这里的状态（流断但终端仍在 vs 终端结束）。 */
  streamEnds?: Record<string, "live" | "finished">,
  /** 给出时每段字节之间等它（模拟 core 套接字一段段读到，每段一轮事件循环）。 */
  between?: () => Promise<void>,
  /** 为真时接管后写进的输入字节原样作为该终端的输出回来（回显）。 */
  echoes = false,
) {
  /** 回显：按地址把字节塞回查看流。 */
  const echoed = new Map<string, Uint8Array[]>();
  const wake = new Map<string, () => void>();
  /** 按地址扣住 core 的 openActive（模拟真实 core 上 230–280 ms 的接管），`release` 放行。 */
  const held = new Map<string, Promise<void>>();
  const releases = new Map<string, () => void>();
  const written: { address: string; command: string }[] = [];
  const released: string[] = [];
  /** 每次查看要的历史行数（没要历史为 undefined）。 */
  const history: { address: string; lines: number | undefined }[] = [];
  const core: CoreSession = {
    coreId: "core-1",
    name: "core",
    directory: {
      terminals: Object.keys(outputs).map((address) => ({ address, state: "live" })),
    },
    async *observe(address, signal, onRoute, options) {
      history.push({ address, lines: options?.history });
      try {
        onRoute?.({ socket: "/core.sock", coreId: "core-1", address, pid: 41, createdMs: 7 });
        yield { kind: "resize", cols: 80, rows: 24 };
        for (const data of outputs[address] ?? []) {
          yield { kind: "data", data };
          await between?.();
        }
        if (streamEnds?.[address]) return;
        const aborted = new Promise<void>((resolve) =>
          signal.addEventListener("abort", () => resolve(), { once: true }),
        );
        while (!signal.aborted) {
          for (const data of echoed.get(address)?.splice(0) ?? []) yield { kind: "data", data };
          await Promise.race([aborted, new Promise<void>((resolve) => wake.set(address, resolve))]);
        }
      } finally {
        released.push(address);
      }
    },
    async openActive(address, grid, signal) {
      await held.get(address);
      written.push({ address, command: `resize ${grid.cols}x${grid.rows}` });
      return {
        send(command) {
          if (echoes && command.kind === "data") {
            echoed.set(address, [...(echoed.get(address) ?? []), command.data]);
            // 回显隔两轮事件循环才回来（真实 core 要经 PTY 与程序），不和这次输入的回执同一批发出。
            setImmediate(() => setImmediate(() => wake.get(address)?.()));
          }
          written.push({
            address,
            command:
              command.kind === "data"
                ? `data ${Buffer.from(command.data).toString("hex")}`
                : `resize ${command.cols}x${command.rows}`,
          });
          return true;
        },
        closed: new Promise<undefined>((resolve) =>
          signal.addEventListener("abort", () => resolve(undefined), { once: true }),
        ),
      };
    },
    documents: unused,
    terminal: streamEnds
      ? async (address) => ({ address, state: streamEnds[address] ?? "finished" })
      : unused,
    run: unused,
    kill: unused,
    label: unused,
    screen: unused,
    input: unused,
  };
  class OneCore extends CoreSessions {
    override async find(coreId: string) {
      return coreId === core.coreId ? core : undefined;
    }
  }
  const coreSessions = new OneCore([]);
  const terminalControl = new TerminalControl(coreSessions, ENVIRONMENT);
  return {
    written,
    released,
    history,
    hold(address: string) {
      held.set(address, new Promise((resolve) => releases.set(address, resolve)));
    },
    release: (address: string) => releases.get(address)?.(),
    channels: new TerminalDataChannels({
      coreSessions,
      environmentId: ENVIRONMENT,
      terminalControl,
      ...(openImageLanding && { openImageLanding }),
    }),
  };
}

/** 本机主人的访问（`owner:<会话>`），`end()` 模拟会话失效。 */
function ownerAccess(): WorkbenchAccess & { end(): void } {
  const lifetime = new AbortController();
  return {
    controlScopeId: "owner:session-1",
    holder: () => ({ kind: "computer" }),
    active: () => !lifetime.signal.aborted,
    mayControl: () => !lifetime.signal.aborted,
    authorize: () => undefined,
    watch(controller) {
      const abort = () => controller.abort();
      lifetime.signal.addEventListener("abort", abort, { once: true });
      return () => lifetime.signal.removeEventListener("abort", abort);
    },
    end: () => lifetime.abort(),
  };
}

/** 一条通道的对端：收下行记录、记下结束原因。 */
function peer() {
  const reader = new TerminalRecordReader(decodeDownstreamRecord);
  const records: DownstreamRecord[] = [];
  const ended: string[] = [];
  return {
    records,
    ended,
    transport: {
      send(bytes: Uint8Array) {
        records.push(...reader.push(bytes));
        return 0;
      },
      drained: () => Promise.resolve(),
      close(reason: string) {
        ended.push(reason);
      },
    },
    /** 某个挂载收到的终端字节（拼接，十六进制）。 */
    output(mountId: number) {
      return Buffer.concat(
        records.flatMap((record) =>
          record.kind === "output" && record.mountId === mountId ? [record.data] : [],
        ),
      ).toString("hex");
    },
  };
}

const send = (channel: { receive(bytes: Uint8Array): void }, ...records: UpstreamRecord[]) =>
  channel.receive(encodeTerminalRecords(records));

test("一条通道挂两个终端：各自先 mounted、控制与尺寸，再收到 core 的原始字节，互不串流", async () => {
  const { channels } = fakeCore({
    t1: [Uint8Array.of(0x00, 0xff, 0x1b), Uint8Array.of(0x41)],
    t2: [new TextEncoder().encode("中文")],
  });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
    { kind: "mount", mountId: 2, visible: false, reference: reference("t2") },
  );
  await expect
    .poll(() => [client.output(1), client.output(2)])
    .toEqual(["00ff1b41", "e4b8ade69687"]);
  expect(client.records[0]).toEqual({ kind: "hello", version: 1, maxRecordBytes: 65600 });
  for (const mountId of [1, 2]) {
    const own = client.records.filter(
      (record) => "mountId" in record && record.mountId === mountId,
    );
    expect(own.slice(0, 3)).toEqual([
      { kind: "mounted", mountId },
      expect.objectContaining({ kind: "control", mountId, epoch: 1, owner: "none", takeId: 0 }),
      { kind: "size", mountId, cols: 80, rows: 24 },
    ]);
  }
});

test("挂载重放的历史按本地档位：可见挂载 10000 行，后台挂载 2000 行；只要当前屏幕的挂载（手机）不带历史", async () => {
  const { channels, history } = fakeCore({
    t1: [Uint8Array.of(0x41)],
    t2: [Uint8Array.of(0x42)],
    t3: [Uint8Array.of(0x43)],
  });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
    { kind: "mount", mountId: 2, visible: false, reference: reference("t2") },
    { kind: "mount", mountId: 3, visible: true, reference: reference("t3"), screenOnly: true },
  );
  await expect
    .poll(() => [client.output(1), client.output(2), client.output(3)])
    .toEqual(["41", "42", "43"]);
  expect(history).toEqual([
    { address: "t1", lines: 10_000 },
    { address: "t2", lines: 2000 },
    { address: "t3", lines: undefined },
  ]);
});

test("客户端声明流量上限后，Companion 按上限延后转发输出：字节不丢、顺序不乱，超出部分按速率放行", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  try {
    const chunk = (byte: number) => new Uint8Array(1000).fill(byte);
    const { channels } = fakeCore({
      t1: [chunk(0x61), chunk(0x62), chunk(0x63)],
      t2: [chunk(0x64)],
    });
    const client = peer();
    const channel = channels.open(ownerAccess(), client.transport);
    send(
      channel,
      { kind: "budget", bytesPerSecond: 1000 },
      { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
      { kind: "mount", mountId: 2, visible: false, reference: reference("t2") },
    );
    const delivered = () =>
      client.records.reduce(
        (total, record) => total + (record.kind === "output" ? record.data.length : 0),
        0,
      );
    // 下行记录在本轮事件循环末尾合批发出（setImmediate 不受假时钟控制）：推进时钟后再等一轮。
    const advance = async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms);
      await new Promise((resolve) => setImmediate(resolve));
    };
    await advance(10);
    // 第一秒的额度：1000 字节。
    expect(delivered()).toBe(1000);
    await advance(1000);
    expect(delivered()).toBe(2000);
    await advance(2000);
    expect(delivered()).toBe(4000);
    expect(client.output(1)).toBe(
      Buffer.concat([chunk(0x61), chunk(0x62), chunk(0x63)]).toString("hex"),
    );
    expect(client.output(2)).toBe(Buffer.from(chunk(0x64)).toString("hex"));
  } finally {
    vi.useRealTimers();
  }
});

test("下行记录按间隔合批成少数几条传输消息：刷屏时 core 一段段给的字节不逐段过端口（SIGO-296）", async () => {
  // 时钟按段推进（每段之间 0.5 ms），不随机器负载变：真实计时下慢机器每轮更久，合批条数跟着漂。
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const pieces = Array.from({ length: 50 }, (_, index) => new Uint8Array(4096).fill(index));
    // 每段之间隔一轮事件循环：只按轮合批仍是逐段一条。
    const turn = () =>
      new Promise<void>((resolve) =>
        setImmediate(() => {
          vi.advanceTimersByTime(0.5);
          resolve();
        }),
      );
    const { channels } = fakeCore({ t1: pieces }, undefined, undefined, turn);
    const client = peer();
    const messages: number[] = [];
    const channel = channels.open(ownerAccess(), {
      ...client.transport,
      send(bytes: Uint8Array) {
        messages.push(bytes.length);
        return client.transport.send(bytes);
      },
    });
    send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
    // core 每段推进一次时钟；这里只空转事件循环等它给完，再推过最后一个合批间隔。
    const idle = () => new Promise<void>((resolve) => setImmediate(resolve));
    for (let index = 0; index < 200; index += 1) await idle();
    vi.advanceTimersByTime(2);
    await idle();
    expect(client.output(1)).toBe(Buffer.concat(pieces).toString("hex"));
    // 逐段发是 50 多条；按 2 ms 间隔（约 4 段一条）与 64 KB 上限合批后只剩十几条。
    expect(messages.length).toBeLessThanOrEqual(20);
  } finally {
    vi.useRealTimers();
  }
});

test("有输入的终端的回显不等合批间隔：别的终端刷屏的输出在等间隔时，回显本轮末尾就发出（SIGO-296）", async () => {
  // 冻住时钟与合批间隔的定时器（setImmediate 照常）：刷屏输出只能攒满 64 KB 才走，回显不能跟着等。
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  try {
    const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
    const until = async (check: () => boolean) => {
      for (let index = 0; index < 500 && !check(); index += 1) await turn();
      return check();
    };
    const flood = Array.from({ length: 200 }, () => new Uint8Array(100).fill(0x2e));
    const { channels } = fakeCore({ t1: [], t2: flood }, undefined, undefined, turn, true);
    const client = peer();
    const channel = channels.open(ownerAccess(), client.transport);
    send(
      channel,
      { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
      { kind: "mount", mountId: 2, visible: true, reference: reference("t2") },
    );
    expect(await until(() => client.records.some((record) => record.kind === "control"))).toBe(
      true,
    );
    send(channel, { kind: "take", mountId: 1, takeId: 1, cols: 80, rows: 24 });
    const taken = () =>
      client.records.find((record) => record.kind === "control" && record.takeId === 1);
    expect(await until(() => taken() !== undefined)).toBe(true);
    const record = taken();
    if (record?.kind !== "control") throw new Error("没有接管回执。");
    send(channel, {
      kind: "input",
      mountId: 1,
      epoch: record.epoch,
      seq: 1,
      data: Uint8Array.of(0x61),
    });
    expect(await until(() => client.output(1) === "61")).toBe(true);
    // 刷屏的输出还攒着（不到 64 KB、间隔定时器被冻住），说明回显没有跟着等。
    expect(client.output(2).length).toBeLessThan(flood.length * 200);
  } finally {
    vi.useRealTimers();
  }
});

test("合批不越过结束：通道结束前攒着的记录先发出，end 记录在最后", async () => {
  const { channels } = fakeCore({ t1: [Uint8Array.of(0x41)] });
  const client = peer();
  const access = ownerAccess();
  const channel = channels.open(access, client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => client.output(1)).toBe("41");
  send(channel, { kind: "unmount", mountId: 1 });
  // 卸下在挂载队列的微任务里处理，回复攒进本轮合批；本轮还没结束通道就结束了。
  for (let tick = 0; tick < 5; tick += 1) await Promise.resolve();
  access.end();
  expect(client.records.slice(-2)).toEqual([
    { kind: "unmounted", mountId: 1, reason: "unmounted" },
    { kind: "end", reason: client.ended[0] },
  ]);
});

test("没有声明流量上限（本机）：输出照常立即转发", async () => {
  const big = new Uint8Array(3 * 1024 * 1024).fill(0x41);
  const { channels } = fakeCore({ t1: [big] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => client.output(1).length).toBe(big.length * 2);
});

test("接管+RESIZE 一条记录：回执带 takeId 与新代次，之后的输入按顺序写进 core；旧代次的输入不写", async () => {
  const { channels, written } = fakeCore({ t1: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => client.records.some((record) => record.kind === "control")).toBe(true);
  send(channel, { kind: "take", mountId: 1, takeId: 7, cols: 100, rows: 30 });
  await expect
    .poll(() => client.records.find((record) => record.kind === "control" && record.takeId === 7))
    .toMatchObject({ take: "taken", owner: "self" });
  const taken = client.records.find((record) => record.kind === "control" && record.takeId === 7);
  if (taken?.kind !== "control") throw new Error("没有接管回执。");
  expect(taken.epoch).toBeGreaterThan(1);
  send(
    channel,
    { kind: "input", mountId: 1, epoch: taken.epoch, seq: 1, data: Uint8Array.of(0x61) },
    { kind: "input", mountId: 1, epoch: 1, seq: 2, data: Uint8Array.of(0x78) },
    { kind: "input", mountId: 1, epoch: taken.epoch, seq: 3, data: Uint8Array.of(0x62, 0x0d) },
    { kind: "resize", mountId: 1, epoch: taken.epoch, cols: 90, rows: 20 },
  );
  await expect
    .poll(() => written.map(({ command }) => command))
    .toEqual(["resize 100x30", "data 61", "data 620d", "resize 90x20"]);
  // 每条输入都有回执（SIGO-300）：旧代次的那条被拒并给出原因，不靠重发控制状态让客户端猜。
  expect(client.records.filter((record) => record.kind === "input_receipt")).toEqual([
    { kind: "input_receipt", mountId: 1, seq: 1, result: "accepted" },
    { kind: "input_receipt", mountId: 1, seq: 2, result: "rejected", reason: "stale_epoch" },
    { kind: "input_receipt", mountId: 1, seq: 3, result: "accepted" },
  ]);
});

test("输入回执：没接管时 not_held，挂载已卸载时 unmounted；被拒的输入不再重发控制状态", async () => {
  const { channels, written } = fakeCore({ t1: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => client.records.some((record) => record.kind === "control")).toBe(true);
  const controls = () => client.records.filter((record) => record.kind === "control").length;
  const before = controls();
  send(channel, { kind: "input", mountId: 1, epoch: 1, seq: 4, data: Uint8Array.of(0x61) });
  await expect
    .poll(() => client.records.at(-1))
    .toEqual({ kind: "input_receipt", mountId: 1, seq: 4, result: "rejected", reason: "not_held" });
  send(
    channel,
    { kind: "unmount", mountId: 1 },
    { kind: "input", mountId: 1, epoch: 1, seq: 5, data: Uint8Array.of(0x62) },
  );
  await expect
    .poll(() =>
      client.records.find((record) => record.kind === "input_receipt" && record.seq === 5),
    )
    .toEqual({
      kind: "input_receipt",
      mountId: 1,
      seq: 5,
      result: "rejected",
      reason: "unmounted",
    });
  expect(controls()).toBe(before);
  expect(written).toEqual([]);
});

test("接管按挂载各自排队：一个终端等 core 接管时，别的终端的接管、尺寸与输入不被挡住；同一终端仍按顺序", async () => {
  const { channels, written, hold, release } = fakeCore({ t1: [], t2: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
    { kind: "mount", mountId: 2, visible: true, reference: reference("t2") },
  );
  await expect
    .poll(() => client.records.filter((record) => record.kind === "control").length)
    .toBe(2);
  hold("t1");
  send(
    channel,
    { kind: "take", mountId: 1, takeId: 1, cols: 100, rows: 30 },
    { kind: "input", mountId: 1, epoch: 2, seq: 4, data: Uint8Array.of(0x61) },
    { kind: "take", mountId: 2, takeId: 1, cols: 50, rows: 30 },
  );
  // t1 的接管还卡在 core，t2 的接管已回执。
  await expect
    .poll(() =>
      client.records.find(
        (record) => record.kind === "control" && record.mountId === 2 && record.takeId === 1,
      ),
    )
    .toMatchObject({ take: "taken", owner: "self" });
  expect(
    client.records.some(
      (record) => record.kind === "control" && record.mountId === 1 && record.takeId === 1,
    ),
  ).toBe(false);
  const taken2 = client.records.find(
    (record) => record.kind === "control" && record.mountId === 2 && record.takeId === 1,
  );
  if (taken2?.kind !== "control") throw new Error("没有 t2 的接管回执。");
  send(channel, {
    kind: "input",
    mountId: 2,
    epoch: taken2.epoch,
    seq: 5,
    data: Uint8Array.of(0x62),
  });
  await expect
    .poll(() => written.map(({ address, command }) => `${address} ${command}`))
    .toEqual(["t2 resize 50x30", "t2 data 62"]);
  // 放行 t1：它的输入排在自己的接管之后写进去。
  release("t1");
  await expect
    .poll(() => written.map(({ address, command }) => `${address} ${command}`))
    .toEqual(["t2 resize 50x30", "t2 data 62", "t1 resize 100x30", "t1 data 61"]);
});

test("本机持有的终端转到后台（ADR-0016 修订）：输入挂起，PTY 仍按这台设备的窗格尺寸 resize；别人接管后不再跟", async () => {
  const { channels, written } = fakeCore({ t1: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => client.records.some((record) => record.kind === "control")).toBe(true);
  send(channel, { kind: "take", mountId: 1, takeId: 1, cols: 100, rows: 30 });
  await expect
    .poll(() => client.records.some((record) => record.kind === "control" && record.takeId === 1))
    .toBe(true);
  // 标签转到后台：控制状态变成没人可输入（挂起），代次前进。
  send(channel, { kind: "visibility", mountId: 1, visible: false });
  await expect.poll(() => client.records.at(-1)).toMatchObject({ kind: "control", owner: "none" });
  const hidden = client.records.at(-1);
  if (hidden?.kind !== "control") throw new Error("没有挂起后的控制状态。");
  send(
    channel,
    { kind: "resize", mountId: 1, epoch: hidden.epoch, cols: 90, rows: 20 },
    { kind: "input", mountId: 1, epoch: hidden.epoch, seq: 6, data: Uint8Array.of(0x61) },
  );
  // 尺寸写进 core，输入不写（后台不算获得注意）。
  await expect
    .poll(() => written.map(({ command }) => command))
    .toEqual(["resize 100x30", "resize 90x20"]);

  // 另一台设备接管后，后台这份尺寸不再写。
  const other = peer();
  const otherChannel = channels.open(
    { ...ownerAccess(), controlScopeId: "owner:session-2" },
    other.transport,
  );
  send(otherChannel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => other.records.some((record) => record.kind === "control")).toBe(true);
  send(otherChannel, { kind: "take", mountId: 1, takeId: 1, cols: 70, rows: 10 });
  await expect
    .poll(() => written.map(({ command }) => command))
    .toEqual(["resize 100x30", "resize 90x20", "resize 70x10"]);
  send(channel, { kind: "resize", mountId: 1, epoch: hidden.epoch, cols: 60, rows: 9 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(written.map(({ command }) => command)).toEqual([
    "resize 100x30",
    "resize 90x20",
    "resize 70x10",
  ]);
});

test("后台挂载的接管是预定尺寸（SIGO-299）：PTY 按本设备尺寸 resize、租约挂起不收输入；变为可见再接管同尺寸即持有，不再 resize", async () => {
  const { channels, written } = fakeCore({ t1: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: false, reference: reference("t1") });
  await expect.poll(() => client.records.some((record) => record.kind === "control")).toBe(true);
  send(channel, { kind: "take", mountId: 1, takeId: 1, cols: 100, rows: 30 });
  await expect
    .poll(() => client.records.find((record) => record.kind === "control" && record.takeId === 1))
    .toMatchObject({ take: "taken", owner: "none" });
  const presized = client.records.find(
    (record) => record.kind === "control" && record.takeId === 1,
  );
  if (presized?.kind !== "control") throw new Error("没有预定尺寸的回执。");
  // 后台不算获得注意：输入不写；窗格尺寸再变照写（挂起的本端租约）。
  send(
    channel,
    { kind: "input", mountId: 1, epoch: presized.epoch, seq: 1, data: Uint8Array.of(0x61) },
    { kind: "resize", mountId: 1, epoch: presized.epoch, cols: 90, rows: 30 },
  );
  await expect
    .poll(() => written.map(({ command }) => command))
    .toEqual(["resize 100x30", "resize 90x30"]);
  // 点开：变为可见后接管，持有输入权，PTY 已是这个尺寸。
  send(
    channel,
    { kind: "visibility", mountId: 1, visible: true },
    { kind: "take", mountId: 1, takeId: 2, cols: 90, rows: 30 },
  );
  await expect
    .poll(() => client.records.find((record) => record.kind === "control" && record.takeId === 2))
    .toMatchObject({ take: "taken", owner: "self" });
  const taken = client.records.find((record) => record.kind === "control" && record.takeId === 2);
  if (taken?.kind !== "control") throw new Error("没有接管回执。");
  send(channel, {
    kind: "input",
    mountId: 1,
    epoch: taken.epoch,
    seq: 2,
    data: Uint8Array.of(0x62),
  });
  await expect
    .poll(() => written.map(({ command }) => command))
    .toEqual(["resize 100x30", "resize 90x30", "resize 90x30", "data 62"]);
  // 挂起租约上的输入被拒（not_held，客户端可重新接管后重发），可见接管后的输入已写入（SIGO-300）。
  await expect
    .poll(() => client.records.filter((record) => record.kind === "input_receipt"))
    .toEqual([
      { kind: "input_receipt", mountId: 1, seq: 1, result: "rejected", reason: "not_held" },
      { kind: "input_receipt", mountId: 1, seq: 2, result: "accepted" },
    ]);
});

test("后台预定尺寸不抢别的设备持有的终端（SIGO-299）：回 conflict，PTY 尺寸与持有方不变", async () => {
  const { channels, written } = fakeCore({ t1: [] });
  const holder = peer();
  const holderChannel = channels.open(
    { ...ownerAccess(), controlScopeId: "owner:session-2" },
    holder.transport,
  );
  send(holderChannel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => holder.records.some((record) => record.kind === "control")).toBe(true);
  send(holderChannel, { kind: "take", mountId: 1, takeId: 1, cols: 70, rows: 10 });
  await expect
    .poll(() => holder.records.find((record) => record.kind === "control" && record.takeId === 1))
    .toMatchObject({ take: "taken", owner: "self" });

  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: false, reference: reference("t1") });
  await expect.poll(() => client.records.some((record) => record.kind === "control")).toBe(true);
  send(channel, { kind: "take", mountId: 1, takeId: 1, cols: 100, rows: 30 });
  await expect
    .poll(() => client.records.find((record) => record.kind === "control" && record.takeId === 1))
    .toMatchObject({ take: "conflict", owner: "other" });
  // 持有方转到后台（租约挂起）也不抢：它的尺寸仍是它的。
  send(holderChannel, { kind: "visibility", mountId: 1, visible: false });
  await expect.poll(() => holder.records.at(-1)).toMatchObject({ owner: "none" });
  send(channel, { kind: "take", mountId: 1, takeId: 2, cols: 100, rows: 30 });
  await expect
    .poll(() => client.records.find((record) => record.kind === "control" && record.takeId === 2))
    .toMatchObject({ take: "conflict" });
  expect(written.map(({ command }) => command)).toEqual(["resize 70x10"]);
  expect(holder.records.at(-1)).toMatchObject({ owner: "none" });
});

test("卸载与断开：卸载放掉该终端的 core 查看流；对端断开放掉全部", async () => {
  const { channels, released } = fakeCore({ t1: [], t2: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
    { kind: "mount", mountId: 2, visible: true, reference: reference("t2") },
  );
  await expect.poll(() => client.records.filter(({ kind }) => kind === "size").length).toBe(2);
  send(channel, { kind: "unmount", mountId: 1 });
  await expect.poll(() => released).toEqual(["t1"]);
  await expect
    .poll(() => client.records)
    .toContainEqual({ kind: "unmounted", mountId: 1, reason: "unmounted" });
  channel.close();
  await expect.poll(() => released.toSorted()).toEqual(["t1", "t2"]);
  expect(channels.size).toBe(0);
});

test("不存在的终端：unmounted terminal_unavailable，通道照常", async () => {
  const { channels } = fakeCore({ t1: [Uint8Array.of(0x41)] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("t9") },
    { kind: "mount", mountId: 2, visible: true, reference: reference("t1") },
  );
  await expect.poll(() => client.output(2)).toBe("41");
  expect(client.records).toContainEqual({
    kind: "unmounted",
    mountId: 1,
    reason: "terminal_unavailable",
  });
  expect(client.ended).toEqual([]);
});

test("core 那头的查看流断了但终端还在：unmounted core_unavailable（可重连）；终端真结束才是 terminal_ended", async () => {
  const { channels } = fakeCore(
    { t1: [Uint8Array.of(0x41)], t2: [Uint8Array.of(0x42)] },
    undefined,
    { t1: "live", t2: "finished" },
  );
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
    { kind: "mount", mountId: 2, visible: true, reference: reference("t2") },
  );
  await expect
    .poll(() =>
      client.records
        .filter((record) => record.kind === "unmounted")
        .sort((a, b) => a.mountId - b.mountId),
    )
    .toEqual([
      { kind: "unmounted", mountId: 1, reason: "core_unavailable" },
      { kind: "unmounted", mountId: 2, reason: "terminal_ended" },
    ]);
  expect(client.ended).toEqual([]);
});

test("非法记录：通道以 protocol_error 结束，不跳过继续", async () => {
  const { channels, released } = fakeCore({ t1: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => client.records.some(({ kind }) => kind === "size")).toBe(true);
  channel.receive(Uint8Array.of(1, 0, 0, 0, 0x7f));
  expect(client.records.at(-1)).toEqual({ kind: "end", reason: "protocol_error" });
  expect(client.ended).toEqual(["protocol_error"]);
  await expect.poll(() => released).toEqual(["t1"]);
});

test("本机主人会话失效：通道以 session_ended 结束", async () => {
  const { channels } = fakeCore({ t1: [] });
  const client = peer();
  const access = ownerAccess();
  channels.open(access, client.transport);
  access.end();
  await expect.poll(() => client.ended).toEqual(["session_ended"]);
  expect(client.records.at(-1)).toEqual({ kind: "end", reason: "session_ended" });
});

// ---- 受信设备：真实 Access ----

function signedProof(
  purpose: ProofPurpose,
  challenge: string,
  key: { privateKey: KeyObject; publicKey: KeyObject },
): DeviceProof {
  const jwk = key.publicKey.export({ format: "jwk" });
  const signature = sign("sha256", Buffer.from(proofMessage(purpose, challenge)), {
    key: key.privateKey,
    dsaEncoding: "ieee-p1363",
  });
  return {
    challenge,
    key: { kty: "EC", crv: "P-256", x: String(jwk.x), y: String(jwk.y) },
    signature: signature.toString("base64url"),
  };
}

/** 真实 Access 上一台经 ticket 接入的受信设备：返回会话与设备钥。 */
async function trustedDevice() {
  const root = mkdtempSync(join(tmpdir(), "sigo-data-channel-"));
  roots.push(root);
  const access = new Access(root);
  const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { ticket } = access.issueTicket();
  const challenge = access.issueChallenge("ticket");
  if (!challenge) throw new Error("拿不到挑战。");
  const redeemed = access.redeemTicket({ ...signedProof("ticket", challenge, key), ticket });
  if (typeof redeemed === "string") throw new Error(`ticket 兑换失败：${redeemed}`);
  const deviceId = access.listDevices()[0]?.id;
  if (!deviceId) throw new Error("没有受信设备。");
  /** 这台设备的会话出示 `observe` 证明。 */
  const observeProof = () => {
    const issued = access.issueChallenge("observe", redeemed.session);
    if (!issued) throw new Error("拿不到挑战。");
    return signedProof("observe", issued, key);
  };
  return { access, root, session: redeemed.session, deviceId, observeProof };
}

function deviceWorkbenchAccess(access: Access, session: string | undefined) {
  return deviceAccess({
    options: { access, watchCore: () => () => undefined },
    session,
  });
}

test("受信设备出示 observe 证明才能打开；撤权时已开通道立即以 access_revoked 结束", async () => {
  const { channels, released } = fakeCore({ t1: [Uint8Array.of(0x41)] });
  const device = await trustedDevice();
  try {
    const workbench = deviceWorkbenchAccess(device.access, device.session);
    // 没有证明、证明不对、没有会话：都打不开。
    expect(channels.authorize(workbench, undefined)).toBe("invalid_request");
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const forged = signedProof(
      "observe",
      device.access.issueChallenge("observe", device.session) ?? "",
      other,
    );
    expect(channels.authorize(workbench, forged)).toBe("invalid_proof");
    expect(
      channels.authorize(deviceWorkbenchAccess(device.access, undefined), device.observeProof()),
    ).toBe("session_required");

    expect(channels.authorize(workbench, device.observeProof())).toBeUndefined();
    const client = peer();
    const channel = channels.open(workbench, client.transport);
    send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
    await expect.poll(() => client.output(1)).toBe("41");

    device.access.revokeLocalDevice(device.deviceId);
    expect(client.ended).toEqual(["access_revoked"]);
    expect(client.records.at(-1)).toEqual({ kind: "end", reason: "access_revoked" });
    await expect.poll(() => released).toEqual(["t1"]);
    // 撤权之后同一会话再出示证明也打不开。
    expect(channels.authorize(workbench, undefined)).toBe("session_required");
  } finally {
    device.access.close();
  }
});

test("另一个进程（sigo devices revoke）撤销设备：已开通道在 100 ms 内以 access_revoked 结束", async () => {
  const { channels } = fakeCore({ t1: [Uint8Array.of(0x41)] });
  const device = await trustedDevice();
  // 命令行在自己的进程里打开同一个状态目录撤销，Companion 这边的 Access 收不到进程内回调。
  const cli = new Access(device.root);
  try {
    const workbench = deviceWorkbenchAccess(device.access, device.session);
    expect(channels.authorize(workbench, device.observeProof())).toBeUndefined();
    const client = peer();
    const channel = channels.open(workbench, client.transport);
    send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
    await expect.poll(() => client.output(1)).toBe("41");

    const revokedAt = performance.now();
    cli.revokeLocalDevice(device.deviceId);
    await expect
      .poll(() => client.ended, { interval: 5, timeout: 2000 })
      .toEqual(["access_revoked"]);
    expect(performance.now() - revokedAt).toBeLessThan(100);
  } finally {
    cli.close();
    device.access.close();
  }
});

test("受信设备的会话到期：通道在到期那一刻以 access_revoked 结束，不靠轮询", async () => {
  vi.useFakeTimers({
    toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"],
  });
  try {
    const { channels } = fakeCore({ t1: [] });
    const device = await trustedDevice();
    try {
      // 会话签发后过半秒才打开通道：按秒轮询的检查会比到期晚半秒。
      vi.advanceTimersByTime(500);
      const workbench = deviceWorkbenchAccess(device.access, device.session);
      const client = peer();
      channels.open(workbench, client.transport);
      vi.advanceTimersByTime(SESSION_LIFETIME_SECONDS * 1000 - 501);
      expect(client.ended).toEqual([]);
      vi.advanceTimersByTime(2);
      expect(client.ended).toEqual(["access_revoked"]);
    } finally {
      device.access.close();
    }
  } finally {
    vi.useRealTimers();
  }
});

// ---- 图片粘贴（SIGO-288，ADR-0027）----

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMQrXj9HwAElgJ4oi6TDwAAAABJRU5ErkJggg==",
  "base64",
);

/** 挂上 t1 并接管，返回通道与新代次。 */
async function takenMount(open: OpenImageLanding) {
  const core = fakeCore({ t1: [] }, open);
  const client = peer();
  const channel = core.channels.open(ownerAccess(), client.transport);
  send(channel, { kind: "mount", mountId: 1, visible: true, reference: reference("t1") });
  await expect.poll(() => client.records.some((record) => record.kind === "control")).toBe(true);
  send(channel, { kind: "take", mountId: 1, takeId: 1, cols: 80, rows: 24 });
  await expect
    .poll(() => client.records.find((record) => record.kind === "control" && record.takeId === 1))
    .toMatchObject({ take: "taken" });
  const taken = client.records.find((record) => record.kind === "control" && record.takeId === 1);
  if (taken?.kind !== "control") throw new Error("没有接管回执。");
  return { ...core, client, channel, epoch: taken.epoch };
}

/** 一张图切成两片 image 记录（首片 40 字节）。 */
function imageRecords(epoch: number, bytes: Buffer, seq = 1, bracketed = true): UpstreamRecord[] {
  const base = { kind: "image", mountId: 1, pasteId: 3, epoch, imageType: "image/png" } as const;
  return [
    {
      ...base,
      seq,
      total: bytes.length,
      offset: 0,
      last: false,
      bracketed,
      data: bytes.subarray(0, 40),
    },
    {
      ...base,
      seq: seq + 1,
      total: bytes.length,
      offset: 40,
      last: true,
      bracketed,
      data: bytes.subarray(40),
    },
  ];
}

const receipts = (records: DownstreamRecord[]) =>
  records.flatMap((record) =>
    record.kind === "input_receipt"
      ? [record.result === "accepted" ? record.seq : `${record.seq}:${record.reason}`]
      : [],
  );

const pasteResult = (records: DownstreamRecord[]) =>
  records.flatMap((record) => (record.kind === "paste" ? [record.result] : []));

test("图片粘贴：分片按序交给同一 core 实例落盘，收齐核对格式后按当前代次写一次带括号的引用路径", async () => {
  const landing = fakeLanding();
  const { channel, client, written, epoch } = await takenMount(landing.open);
  send(channel, ...imageRecords(epoch, png));
  await expect.poll(() => pasteResult(client.records)).toEqual(["done"]);
  // 图片分片与输入一样逐片回执（review B6）。
  expect(receipts(client.records)).toEqual([1, 2]);
  expect(landing.events).toEqual([
    `open t1 pid41 sigo-clipboard.png ${png.length}`,
    "chunk 0+40",
    `chunk 40+${png.length - 40}`,
    "finish",
    "close",
  ]);
  const path = Buffer.from("\x1b[200~'/tmp/core 终端/sigo-clipboard.png'\x1b[201~").toString("hex");
  expect(written.map(({ command }) => command)).toEqual(["resize 80x24", `data ${path}`]);
});

test("图片粘贴：落盘期间收到后续输入就取消，路径不写，后来的按键照常写", async () => {
  const landing = fakeLanding();
  const { channel, client, written, epoch } = await takenMount(landing.open);
  landing.hold();
  send(channel, ...imageRecords(epoch, png));
  await expect.poll(() => landing.events.length).toBe(1);
  send(channel, { kind: "input", mountId: 1, epoch, seq: 7, data: Uint8Array.of(0x78) });
  await expect.poll(() => pasteResult(client.records)).toEqual(["rejected"]);
  landing.release();
  await expect.poll(() => landing.events).toContain("close");
  expect(landing.events).not.toContain("finish");
  expect(written.map(({ command }) => command)).toEqual(["resize 80x24", "data 78"]);
});

test("图片粘贴：客户端取消（paste_cancel）后不写路径；格式不对回 invalid；没有输入权的代次回 rejected", async () => {
  const landing = fakeLanding();
  const { channel, client, written, epoch } = await takenMount(landing.open);
  landing.hold();
  send(channel, ...imageRecords(epoch, png));
  await expect.poll(() => landing.events.length).toBe(1);
  send(channel, { kind: "paste_cancel", mountId: 1, pasteId: 3 });
  await expect.poll(() => pasteResult(client.records)).toEqual(["rejected"]);
  landing.release();

  const broken = Buffer.from(png);
  broken[30] = (broken[30] ?? 0) ^ 0xff;
  send(channel, ...imageRecords(epoch, broken, 3));
  await expect.poll(() => pasteResult(client.records)).toEqual(["rejected", "invalid"]);
  expect(written.map(({ command }) => command)).toEqual(["resize 80x24"]);
});

test("图片分片代次过期或没有输入权：逐片回执被拒并给原因（与输入同一条路），不再借粘贴结果回 rejected", async () => {
  const landing = fakeLanding();
  const { channel, client, written, epoch } = await takenMount(landing.open);
  send(channel, ...imageRecords(epoch + 1, png, 1));
  await expect.poll(() => receipts(client.records)).toEqual(["1:stale_epoch", "2:stale_epoch"]);
  // 被拒后同一张图从头重发（新代次、新序号）照常落盘写路径。
  send(channel, ...imageRecords(epoch, png, 3));
  await expect.poll(() => pasteResult(client.records)).toEqual(["done"]);
  expect(receipts(client.records)).toEqual(["1:stale_epoch", "2:stale_epoch", 3, 4]);
  expect(landing.events.filter((event) => event.startsWith("open"))).toHaveLength(1);
  expect(written).toHaveLength(2);
});

test("挂载后立刻接管（早于第一条控制记录）：等控制投影就绪后照常接管并回执，不静默丢掉", async () => {
  const { channels, written } = fakeCore({ t1: [] });
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("t1") },
    { kind: "take", mountId: 1, takeId: 1, cols: 90, rows: 30 },
  );
  await expect
    .poll(() => client.records.find((record) => record.kind === "control" && record.takeId === 1))
    .toMatchObject({ take: "taken", owner: "self" });
  expect(written.map(({ command }) => command)).toEqual(["resize 90x30"]);
});

test("挂载失败前到的接管：回 unmounted，不留悬而未决的接管", async () => {
  const { channels } = fakeCore({});
  const client = peer();
  const channel = channels.open(ownerAccess(), client.transport);
  send(
    channel,
    { kind: "mount", mountId: 1, visible: true, reference: reference("missing") },
    { kind: "take", mountId: 1, takeId: 1, cols: 90, rows: 30 },
  );
  // 挂载已不在时迟到的接管照常回 unmounted（客户端据此收尾），没有接管回执也不会一直等着。
  await expect
    .poll(() => client.records.find((record) => record.kind === "unmounted"))
    .toEqual({ kind: "unmounted", mountId: 1, reason: "terminal_unavailable" });
  expect(client.records.some((record) => record.kind === "control")).toBe(false);
});

test("中继隧道转发的数据通道路径与子协议与本机数据通道一致（SIGO-293）", () => {
  // 环境 context 不依赖终端 context，中继连接器另声明一份；两边不一致时隧道接不上本机数据通道。
  expect(RELAY_RECORDS_PATH).toBe("/api/terminal/records");
  expect(RELAY_RECORDS_PATH).toBe(TERMINAL_RECORDS_PATH);
  expect(RELAY_RECORDS_PROTOCOL).toBe(TERMINAL_RECORDS_PROTOCOL);
});
