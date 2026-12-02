import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  applyEnvironmentStreamEvent,
  companionStatusSchema,
  coreLogSchema,
  coreStateSchema,
  ENVIRONMENT_STREAM_PATH,
  environmentStreamEventSchema,
  type EnvironmentProjectionState,
  type EnvironmentStreamEvent,
} from "../../../contexts/environment/src/contract.ts";
import {
  layoutEditSchema,
  layoutSnapshotSchema,
  layoutStreamEventSchema,
  type LayoutStreamEvent,
} from "../../../contexts/layout/src/contract.ts";
import {
  applyInboxEvent,
  controlReceiptSchema,
  HERDR_SEEN_LABEL,
  inboxEntryIdentity,
  inboxEventSchema,
  terminalDirectorySchema,
  terminalInboxSchema,
  terminalObserveEventSchema,
  type TerminalControlEvent,
  type TerminalInbox,
  type TerminalReference,
} from "../../../contexts/terminals/src/contract.ts";
import { cleanUp, coreRpc, layoutRpc, startCore, type FixtureAgent } from "../core-fixture.ts";
import { ACCESS_CASES } from "./access-cases.ts";
import type {
  ContractCaseId,
  ContractCore,
  ContractEnvironment,
  ContractStream,
  WorkbenchClient,
  WorkbenchTransport,
} from "./harness.ts";

// 工作台 API 契约用例：只写这一份，按传输参数化（workbench-contract.spec.ts 逐个登记）。
// 断言只看外部行为：状态码与错误码、回复和流的线上形状、core 探针读数（`grid` / `keys`，真实 core 另有 `pid`）。
// 每个传输一个 core、一个环境；用例按顺序共用它们，各自读当前状态，不依赖前一个用例留下的值。

const hc = process.env.SIGO_TEST_HC;
const PROBE = "contract-probe";
const SPACE = "sp-contract";
/** 夹具 t7 上报的 Agent 状态：Inbox 里出现一条可标记的条目。真实 core 的探针不上报 Agent 状态。 */
const AGENT: FixtureAgent = { state: "done", createdMs: 1_000, statusMs: 2_000, turn: 1 };

export interface Context {
  env: ContractEnvironment;
  /** 传输使用的身份名（本机主人 / 受信设备）。 */
  identity: string;
  /** 这个身份要不要为工作台接口提交设备证明；403 用例按能力分支，不比对展示名。 */
  proofRequired: boolean;
  /** 读目录用的那个客户端；新增用例复用它，避免多签一次设备 grant 撞上中继限流。 */
  setupClient: WorkbenchClient;
  core: ContractCore;
  /** 第一次读目录得到的 core id（夹具是探针名，真实 core 由 core 生成）。 */
  coreId: string;
  reference: (address: string) => TerminalReference;
  /** 传输不转发终端字节（桌面协议）：查看流带 `output: false`，只要尺寸与控制事件。 */
  controlOnly: boolean;
}

export interface ContractCase {
  id: ContractCaseId;
  title: string;
  /** 需要同时保持两个独立客户端。 */
  multiClient?: boolean;
  /** 要经 HTTP 收发终端字节（画面字节或输入）；传输不转发终端字节时跳过。 */
  terminalBytes?: true;
  /** 只能在协议夹具上跑的原因（真实 core 下跳过）。 */
  fixtureOnly?: string;
  run(context: Context): Promise<void>;
}

const hex = (text: string) => Buffer.from(text).toString("hex");
const base64 = (text: string) => Buffer.from(text).toString("base64");

function isControl(event: unknown): event is TerminalControlEvent {
  const parsed = terminalObserveEventSchema.safeParse(event);
  return parsed.success && parsed.data.kind === "control";
}

function controlOf(owner: TerminalControlEvent["owner"]) {
  return (event: unknown): event is TerminalControlEvent =>
    isControl(event) && event.owner === owner;
}

/** 打开 t7 的查看流，读到第一条控制事件（拿到接管要用的 streamId 与代次）。 */
async function observe(client: WorkbenchClient, context: Context, address = "t7") {
  const stream = await client.stream("/api/observe", {
    reference: context.reference(address),
    ...(context.controlOnly && { output: false }),
  });
  expect(stream.status, JSON.stringify(stream.body)).toBe(200);
  const control = await stream.until(isControl);
  return { stream, control };
}

async function take(
  client: WorkbenchClient,
  control: TerminalControlEvent,
  grid: { cols: number; rows: number },
) {
  const reply = await client.request("/api/terminal/control", {
    streamId: control.streamId,
    generation: control.generation,
    grid,
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return controlReceiptSchema.parse(reply.body);
}

function input(
  client: WorkbenchClient,
  control: TerminalControlEvent,
  receipt: { generation: string; receipt: string },
  command: object,
) {
  return client.request("/api/terminal/input", {
    streamId: control.streamId,
    generation: receipt.generation,
    receipt: receipt.receipt,
    command,
  });
}

async function readLayout(client: WorkbenchClient, coreId: string) {
  const reply = await client.request("/api/layout", { coreId });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return layoutSnapshotSchema.parse(reply.body);
}

function editLayout(client: WorkbenchClient, coreId: string, version: number, intent: object) {
  // 经线上 schema 解析，确保发出去的就是环境认得的形状。
  return client.request("/api/layout/edit", layoutEditSchema.parse({ coreId, version, intent }));
}

/** 在契约 Space 里新建一个跑长命令的终端，返回它的地址。 */
async function createTerminal(client: WorkbenchClient, coreId: string, name: string) {
  const before = await readLayout(client, coreId);
  const reply = await editLayout(client, coreId, before.version, {
    kind: "create-terminal",
    id: randomUUID(),
    placement: { kind: "tab", spaceId: SPACE },
    run: { kind: "command", command: "sleep 600" },
    worktree: null,
    name,
  });
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  const { snapshot } = reply.body as { snapshot: unknown };
  const after = layoutSnapshotSchema.parse(snapshot);
  const tab = after.value?.spaces
    .find(({ id }) => id === SPACE)
    ?.tabs.find((each) => each.name === name);
  const terminal = JSON.stringify(tab?.root).match(/"terminal":"([^"]+)"/)?.[1];
  if (!terminal) throw new Error("新标签里没有新终端。");
  return terminal;
}

async function inboxUntil(
  stream: ContractStream,
  inbox: TerminalInbox | undefined,
  match: (inbox: TerminalInbox) => boolean,
) {
  let current = inbox;
  while (!current || !match(current)) {
    const event = await stream.next();
    if (event === undefined) throw new Error("Inbox 流提前结束。");
    current = applyInboxEvent(current, inboxEventSchema.parse(event));
  }
  return current;
}

export const CONTRACT_CASES: readonly ContractCase[] = [
  {
    id: "directory",
    title: "终端目录：列出本环境、core 与运行中的探针终端",
    async run({ env, coreId }) {
      const client = await env.client("contract-directory");
      const reply = await client.request("/api/terminals");
      expect(reply.status).toBe(200);
      const directory = terminalDirectorySchema.parse(reply.body);
      expect(directory.environmentId).toBe(env.environmentId);
      const core = directory.cores.find((each) => each.coreId === coreId);
      expect(core?.terminals).toContainEqual(
        expect.objectContaining({ address: "t7", name: PROBE, state: "live" }),
      );
    },
  },
  {
    id: "environment-stream",
    title: "统一环境投影流：首帧带版本快照、增量推送创建/退出、重连收新快照并校验权限",
    async run({ setupClient: client, core, coreId, proofRequired }) {
      // 受信设备不带 directory 证明被拒（403）；本机主人不带证明照常建立。
      if (proofRequired) expect(await client.probe(ENVIRONMENT_STREAM_PATH)).toBe(403);

      const stream = await client.stream(ENVIRONMENT_STREAM_PATH);
      expect(stream.status, JSON.stringify(stream.body)).toBe(200);
      const first = environmentStreamEventSchema.parse(await stream.next());
      expect(first.kind).toBe("snapshot");
      let projected: EnvironmentProjectionState | undefined = applyEnvironmentStreamEvent(
        undefined,
        first,
      ).state;
      expect(projected?.revision).toBeGreaterThanOrEqual(1);
      expect(projected?.generation).toBeGreaterThanOrEqual(1);
      expect(projected?.localCore.state).toBe("connected");
      expect(
        projected?.directory.cores.find((each) => each.coreId === coreId)?.terminals,
      ).toContainEqual(expect.objectContaining({ address: "t7", state: "live" }));

      // 创建并随后结束一个临时终端：流按顺序推送创建与退出状态。
      const createdAddress = await createTerminal(
        client,
        coreId,
        `流推送-${randomUUID().slice(0, 6)}`,
      );
      const waitProjection = async (
        match: (state: EnvironmentProjectionState) => boolean,
        timeoutMs = 10_000,
      ) => {
        const deadline = Date.now() + timeoutMs;
        while (!projected || !match(projected)) {
          const raw = await stream.next(Math.max(1, deadline - Date.now()));
          if (raw === undefined) throw new Error("环境投影流提前结束。");
          const ev: EnvironmentStreamEvent = environmentStreamEventSchema.parse(raw);
          const applied = applyEnvironmentStreamEvent(projected, ev);
          expect(applied.resyncRequired).toBe(false);
          projected = applied.state;
        }
        return projected;
      };

      const afterCreate = await waitProjection((state) =>
        Boolean(
          state.directory.cores
            .find((each) => each.coreId === coreId)
            ?.terminals.some((t) => t.address === createdAddress && t.state === "live"),
        ),
      );
      expect(afterCreate.revision).toBeGreaterThan(first.revision);

      const killed = await coreRpc(core.socketPath, "terminal.kill", { terminal: createdAddress });
      expect(killed.error).toBeUndefined();
      await waitProjection((state) =>
        Boolean(
          state.directory.cores
            .find((each) => each.coreId === coreId)
            ?.terminals.some((t) => t.address === createdAddress && t.state === "finished"),
        ),
      );
      await stream.close();

      // 重连后首帧立即收到最新快照。
      const reconnected = await client.stream(ENVIRONMENT_STREAM_PATH);
      expect(reconnected.status, JSON.stringify(reconnected.body)).toBe(200);
      const reconnectedFirst = environmentStreamEventSchema.parse(await reconnected.next());
      expect(reconnectedFirst.kind).toBe("snapshot");
      if (reconnectedFirst.kind === "snapshot") {
        expect(
          reconnectedFirst.directory.cores.find((each) => each.coreId === coreId)?.terminals,
        ).toContainEqual(expect.objectContaining({ address: createdAddress, state: "finished" }));
      }
      await reconnected.close();
    },
  },
  {
    id: "observe",
    title: "画面流：先给 PTY 尺寸，再给控制状态和画面字节",
    terminalBytes: true,
    async run(context) {
      const client = await context.env.client("contract-observe");
      const stream = await client.stream("/api/observe", { reference: context.reference("t7") });
      expect(stream.status).toBe(200);
      const first = terminalObserveEventSchema.parse(await stream.next());
      expect(first.kind).toBe("resize");
      const seen = [first];
      let painted = "";
      while (!painted.includes("KEYS[") || !seen.some(isControl)) {
        const event = terminalObserveEventSchema.parse(await stream.next());
        seen.push(event);
        if (event.kind === "data") painted += Buffer.from(event.data, "base64").toString();
      }
      await stream.close();
    },
  },
  {
    id: "observe-missing",
    title: "查看不存在的终端：404 terminal_unavailable",
    async run(context) {
      const client = await context.env.client("contract-missing");
      const stream = await client.stream("/api/observe", {
        reference: context.reference("t999"),
        ...(context.controlOnly && { output: false }),
      });
      expect({ status: stream.status, body: stream.body }).toEqual({
        status: 404,
        body: { error: "terminal_unavailable" },
      });
    },
  },
  {
    id: "terminal-bytes",
    title:
      "不带输出的查看流只给尺寸与控制事件；不转发终端字节的传输拒绝 HTTP 输入与带输出的查看流（404）",
    async run(context) {
      // 复用 take-and-input 的客户端名：中继按 IP 限制授权次数，这条用例不再多授权一台设备。
      const client = await context.env.client("contract-input");
      const stream = await client.stream("/api/observe", {
        reference: context.reference("t7"),
        output: false,
      });
      expect(stream.status).toBe(200);
      const first = terminalObserveEventSchema.parse(await stream.next());
      expect(first.kind).toBe("resize");
      const control = await stream.until(isControl);
      // 换个尺寸让探针重画：带输出的流此时必然收到画面字节，不带输出的流只收到新的尺寸。
      const receipt = await take(client, control, { cols: 83, rows: 27 });
      await expect.poll(async () => (await context.core.probe()).grid).toEqual([83, 27]);
      const resized = await stream.until(
        (event): event is { kind: "resize"; cols: number; rows: number } => {
          const parsed = terminalObserveEventSchema.safeParse(event);
          expect(parsed.success && parsed.data.kind).not.toBe("data");
          return parsed.success && parsed.data.kind === "resize" && parsed.data.cols === 83;
        },
      );
      expect(resized.rows).toBe(27);
      await stream.close();
      if (!context.controlOnly) return;
      const bare = await client.stream("/api/observe", { reference: context.reference("t7") });
      expect(bare.status).toBe(404);
      await bare.close().catch(() => undefined);
      const typed = await input(client, control, receipt, { kind: "data", data: base64("x") });
      expect(typed.status).toBe(404);
      expect((await context.core.probe()).keys).not.toContain(hex("x"));
    },
  },
  {
    id: "take-and-input",
    title: "首次输入即接管：接管带 PTY 尺寸，输入和改尺寸落到探针",
    terminalBytes: true,
    async run(context) {
      const client = await context.env.client("contract-input");
      const before = await context.core.probe();
      const { stream, control } = await observe(client, context);
      const receipt = await take(client, control, { cols: 97, rows: 31 });
      await expect.poll(async () => (await context.core.probe()).grid).toEqual([97, 31]);
      await stream.until(controlOf("self"));

      const token = `in-${randomUUID().slice(0, 8)}`;
      const sent = await input(client, control, receipt, { kind: "data", data: base64(token) });
      expect({ status: sent.status, body: sent.body }).toEqual({
        status: 200,
        body: { accepted: true },
      });
      await expect.poll(async () => (await context.core.probe()).keys).toContain(hex(token));

      const resized = await input(client, control, receipt, { kind: "resize", cols: 88, rows: 22 });
      expect(resized.status).toBe(200);
      await expect.poll(async () => (await context.core.probe()).grid).toEqual([88, 22]);
      // 接管和输入落在同一个程序上（真实 core 的探针 pid 不变；夹具没有 pid）。
      expect((await context.core.probe()).pid).toBe(before.pid);
      await stream.close();
    },
  },
  {
    id: "input-core-stamp",
    title: "输入回执带 core 收到输入的时间戳（按键延迟追踪的 core 点位，SIGO-176）",
    terminalBytes: true,
    async run(context) {
      // 复用 take-and-input 的客户端名：中继按 IP 限制授权次数，这条用例不再多授权一台设备。
      const client = await context.env.client("contract-input");
      const { stream, control } = await observe(client, context);
      const receipt = await take(client, control, { cols: 90, rows: 30 });
      await stream.until(controlOf("self"));
      const before = Date.now();
      const sent = await input(client, control, receipt, { kind: "data", data: base64("t") });
      const after = Date.now();
      expect(sent.status).toBe(200);
      // 墙钟毫秒（带小数）：落在这次请求发出与回复到达之间，渲染端据此换算到自己的时基。
      // 容差 2ms：stamp 是别的进程取的亚毫秒墙钟，Date.now 取整到毫秒，两边各差不到 1ms（1ms 容差实测偶发超 0.1–0.3ms）。
      const stamp = Number(sent.headers.get("x-sigo-core-at"));
      expect(stamp).toBeGreaterThanOrEqual(before - 2);
      expect(stamp).toBeLessThanOrEqual(after + 2);
      await stream.close();
    },
  },
  {
    id: "contention",
    title: "多客户端争抢：后接管的一方拿到输入权，先接管的一方输入 409 并看到接手者",
    terminalBytes: true,
    multiClient: true,
    async run(context) {
      const a = await context.env.client("contract-a");
      const b = await context.env.client("contract-b");
      const left = await observe(a, context);
      const right = await observe(b, context);
      const first = await take(a, left.control, { cols: 90, rows: 30 });
      const seenByB = await right.stream.until(controlOf("other"));
      expect(seenByB.holder).toEqual(a.holder);

      // b 用自己流上最新的代次接管。
      const second = await take(b, seenByB, { cols: 70, rows: 20 });
      await expect.poll(async () => (await context.core.probe()).grid).toEqual([70, 20]);
      const seenByA = await left.stream.until(
        (event): event is TerminalControlEvent =>
          controlOf("other")(event) && JSON.stringify(event.holder) === JSON.stringify(b.holder),
      );
      expect(seenByA.holder).toEqual(b.holder);

      const stale = await input(a, left.control, first, { kind: "data", data: base64("lost") });
      expect({ status: stale.status, body: stale.body }).toEqual({
        status: 409,
        body: { error: "control_changed" },
      });
      const token = `b-${randomUUID().slice(0, 8)}`;
      const sent = await input(b, seenByB, second, { kind: "data", data: base64(token) });
      expect(sent.status).toBe(200);
      await expect.poll(async () => (await context.core.probe()).keys).toContain(hex(token));
      await left.stream.close();
      await right.stream.close();
    },
  },
  {
    id: "inbox-stream-mark",
    title: "Inbox 流与标记：先给快照，确认已完成轮次后流里这一条归入空闲",
    fixtureOnly: "真实 core 的探针不上报 Agent 状态，Inbox 里没有可标记的条目",
    async run(context) {
      const client = await context.env.client("contract-inbox");
      const stream = await client.stream("/api/inbox/stream");
      expect(stream.status, JSON.stringify(stream.body)).toBe(200);
      const first = inboxEventSchema.parse(await stream.next());
      expect(first.kind).toBe("snapshot");
      const isProbe = (entry: { reference: TerminalReference }) =>
        entry.reference.address === "t7" && entry.reference.coreId === context.coreId;
      const listed = await inboxUntil(stream, applyInboxEvent(undefined, first), (inbox) =>
        inbox.entries.some(isProbe),
      );
      const entry = listed.entries.find(isProbe);
      if (!entry) throw new Error("Inbox 里没有探针终端。");
      expect(entry).toMatchObject({ state: "done", group: "done", mark: { read: false } });

      const marked = await client.request("/api/inbox/mark", {
        mark: { action: "read", entry: inboxEntryIdentity(entry) },
      });
      expect({ status: marked.status, body: marked.body }).toEqual({
        status: 200,
        body: { marked: true },
      });
      const updated = await inboxUntil(stream, listed, (inbox) =>
        inbox.entries.some((item) => isProbe(item) && item.group === "idle" && item.mark.read),
      );
      expect(updated.entries.find(isProbe)?.state).toBe("done");
      const facts = await coreRpc(context.core.socketPath, "terminal.get", { terminal: "t7" });
      expect(facts.result).toMatchObject({ labels: { [HERDR_SEEN_LABEL]: String(entry.turn) } });
      await stream.close();
    },
  },
  {
    id: "inbox-snapshot",
    title: "Inbox 快照：/api/inbox 回当前 Inbox",
    async run({ env }) {
      const client = await env.client("contract-inbox-snapshot");
      const reply = await client.request("/api/inbox");
      expect(reply.status, JSON.stringify(reply.body)).toBe(200);
      terminalInboxSchema.parse(reply.body);
    },
  },
  {
    id: "layout-conflict",
    title: "布局读写：按版本写入，过期版本 409 并带当前快照",
    async run({ env, coreId }) {
      const client = await env.client("contract-layout");
      const before = await readLayout(client, coreId);
      const name = `契约-${randomUUID().slice(0, 6)}`;
      const written = await editLayout(client, coreId, before.version, {
        kind: "rename",
        spaceId: SPACE,
        name,
      });
      expect(written.status, JSON.stringify(written.body)).toBe(200);
      const { snapshot } = written.body as { snapshot: unknown };
      const current = layoutSnapshotSchema.parse(snapshot);
      expect(current.version).toBeGreaterThan(before.version);

      const stale = await editLayout(client, coreId, before.version, {
        kind: "rename",
        spaceId: SPACE,
        name: "过期的名字",
      });
      expect(stale.status).toBe(409);
      const conflict = layoutSnapshotSchema.parse(stale.body);
      expect(conflict.version).toBe(current.version);
      expect(conflict.value?.spaces.find(({ id }) => id === SPACE)?.name).toBe(name);
    },
  },
  {
    id: "layout-watch",
    title: "布局推送：多条流与 Inbox 共用 core 订阅，外部写入后收到新快照",
    async run({ setupClient: client, core, coreId, proofRequired }) {
      // 受信设备不带证明会被拒；本机主人由传输层证明身份，不带证明也照常进入。
      if (proofRequired) expect(await client.probe("/api/layout/watch", { coreId })).toBe(403);

      // Companion 的 Inbox 持有一条布局订阅，供 Agent 投影判断窗格归属（真实 core 无法在服务端计数，仅协议夹具断言）。
      const canCountSubscribers = core.documentSubscribers?.() !== undefined;
      if (canCountSubscribers) await expect.poll(() => core.documentSubscribers?.()).toBe(1);

      // 同一个 core 开两条并发流，继续共用 Inbox 已建立的 core 订阅。
      const [firstStream, secondStream] = await Promise.all([
        client.stream("/api/layout/watch", { coreId }),
        client.stream("/api/layout/watch", { coreId }),
      ]);
      expect(firstStream.status, JSON.stringify(firstStream.body)).toBe(200);
      expect(secondStream.status, JSON.stringify(secondStream.body)).toBe(200);

      // 首帧必须等于这一刻 core 的文档：不能拿 hub 里过期的 latest 冒充。
      const current = (await layoutRpc(core.socketPath, "doc.get")).result as {
        version: number;
        value: { spaces: unknown[] } | null;
      };
      const [rawFirst, rawSecond] = await Promise.all([firstStream.next(), secondStream.next()]);
      const first = layoutStreamEventSchema.parse(rawFirst);
      const second = layoutStreamEventSchema.parse(rawSecond);
      expect(first.snapshot).toEqual(current);
      expect(second.snapshot).toEqual(current);

      // 多订阅者共用一条上游：不是每个 HTTP 流各开一条。
      if (canCountSubscribers) await expect.poll(() => core.documentSubscribers?.()).toBe(1);

      // 外部客户端（Herdr App / rodeo）直接写 core 的文档：两条流都收到同一新版本。
      await layoutRpc(core.socketPath, "doc.set", {
        version: current.version,
        value: { ...(current.value ?? { spaces: [] }), futureLayout: { keep: true } },
      });
      const newer = (event: unknown): event is LayoutStreamEvent => {
        const parsed = layoutStreamEventSchema.safeParse(event);
        return parsed.success && parsed.data.snapshot.version > current.version;
      };
      const [nextFirst, nextSecond] = await Promise.all([
        firstStream.until(newer, 5_000),
        secondStream.until(newer, 5_000),
      ]);
      expect(nextFirst.snapshot.version).toBe(current.version + 1);
      expect(nextSecond.snapshot).toEqual(nextFirst.snapshot);
      expect(nextFirst.snapshot.value).toMatchObject({ futureLayout: { keep: true } });

      // HTTP 流都关闭后 Inbox 仍需要这条共享订阅，最后一位订阅者释放由 hub 单测覆盖。
      await firstStream.close();
      if (canCountSubscribers) await expect.poll(() => core.documentSubscribers?.()).toBe(1);
      await secondStream.close();
      if (canCountSubscribers) await expect.poll(() => core.documentSubscribers?.()).toBe(1);

      const missing = await client.request("/api/layout/watch", { coreId: "missing-core" });
      expect(missing.status).toBe(404);
      // 501 只在「有路由但环境没有文档通知」时出现；真实 Companion 总有 watch，契约层造不出这个环境，
      // 由 apps/companion/test/layout-watch.test.ts 的 handler 用例覆盖。
    },
  },
  {
    id: "create-terminal",
    title: "新建终端：core 起新终端并写进布局，目录里能看到它",
    async run({ env, coreId }) {
      const client = await env.client("contract-create");
      const address = await createTerminal(client, coreId, `新建-${randomUUID().slice(0, 6)}`);
      const directory = terminalDirectorySchema.parse(
        (await client.request("/api/terminals")).body,
      );
      expect(directory.cores.find((each) => each.coreId === coreId)?.terminals).toContainEqual(
        expect.objectContaining({ address, state: "live" }),
      );
    },
  },
  {
    id: "rerun",
    title: "重跑：已结束的终端按原命令起新终端，布局里的窗格改显示它",
    async run({ env, core, coreId, reference }) {
      const client = await env.client("contract-rerun");
      const address = await createTerminal(client, coreId, `重跑-${randomUUID().slice(0, 6)}`);
      const killed = await coreRpc(core.socketPath, "terminal.kill", { terminal: address });
      expect(killed.error).toBeUndefined();
      const reply = await client.request("/api/terminal/rerun", { reference: reference(address) });
      expect(reply.status, JSON.stringify(reply.body)).toBe(200);
      const { address: next } = reply.body as { address: string };
      expect(next).not.toBe(address);
      const layout = JSON.stringify((await readLayout(client, coreId)).value);
      expect(layout).toContain(`"terminal":"${next}"`);
      expect(layout).not.toContain(`"terminal":"${address}"`);
    },
  },
  {
    id: "unknown-endpoint",
    title: "未知接口：404 not_found",
    async run({ env }) {
      const client = await env.client("contract-unknown");
      const reply = await client.request("/api/nope");
      expect({ status: reply.status, body: reply.body }).toEqual({
        status: 404,
        body: { error: "not_found" },
      });
    },
  },
  {
    id: "handoff-report",
    title: "接力上报：本机主人能报焦点与离开状态，受信设备没有这组接口（404）",
    async run({ env, coreId }) {
      const client = await env.client("contract-handoff");
      const owner = client.holder.kind === "computer";
      const focus = await client.request("/api/handoff/focus", {
        terminal: { coreId, address: "t7" },
        since: Date.now(),
      });
      const presence = await client.request("/api/handoff/presence", {
        away: false,
        at: Date.now(),
      });
      const invalid = await client.request("/api/handoff/focus", { terminal: "t7" });
      expect([focus, presence, invalid].map(({ status, body }) => ({ status, body }))).toEqual(
        owner
          ? [
              { status: 200, body: { reported: true } },
              { status: 200, body: { reported: true } },
              { status: 400, body: { error: "invalid_request" } },
            ]
          : [
              { status: 404, body: { error: "not_found" } },
              { status: 404, body: { error: "not_found" } },
              { status: 404, body: { error: "not_found" } },
            ],
      );
    },
  },
  {
    id: "oversized-body",
    title: "请求体超过 4096 字节：413 payload_too_large，不处理",
    async run({ env, coreId }) {
      const client = await env.client("contract-oversized");
      const reply = await client.requestText(
        "/api/layout",
        JSON.stringify({ coreId, padding: "x".repeat(5000) }),
      );
      expect({ status: reply.status, body: reply.body }).toEqual({
        status: 413,
        body: { error: "payload_too_large" },
      });
    },
  },
  {
    id: "core-choice",
    title: "core 选择与连接日志：本机主人读来源与候选、改选、看日志，受信设备 403 owner_only",
    async run({ env, core, coreId }) {
      const client = await env.client("contract-core");
      const replies = {
        state: await client.request("/api/core"),
        select: await client.request("/api/core/select", { socket: core.socketPath }),
        invalid: await client.request("/api/core/select", { socket: 42 }),
        log: await client.request("/api/core/log"),
      };
      if (client.holder.kind !== "computer") {
        for (const reply of Object.values(replies))
          expect({ status: reply.status, body: reply.body }).toEqual({
            status: 403,
            body: { error: "owner_only" },
          });
        return;
      }
      expect(replies.state.status, JSON.stringify(replies.state.body)).toBe(200);
      // 契约环境的 core 由启动参数固定：来源是 explicit，改选一律 explicit，不写选择。
      expect(coreStateSchema.parse(replies.state.body).current).toEqual({
        source: { kind: "explicit", sockets: [core.socketPath] },
        state: "reachable",
        coreIds: [coreId],
      });
      expect({ status: replies.select.status, body: replies.select.body }).toEqual({
        status: 200,
        body: { outcome: "explicit" },
      });
      expect({ status: replies.invalid.status, body: replies.invalid.body }).toEqual({
        status: 400,
        body: { error: "invalid_request" },
      });
      // 用例开始前已读过目录：日志里至少有一条「已连上」，写明 socket。
      const { entries } = coreLogSchema.parse(replies.log.body);
      expect(entries).toContainEqual(
        expect.objectContaining({
          kind: "connected",
          detail: expect.stringContaining(core.socketPath),
        }),
      );
    },
  },
  {
    id: "companion-onboarding",
    title:
      "Companion 状态与首次启动引导：本机主人可读、走完引导后不再出现，受信设备 403 owner_only",
    async run({ env }) {
      const client = await env.client("contract-onboarding");
      const status = await client.request("/api/companion");
      const before = await client.request("/api/onboarding");
      const completed = await client.request("/api/onboarding/complete");
      if (client.holder.kind !== "computer") {
        // 受信设备不另开第二台设备：中继环境的 grant 有频率上限，后面的设备用例还要接入。
        for (const reply of [status, before, completed])
          expect({ status: reply.status, body: reply.body }).toEqual({
            status: 403,
            body: { error: "owner_only" },
          });
        return;
      }
      // 另一个客户端（另一个窗口、本机浏览器）看到的是同一份完成标记。
      const after = await (await env.client("contract-onboarding-2")).request("/api/onboarding");
      expect(status.status).toBe(200);
      expect(companionStatusSchema.parse(status.body).pid).toBeGreaterThan(0);
      expect([before, completed, after].map(({ status, body }) => ({ status, body }))).toEqual([
        { status: 200, body: { pending: true } },
        { status: 200, body: { pending: false } },
        { status: 200, body: { pending: false } },
      ]);
    },
  },
  ...ACCESS_CASES,
];

/** 预置契约 Space：一个标签、一个窗格显示探针 t7。 */
const SEED = {
  spaces: [
    {
      id: SPACE,
      name: "契约",
      folder: "",
      tabs: [
        {
          id: "tb-contract",
          name: "探针",
          root: {
            id: "tb-contract",
            type: "row",
            children: [{ id: "p-contract", type: "block", content: { terminal: "t7" } }],
          },
        },
      ],
    },
  ],
};

/** 为一个传输登记整套契约用例：同一个 core、同一个环境上按顺序跑。 */
export function defineWorkbenchContract(transport: WorkbenchTransport): void {
  test.describe(`工作台 API 契约 · ${transport.name} · ${transport.identity}`, () => {
    let root: string | undefined;
    let core: ContractCore | undefined;
    let context: Context | undefined;

    test.beforeAll(async ({ browser }) => {
      test.setTimeout(90_000);
      root = mkdtempSync("/tmp/hb-contract-");
      core = await startCore(join(root, "core"), PROBE, undefined, hc ? {} : { agent: AGENT });
      const seeded = await layoutRpc(core.socketPath, "doc.set", { version: 0, value: SEED });
      expect(seeded.result).toEqual({ version: 1 });
      const env = await transport.start({ root, core, browser });
      const setupClient = await env.client("contract-setup");
      // core id 取自目录：夹具是探针名，真实 core 由 core 生成。
      const directory = terminalDirectorySchema.parse(
        (await setupClient.request("/api/terminals")).body,
      );
      const coreId = directory.cores[0]?.coreId;
      if (!coreId) throw new Error("目录里没有 core。");
      context = {
        env,
        identity: transport.identity,
        proofRequired: transport.proofRequired,
        setupClient,
        core,
        coreId,
        reference: (address) => ({ environmentId: env.environmentId, coreId, address }),
        controlOnly: transport.terminalBytes !== undefined,
      };
    });

    test.afterAll(async () => {
      const current = { context, core, root };
      context = undefined;
      core = undefined;
      root = undefined;
      await cleanUp(
        () => current.context?.env.stop(),
        () => current.core?.stop(),
        () => current.root && rmSync(current.root, { recursive: true, force: true }),
      );
    });

    for (const contract of CONTRACT_CASES) {
      test(contract.title, async () => {
        test.setTimeout(60_000);
        if (contract.multiClient && transport.multiClient !== true)
          test.skip(true, transport.multiClient);
        if (contract.fixtureOnly) test.skip(!!hc, contract.fixtureOnly);
        if (contract.terminalBytes && transport.terminalBytes)
          test.skip(true, transport.terminalBytes);
        const deviation = transport.deviations[contract.id];
        if (deviation) {
          test.info().annotations.push({ type: "偏差", description: deviation });
          test.fail(true, deviation);
        }
        if (!context) throw new Error("环境没有启动。");
        await contract.run(context);
      });
    }
  });
}
