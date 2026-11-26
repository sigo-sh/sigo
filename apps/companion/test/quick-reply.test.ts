import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

import { CoreSessions } from "@sigo/environment/server";
import {
  quickReplyInputSchema,
  type InboxRequest,
  type TerminalControlEvent,
} from "@sigo/terminals/contract";
import { previewRequest, replyToRequest, TerminalControl } from "@sigo/terminals/server";
import { afterEach, expect, test } from "vitest";

// 快速回复的核对与发送经 core 协议替身验证（真实 core 见 tooling/tests/quick-reply.spec.ts）：
// 请求仍为 current 才发送，且只发白名单按键或粘贴文本；过期时一次输入调用都没有，并给出处理者。

const PHONE = { kind: "device", name: "Ada 的 iPhone" } as const;

class FakeCore {
  readonly server: Server;
  /** 收到的 terminal.keys / terminal.send 调用，按顺序。 */
  readonly inputs: { method: string; params: unknown }[] = [];
  status: { state: string } | null = { state: "blocked" };
  statusMs = 5000;
  turn = 2;
  live = true;

  constructor() {
    this.server = createServer((socket) => {
      socket.on("error", () => {});
      createInterface({ input: socket }).on("line", (line) => {
        const { id, method, params } = JSON.parse(line);
        const reply = (result: unknown) =>
          socket.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n");
        if (method === "hello") reply({ core: { id: "core-1" }, generation: 1 });
        else if (method === "terminal.list") reply({ terminals: [this.terminal()] });
        else if (method === "terminal.read")
          reply({ text: "build ok\n\n? 要继续推送吗？\n  1 推送\n  2 先等等   \n\n" });
        else if (method === "terminal.keys" || method === "terminal.send") {
          this.inputs.push({ method, params });
          reply({ status: this.status?.state ?? null, turn: this.turn });
        }
      });
    });
  }

  terminal() {
    return {
      address: "t7",
      name: "probe",
      title: "",
      state: this.live ? "live" : "finished",
      reported: true,
      status: this.status,
      created_ms: 1000,
      status_ms: this.statusMs,
      turn: this.turn,
      parent: null,
      foreground: this.live ? { cwd: "/work" } : null,
    };
  }
}

let root: string | undefined;
let core: FakeCore | undefined;

afterEach(() => {
  core?.server.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

async function start() {
  root = mkdtempSync(join(tmpdir(), "sigo-quick-reply-"));
  const socket = join(root, "core.sock");
  core = new FakeCore();
  core.server.listen(socket);
  await once(core.server, "listening");
  const coreSessions = new CoreSessions([socket]);
  const control = new TerminalControl(coreSessions, "env-1");
  const context = { coreSessions, environmentId: "env-1", control };
  const request: InboxRequest = {
    reference: { environmentId: "env-1", coreId: "core-1", address: "t7" },
    createdAt: 1000,
    turn: 2,
    blockedAt: 5000,
  };
  return { core, control, context, request };
}

const signal = () => AbortSignal.timeout(5000);

test("preview 给出末尾非空行；reply 只发按键白名单与粘贴文本并记下处理者", async () => {
  const { core, control, context, request } = await start();
  await expect(previewRequest(context, request, signal())).resolves.toEqual({
    status: "current",
    tail: ["build ok", "? 要继续推送吗？", "  1 推送", "  2 先等等"],
    agent: { state: "blocked", title: "probe", since: 5000 },
  });

  for (const input of [
    { kind: "key", key: "2" },
    { kind: "key", key: "enter" },
    { kind: "key", key: "esc" },
    { kind: "text", text: "先等等" },
  ] as const)
    await expect(replyToRequest(context, request, input, PHONE, signal())).resolves.toEqual({
      status: "sent",
      agent: { state: "blocked", title: "probe", since: 5000 },
    });
  expect(core.inputs).toEqual([
    { method: "terminal.keys", params: { terminal: "t7", keys: ["2"] } },
    { method: "terminal.keys", params: { terminal: "t7", keys: ["enter"] } },
    { method: "terminal.keys", params: { terminal: "t7", keys: ["esc"] } },
    {
      method: "terminal.send",
      params: { terminal: "t7", text: "先等等", force: true, wait: false },
    },
  ]);
  expect(control.handlerSince(request.reference, request.blockedAt)).toMatchObject({
    holder: PHONE,
    input: { kind: "text", text: "先等等" },
  });
});

test("请求已处理或被替代：不发任何输入，处理者只认请求之后的 Sigo 记录", async () => {
  const { core, control, context, request } = await start();
  // 先经 Sigo 答复（记录时间晚于 blockedAt），之后 agent 空闲。
  await replyToRequest(context, request, { kind: "key", key: "1" }, PHONE, signal());
  core.inputs.length = 0;
  core.status = { state: "idle" };
  core.statusMs = 9000;
  const handled = await replyToRequest(
    context,
    request,
    { kind: "key", key: "2" },
    PHONE,
    signal(),
  );
  expect(handled).toMatchObject({
    status: "handled",
    agent: { state: "idle", title: "probe", since: 9000 },
    handler: { holder: PHONE, input: { kind: "key", key: "1" } },
  });
  await expect(previewRequest(context, request, signal())).resolves.toEqual(handled);

  // 新一轮 blocked：旧请求 superseded；新请求之前的记录对不上，处理者为 null（「已在别处处理」）。
  core.status = { state: "blocked" };
  core.statusMs = Date.now() + 60_000;
  await expect(
    replyToRequest(context, request, { kind: "key", key: "2" }, PHONE, signal()),
  ).resolves.toMatchObject({ status: "superseded" });
  const next = { ...request, blockedAt: core.statusMs };
  core.status = { state: "idle" };
  await expect(
    replyToRequest(context, next, { kind: "key", key: "2" }, PHONE, signal()),
  ).resolves.toMatchObject({ status: "handled", handler: null });

  // 终端结束：terminal_unavailable，记录随终端删除。
  core.live = false;
  await expect(
    replyToRequest(context, request, { kind: "key", key: "2" }, PHONE, signal()),
  ).resolves.toEqual({ status: "terminal_unavailable", agent: null, handler: expect.anything() });
  control.retainRecords([]);
  expect(control.handlerSince(request.reference, 0)).toBeNull();
  expect(core.inputs).toEqual([]);
});

test("按键白名单与单行文本之外的输入都被拒绝", () => {
  for (const key of ["1", "5", "9", "enter", "esc"])
    expect(quickReplyInputSchema.safeParse({ kind: "key", key }).success).toBe(true);
  for (const input of [
    { kind: "key", key: "0" },
    { kind: "key", key: "x" },
    { kind: "key", key: "ctrl+c" },
    { kind: "key", key: "tab" },
    { kind: "key", key: "up" },
    { kind: "key", key: "1", extra: true },
    { kind: "text", text: "" },
    { kind: "text", text: "  " },
    { kind: "text", text: "a\nb" },
    { kind: "text", text: "a\rb" },
    { kind: "text", text: "\u001b[A" },
    { kind: "text", text: "\u0003" },
    { kind: "text", text: "\u007f" },
    // C1：U+009B 是单字节 CSI，U+0085 是 NEL。
    { kind: "text", text: "a\u009b2J" },
    { kind: "text", text: "a\u0085b" },
    { kind: "text", text: "\u0080" },
    { kind: "text", text: "\u009f" },
    // 行 / 段分隔符。
    { kind: "text", text: "a\u2028b" },
    { kind: "text", text: "a\u2029b" },
    // bidi 控制符：嵌入、覆盖、隔离与方向标记。
    { kind: "text", text: "a\u202eb" },
    { kind: "text", text: "a\u202ab" },
    { kind: "text", text: "a\u2066b" },
    { kind: "text", text: "a\u2069b" },
    { kind: "text", text: "a\u200fb" },
    { kind: "text", text: "a\u061cb" },
    { kind: "text", text: "a".repeat(1001) },
    { kind: "data", data: "MQ==" },
  ])
    expect({ input, accepted: quickReplyInputSchema.safeParse(input).success }).toEqual({
      input,
      accepted: false,
    });
  for (const text of ["先等我在 Android 上测完", "café ½ — “引号” 😀", "\u00a0不换行空格"])
    expect(quickReplyInputSchema.safeParse({ kind: "text", text }).success).toBe(true);
});

const COMPUTER = { kind: "computer" } as const;

/** 以一条查看流看着请求所在终端，返回它收到的最新控制事件。 */
function watchControl(control: TerminalControl, request: InboxRequest) {
  const events: TerminalControlEvent[] = [];
  const stop = control.watch(request.reference, "session-1", (event) => events.push(event));
  return {
    stop,
    last: () => events.at(-1)!,
  };
}

test("快速回复送不到时持有者不变：查看者仍看到「这台电脑」，也不记处理者", async () => {
  const { core, control, request } = await start();
  control.setComputerControl(request.reference, true);
  const viewer = watchControl(control, request);
  expect(viewer.last()).toMatchObject({ owner: "other", holder: COMPUTER });
  core.live = false;
  await expect(
    control.reply(request.reference, PHONE, { kind: "key", key: "1" }, signal()),
  ).resolves.toBe("unavailable");
  expect(viewer.last()).toMatchObject({ owner: "other", holder: COMPUTER });
  expect(control.handlerSince(request.reference, 0)).toMatchObject({ holder: COMPUTER });
  expect(core.inputs).toEqual([]);
  viewer.stop();
});

test("快速回复送达后才转为手机在操作", async () => {
  const { core, control, request } = await start();
  const viewer = watchControl(control, request);
  expect(viewer.last()).toMatchObject({ owner: "none" });
  await expect(
    control.reply(request.reference, PHONE, { kind: "key", key: "1" }, signal()),
  ).resolves.toBe("sent");
  expect(viewer.last()).toMatchObject({ owner: "other", holder: PHONE });
  expect(core.inputs).toHaveLength(1);
  viewer.stop();
});

test("接管失败时「这台电脑」的持有仍在", async () => {
  const { core, control, request } = await start();
  control.setComputerControl(request.reference, true);
  const viewer = watchControl(control, request);
  const { streamId, generation } = viewer.last();
  core.live = false;
  await expect(
    control.take("session-1", { streamId, generation }, { cols: 80, rows: 24 }, PHONE),
  ).resolves.toBe("unavailable");
  expect(viewer.last()).toMatchObject({ owner: "other", holder: COMPUTER });
  viewer.stop();
});

test("设备持有者变了才告知同机桌面：快速回复送达后是手机，这台电脑接回后放下", async () => {
  const { context, request } = await start();
  const announced: unknown[] = [];
  const control = new TerminalControl(context.coreSessions, "env-1", {
    onDeviceControl: (target, holder) => announced.push({ target, holder }),
  });
  const target = { coreId: "core-1", address: "t7" };
  // 没有查看流时快速回复也要告知。
  await expect(
    control.reply(request.reference, PHONE, { kind: "key", key: "1" }, signal()),
  ).resolves.toBe("sent");
  expect(announced).toEqual([{ target, holder: PHONE }]);
  // 有查看流打开、代次变化都不重复告知同一个持有者。
  const viewer = watchControl(control, request);
  await control.reply(request.reference, PHONE, { kind: "key", key: "1" }, signal());
  expect(announced).toHaveLength(1);
  // 这台电脑接回：不再有设备在操作。
  control.setComputerControl(request.reference, true);
  expect(announced).toEqual([
    { target, holder: PHONE },
    { target, holder: null },
  ]);
  viewer.stop();
});

test("桌面一侧收到设备接管：查看者看到设备名；设备放下后回到无人操作，不动这台电脑的持有", async () => {
  const { control, request } = await start();
  const viewer = watchControl(control, request);
  control.setDeviceControl(request.reference, PHONE);
  expect(viewer.last()).toMatchObject({ owner: "other", holder: PHONE });
  control.setDeviceControl(request.reference, null);
  expect(viewer.last()).toMatchObject({ owner: "none" });
  // 「这台电脑」持有时，设备放下的消息不改它。
  control.setComputerControl(request.reference, true);
  const before = viewer.last();
  control.setDeviceControl(request.reference, null);
  expect(viewer.last()).toBe(before);
  expect(before).toMatchObject({ owner: "other", holder: COMPUTER });
  viewer.stop();
});

test("没有查看流时持有者变化也告知：这台电脑接回后，同一台设备再次快速回复仍告知桌面", async () => {
  const { context, request } = await start();
  const announced: unknown[] = [];
  const control = new TerminalControl(context.coreSessions, "env-1", {
    onDeviceControl: (target, holder) => announced.push({ target, holder }),
  });
  const target = { coreId: "core-1", address: "t7" };
  await control.reply(request.reference, PHONE, { kind: "key", key: "1" }, signal());
  control.setComputerControl(request.reference, true);
  await control.reply(request.reference, PHONE, { kind: "key", key: "2" }, signal());
  expect(announced).toEqual([
    { target, holder: PHONE },
    { target, holder: null },
    { target, holder: PHONE },
  ]);
  // 设备放下（经 #remote 记下的持有被清掉）同样告知，之后这台电脑放下不再重复告知。
  control.setDeviceControl(request.reference, null);
  control.setComputerControl(request.reference, false);
  expect(announced.slice(3)).toEqual([{ target, holder: null }]);
});
