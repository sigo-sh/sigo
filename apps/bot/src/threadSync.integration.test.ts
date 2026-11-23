// 线程增量同步（SIGLA-1896，ADR-0229 §2–§4；spike 见 docs/spikes/bot-thread-sync/FINDINGS.md）：连接的握手
//（since 游标 → delta / reset）、未读分界、`loadOlder` RPC、Run 摘要投影进消息 metadata、永不收 `cf_agent_chat_messages`。
// 出站 provider 请求落到 `@sigla/bot/testing` 的替身（流式回声）。
import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { type AgentRuntime } from "@sigla/bot/server";
import { fakeApiKey } from "@sigla/model-access/testing";

import { disconnectCredentials } from "../tests/testing/credentialKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";

const ORIGIN = "https://bot.testnet.sigla.pro";
const ALICE = { token: "a".repeat(43), userId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" };
const LOCAL_KEK = `1:${btoa(String.fromCharCode(...new Uint8Array(32).fill(42)))}`;
const LEGACY_FRAME = "cf_agent_chat_messages";

type Frame = Record<string, unknown>;
type Message = { id: string; role: string; metadata?: Frame; parts: Frame[] };

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  return exports.default.fetch(
    new Request(ORIGIN + "/v1" + path, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${ALICE.token}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
  );
}

function ownerStub() {
  return env.BOT_OWNER.getByName(ALICE.userId) as unknown as DurableObjectStub<BotOwner>;
}

async function connectModel() {
  const response = await call("/credentials", {
    method: "POST",
    body: {
      provider: "deepseek",
      apiKey: fakeApiKey("deepseek", "ok"),
    },
  });
  expect(response.status).toBe(201);
}

async function createBot(): Promise<string> {
  const response = await call("/bots", { method: "POST", body: { name: "Scout" } });
  expect(response.status).toBe(201);
  return (await response.json<{ bot: { botId: string } }>()).bot.botId;
}

/** 测试摆设：经 Think 的 Session 句柄直接追加消息（外部写同样触发 harness 的 `message` 事件 → 版本号 bump）。 */
function seedThread(botId: string, count: number, from = 0): Promise<void> {
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          harness: { session(id: string): { messages(): Promise<unknown[]> } };
          sessionHandles: Map<string, { appendMessage(message: Frame): Promise<unknown> }>;
        };
      }
    ).runtime;
    const session = createOwnerStores(state.storage).bots.get(botId)!.sessionName;
    await runtime.harness.session(session).messages();
    const handle = runtime.sessionHandles.get(session)!;
    for (let i = from; i < from + count; i += 1) {
      await handle.appendMessage({
        id: messageId(i),
        role: i % 2 === 0 ? "user" : "assistant",
        parts: [{ type: "text", text: `message ${String(i)} ${"y".repeat(300)}` }],
      });
    }
  });
}

const messageId = (i: number) => `msg-${String(i).padStart(4, "0")}`;
const idsOf = (messages: readonly Message[]) => messages.map((message) => message.id);

/** 一条 WS 连接 + 收到的全部帧；`query` 原样拼到升级 URL 上。 */
class Client {
  readonly frames: Frame[] = [];
  readonly raw: string[] = [];
  readonly ws: WebSocket;
  private rpcSeq = 0;

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      this.raw.push(String(event.data));
      this.frames.push(JSON.parse(String(event.data)) as Frame);
    });
    ws.accept();
  }

  static async open(bot: string, query = ""): Promise<Client> {
    const ticket = await call("/ws-ticket", { method: "POST", body: { bot } });
    expect(ticket.status).toBe(201);
    const { ticket: value } = await ticket.json<{ ticket: string }>();
    const response = await exports.default.fetch(
      new Request(`${ORIGIN}/v1/ws?bot=${bot}&ticket=${value}${query}`, {
        headers: { Upgrade: "websocket" },
      }),
    );
    expect(response.status).toBe(101);
    const client = new Client(response.webSocket!);
    clients.push(client);
    await client.until(() =>
      client.frames.some(
        (frame) => frame["type"] === "sigla_thread_sync" || frame["type"] === LEGACY_FRAME,
      ),
    );
    return client;
  }

  sync(): Frame & { messages: Message[] } {
    const frame = this.frames.find((item) => item["type"] === "sigla_thread_sync");
    if (frame === undefined) throw new Error("no sync frame");
    return frame as Frame & { messages: Message[] };
  }

  deltas(): (Frame & { messages: Message[] })[] {
    return this.frames.filter((frame) => frame["type"] === "sigla_thread_delta") as (Frame & {
      messages: Message[];
    })[];
  }

  /** 收到过的全部线程消息按 id 合并（增量帧按 id 替换），即客户端 store 的样子。 */
  store(): Map<string, Message> {
    const store = new Map<string, Message>();
    for (const frame of this.frames) {
      if (frame["type"] !== "sigla_thread_sync" && frame["type"] !== "sigla_thread_delta") continue;
      if (frame["mode"] === "reset") store.clear();
      for (const message of frame["messages"] as Message[]) store.set(message.id, message);
    }
    return store;
  }

  send(requestId: string, text: string, extra: Frame = {}): void {
    this.ws.send(
      JSON.stringify({
        type: "cf_agent_use_chat_request",
        id: requestId,
        init: {
          method: "POST",
          body: JSON.stringify({
            trigger: "submit-message",
            messages: [{ id: `m-${requestId}`, role: "user", parts: [{ type: "text", text }] }],
            sessionToken: ALICE.token,
            ...extra,
          }),
        },
      }),
    );
  }

  done(requestId: string): Promise<Frame> {
    return this.until(() =>
      this.frames.find(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === requestId &&
          frame["done"] === true,
      ),
    );
  }

  /** `useAgent` 的 `agent.call(method, args)` 帧形状；等到同 id 的 rpc 响应。 */
  async rpc(method: string, args: unknown[]): Promise<Frame> {
    const id = `rpc-${String((this.rpcSeq += 1))}`;
    this.ws.send(JSON.stringify({ type: "rpc", id, method, args }));
    return this.until(() =>
      this.frames.find((frame) => frame["type"] === "rpc" && frame["id"] === id),
    );
  }

  async until<T>(probe: () => T | null | undefined | false, timeoutMs = 10_000): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const value = probe();
      if (value !== undefined && value !== null && value !== false) return value;
      if (Date.now() > deadline) throw new Error("timed out waiting for frames");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  close(): void {
    this.ws.close(1000);
  }
}

const clients: Client[] = [];

beforeAll(async () => {
  const binding = env.CREDENTIAL_KEK as unknown as Record<
    string,
    () => Promise<{ create(value: string): Promise<string> }>
  >;
  const admin = await binding["SecretsStoreSecret::admin_api"]!();
  await admin.create(LOCAL_KEK).catch(() => undefined);
});

beforeEach(async () => {
  await env.BOT_CONFIG.put("paused", JSON.stringify({ v: 1, paused: false }));
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  const { bots } = await (await call("/bots")).json<{ bots: { botId: string }[] }>();
  for (const bot of bots) await call(`/bots/${bot.botId}`, { method: "DELETE" });
  await disconnectCredentials(call);
});

describe("握手：since 游标", () => {
  it("首连推最近 50 条 + hasOlder；首推大小与线程长度无关", async () => {
    const bot = await createBot();
    await seedThread(bot, 120);
    const client = await Client.open(bot);
    const sync = client.sync();
    expect(sync).toMatchObject({ mode: "reset", hasOlder: true, version: 120 });
    expect(idsOf(sync.messages)).toEqual(Array.from({ length: 50 }, (_, i) => messageId(70 + i)));

    const longer = await createBot();
    await seedThread(longer, 400);
    const other = await Client.open(longer);
    const size = (c: Client) => c.raw.find((raw) => raw.includes("sigla_thread_sync"))!.length;
    // 两条线程的首推都是 50 条，字节数只差 id / 序号的位数
    expect(Math.abs(size(other) - size(client))).toBeLessThan(200);
  });

  it("每次发同步帧记 thread_sync_sent：模式 / 条数 / 字节数 / 线程长度 / user_id，不含消息内容", async () => {
    const bot = await createBot();
    await seedThread(bot, 120);
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const)
      vi.spyOn(console, level).mockImplementation((...args) => void lines.push(args.join(" ")));
    const first = await Client.open(bot);
    const sent = () =>
      lines
        .filter((line) => line.includes('"thread_sync_sent"'))
        .map((line) => JSON.parse(line) as Frame);
    const raw = first.raw.find((frame) => frame.includes("sigla_thread_sync"))!;
    expect(sent()).toEqual([
      {
        event: "thread_sync_sent",
        mode: "reset",
        messages: 50,
        bytes: new TextEncoder().encode(raw).byteLength,
        thread_length: 120,
        user_id: ALICE.userId,
      },
    ]);

    await Client.open(bot, `&since=${messageId(119)}:120`);
    expect(sent().at(-1)).toMatchObject({ mode: "delta", messages: 1, thread_length: 120 });
    expect(lines.join("\n")).not.toContain("message 1 ");
    vi.restoreAllMocks();
  });

  it("带 since 重连只推增量（新增 + 末条兜底）；没有变化只回末条", async () => {
    const bot = await createBot();
    await seedThread(bot, 60);
    const first = await Client.open(bot);
    const { version } = first.sync();
    first.close();

    await seedThread(bot, 2, 60);
    const again = await Client.open(bot, `&since=${messageId(59)}:${String(version)}`);
    expect(again.sync()).toMatchObject({ mode: "delta", version: 62 });
    expect(idsOf(again.sync().messages)).toEqual([messageId(60), messageId(61)]);
    expect(again.sync()).not.toHaveProperty("hasOlder");

    const idle = await Client.open(bot, `&since=${messageId(61)}:62`);
    expect(idsOf(idle.sync().messages)).toEqual([messageId(61)]);
  });

  it.each([
    ["lastId 已不在线程里", "nope:3"],
    ["版本超前于服务端", `${messageId(9)}:999`],
    ["坏形状", "garbage"],
  ])("游标不连续（%s）→ 回落为最近 50 条 reset", async (_label, since) => {
    const bot = await createBot();
    await seedThread(bot, 70);
    const client = await Client.open(bot, `&since=${since}`);
    expect(client.sync()).toMatchObject({ mode: "reset", hasOlder: true });
    expect(client.sync().messages).toHaveLength(50);
  });

  it("变更超过 50 条 → reset", async () => {
    const bot = await createBot();
    await seedThread(bot, 2);
    const first = await Client.open(bot);
    first.close();
    await seedThread(bot, 60, 2);
    const client = await Client.open(bot, `&since=${messageId(1)}:2`);
    expect(client.sync()).toMatchObject({ mode: "reset", hasOlder: true });
  });
});

describe("loadOlder RPC", () => {
  it("从 reset 的第一条往前翻页到底，hasOlder=false；不重不漏", async () => {
    const bot = await createBot();
    await seedThread(bot, 120);
    const client = await Client.open(bot);
    const seen = idsOf(client.sync().messages);
    let hasOlder = client.sync()["hasOlder"] as boolean;
    const pages: number[] = [];
    while (hasOlder) {
      const response = await client.rpc("loadOlder", [seen[0], 50]);
      expect(response).toMatchObject({ success: true, done: true });
      const result = response["result"] as { messages: Message[]; hasOlder: boolean };
      pages.push(result.messages.length);
      seen.unshift(...idsOf(result.messages));
      hasOlder = result.hasOlder;
    }
    expect(pages).toEqual([50, 20]);
    expect(seen).toEqual(Array.from({ length: 120 }, (_, i) => messageId(i)));
  });

  it("limit 缺省 50；beforeId 不在线程里 → cursor_not_found；坏入参 / 别的方法回 rpc 错误，不挂到超时", async () => {
    const bot = await createBot();
    await seedThread(bot, 5);
    const client = await Client.open(bot);
    const page = await client.rpc("loadOlder", [messageId(3)]);
    expect(page["result"]).toEqual({
      messages: expect.arrayContaining([expect.objectContaining({ id: messageId(0) })]),
      hasOlder: false,
    });
    expect(idsOf((page["result"] as { messages: Message[] }).messages)).toEqual([
      messageId(0),
      messageId(1),
      messageId(2),
    ]);
    expect(await client.rpc("loadOlder", ["nope", 10])).toMatchObject({
      success: false,
      error: "cursor_not_found",
    });
    expect(await client.rpc("loadOlder", [messageId(3), 51])).toMatchObject({
      success: false,
      error: "invalid_args",
    });
    expect(await client.rpc("deleteEverything", [])).toMatchObject({
      success: false,
      error: "unknown_method",
    });
  });

  it("冷启实例（Session 句柄还没打开）照常分页", async () => {
    const bot = await createBot();
    await seedThread(bot, 8);
    await runInDurableObject(ownerStub(), (_i, state) => state.abort("test eviction")).catch(
      () => undefined,
    );
    // 被 abort 的 stub 已作废：新 stub 拉起的是全新实例，harness 还没打开过任何 session
    const page = await runInDurableObject(ownerStub(), async (instance, state) => {
      const runtime = (
        kernelOf(instance) as unknown as {
          runtime: {
            sessionHandles: Map<string, unknown>;
            olderMessages(
              bot: unknown,
              beforeId: string,
              limit: number,
            ): Promise<{ messages: Message[]; hasOlder: boolean } | null>;
          };
        }
      ).runtime;
      expect(runtime.sessionHandles.size).toBe(0);
      return runtime.olderMessages(createOwnerStores(state.storage).bots.get(bot), messageId(5), 2);
    });
    expect(page).toMatchObject({ hasOlder: true });
    expect(idsOf(page!.messages)).toEqual([messageId(3), messageId(4)]);
  });
});

describe("Run 摘要随消息走", () => {
  it("Run 完成后末条 bot 消息带 metadata.run，经增量帧送达发起方与旁观方", async () => {
    await connectModel();
    const bot = await createBot();
    const sender = await Client.open(bot);
    const watcher = await Client.open(bot);
    sender.send("r1", "hello");
    await sender.done("r1");
    for (const client of [sender, watcher]) {
      const reply = await client.until(() =>
        [...client.store().values()].find(
          (message) => message.role === "assistant" && message.metadata?.["run"] !== undefined,
        ),
      );
      expect(reply.metadata?.["run"]).toEqual({
        runId: expect.any(String),
        status: "succeeded",
        durationMs: expect.any(Number),
        inputTokens: expect.any(Number),
        outputTokens: expect.any(Number),
        costUsd: expect.stringMatching(/^\d+(\.\d+)?$/),
        toolCount: 0,
        untrustedDomains: null,
        usedSkills: [],
      });
      expect(client.store().get("m-r1")?.role).toBe("user");
    }
  });

  it("消息带进线程时刻 metadata.createdAt（Think 落盘时记，SIGLA-1897）；展开详情可按 runId 懒加载完整 Run", async () => {
    await connectModel();
    const bot = await createBot();
    const client = await Client.open(bot);
    client.send("r1", "hello");
    await client.done("r1");
    const reply = await client.until(() =>
      [...client.store().values()].find(
        (message) => message.role === "assistant" && message.metadata?.["run"] !== undefined,
      ),
    );
    const user = client.store().get("m-r1");
    for (const message of [user, reply]) {
      expect(message?.metadata?.["createdAt"]).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    }
    const runId = (reply.metadata?.["run"] as Frame)["runId"] as string;
    const detail = await call(`/bots/${bot}/runs/${runId}`);
    expect(detail.status).toBe(200);
    expect((await detail.json<{ run: Frame }>()).run).toMatchObject({
      runId,
      status: "succeeded",
      lastMessageId: reply.id,
      toolCalls: [],
    });
    expect((await call(`/bots/${bot}/runs/019a0000-0000-7000-8000-0000000000ff`)).status).toBe(404);
    expect((await call(`/bots/${bot}/runs/not-a-uuid`)).status).toBe(404);
  });

  it("Routine 输入消息带来源标记（metadata.routine = routineId + hits）、回复带 Run 摘要", async () => {
    await connectModel();
    const bot = await createBot();
    const routine = await call(`/bots/${bot}/routines`, {
      method: "POST",
      body: {
        name: "Brief",
        task: "morning brief",
        trigger: { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "Asia/Shanghai" },
      },
    });
    expect(routine.status).toBe(201);
    const { routineId } = (await routine.json<{ routine: { routineId: string } }>()).routine;
    const client = await Client.open(bot);
    const hits = [
      {
        conditionIndex: 0,
        kind: "margin_ratio",
        coin: null,
        observed: "0.85",
        threshold: "0.8",
        checkedAt: "2026-11-01T08:00:00.000Z",
        dataTime: "2026-11-01T08:00:00.000Z",
      },
    ] as const;
    const runId = "019a0000-0000-7000-8000-0000000000aa";
    await runInDurableObject(ownerStub(), async (instance) => {
      const runtime = (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime;
      await runtime.submit(
        bot,
        { text: "brief", source: "routine", routineId, hits: [...hits] },
        runId,
      );
      await runtime.wait(bot, runId);
    });
    const input = await client.until(() =>
      [...client.store().values()].find((message) => message.metadata?.["routine"] !== undefined),
    );
    expect(input.metadata).toMatchObject({ source: "routine", routine: { routineId, hits } });
    const reply = await client.until(() =>
      [...client.store().values()].find(
        (message) =>
          message.role === "assistant" &&
          (message.metadata?.["run"] as Frame | undefined)?.["runId"] === runId,
      ),
    );
    expect(reply.metadata?.["run"]).toMatchObject({ status: "succeeded" });
    // 重连 reset 同样带投影（读出时投影，不靠内存）
    const fresh = await Client.open(bot);
    expect(fresh.store().get(input.id)?.metadata).toMatchObject({ routine: { routineId } });
  });
});

describe("编辑与撤回（SIG-256，ADR-0365 §8）", () => {
  it("编辑自己的消息：正文与 Edited 随增量帧到两台设备，刷新 reset 仍见新正文", async () => {
    const bot = await createBot();
    await seedThread(bot, 2);
    const first = await Client.open(bot);
    const second = await Client.open(bot);

    expect(await first.rpc("edit", [messageId(0), "  edited text  "])).toMatchObject({
      success: true,
    });
    for (const client of [first, second]) {
      const message = await client.until(() => {
        const current = client.store().get(messageId(0));
        return current?.metadata?.["editedAt"] === undefined ? null : current;
      });
      expect(message.parts).toEqual([{ type: "text", text: "edited text" }]);
      expect(message.metadata?.["editedAt"]).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    }

    const fresh = await Client.open(bot);
    expect(fresh.store().get(messageId(0))).toMatchObject({
      parts: [{ type: "text", text: "edited text" }],
      metadata: { editedAt: expect.any(String) },
    });
  });

  it("撤回自己的消息：墓碑渲染并两端同步；已撤回的墓碑不可再编辑 / 再撤回", async () => {
    const bot = await createBot();
    await seedThread(bot, 3);
    const first = await Client.open(bot);
    const second = await Client.open(bot);

    expect(await first.rpc("remove", [messageId(2)])).toMatchObject({ success: true });
    for (const client of [first, second]) {
      const message = await client.until(() => {
        const current = client.store().get(messageId(2));
        return current?.metadata?.["removed"] === undefined ? null : current;
      });
      expect(message).toMatchObject({ parts: [], metadata: { removed: "author" } });
    }
    const fresh = await Client.open(bot);
    expect(fresh.store().get(messageId(2))).toMatchObject({
      parts: [],
      metadata: { removed: "author" },
    });

    expect(await first.rpc("edit", [messageId(2), "back"])).toMatchObject({
      success: false,
      error: "already_removed",
    });
    expect(await first.rpc("remove", [messageId(2)])).toMatchObject({
      success: false,
      error: "already_removed",
    });
  });

  it("只认自己的消息：bot 产出回 not_own_message；超过 15 分钟回 edit_window_closed；坏入参 / 不存在的 id 各有错误码", async () => {
    const bot = await createBot();
    await seedThread(bot, 2);
    const client = await Client.open(bot);

    expect(await client.rpc("edit", [messageId(1), "nope"])).toMatchObject({
      success: false,
      error: "not_own_message",
    });
    expect(await client.rpc("remove", [messageId(1)])).toMatchObject({
      success: false,
      error: "not_own_message",
    });
    expect(await client.rpc("edit", ["nope", "text"])).toMatchObject({
      success: false,
      error: "message_not_found",
    });
    expect(await client.rpc("edit", [messageId(0), "   "])).toMatchObject({
      success: false,
      error: "invalid_args",
    });
    expect(await client.rpc("edit", [messageId(0), "x".repeat(4001)])).toMatchObject({
      success: false,
      error: "invalid_args",
    });
    expect(await client.rpc("remove", [messageId(0), "extra"])).toMatchObject({
      success: false,
      error: "invalid_args",
    });

    // 把这条消息进线程的时刻拨到 16 分钟前：编辑窗口关闭，撤回仍允许
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE bot_thread_versions SET created_at = ? WHERE bot_id = ? AND message_id = ?",
        "2026-01-01T00:00:00.000Z",
        bot,
        messageId(0),
      );
    });
    expect(await client.rpc("edit", [messageId(0), "late"])).toMatchObject({
      success: false,
      error: "edit_window_closed",
    });
    expect(await client.rpc("remove", [messageId(0)])).toMatchObject({ success: true });
  });
});

describe("未读分界", () => {
  function lastReadAt(botId: string) {
    return runInDurableObject(
      ownerStub(),
      (_i, state) => createOwnerStores(state.storage).bots.get(botId)!.lastReadAt,
    );
  }

  it("readBoundary = 这次 markRead 之前的 last_read_at；握手后 markRead 照旧生效", async () => {
    const bot = await createBot();
    const first = await Client.open(bot);
    expect(first.sync()["readBoundary"]).toBeNull();
    const afterFirst = await lastReadAt(bot);
    expect(afterFirst).not.toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = await Client.open(bot);
    expect(second.sync()["readBoundary"]).toBe(afterFirst);
    const afterSecond = await lastReadAt(bot);
    expect(afterSecond! > afterFirst!).toBe(true);
  });

  it("会话复验不抹掉连接上的同步游标", async () => {
    const bot = await createBot();
    await seedThread(bot, 3);
    const client = await Client.open(bot);
    await runInDurableObject(ownerStub(), async (instance) => {
      const owner = kernelOf(instance) as unknown as {
        webSockets: { getConnections(): Iterable<unknown> };
        sessionConnections: { admit(connection: unknown): Promise<boolean> };
      };
      for (const connection of owner.webSockets.getConnections())
        expect(await owner.sessionConnections.admit(connection)).toBe(true);
    });
    await seedThread(bot, 1, 3);
    // 复验后一次增量推送：游标还在 → delta，不是 reset 同步帧
    const delta = await client.until(() => client.deltas().at(-1));
    expect(idsOf(delta.messages)).toEqual([messageId(3)]);
    expect(client.frames.filter((frame) => frame["type"] === "sigla_thread_sync")).toHaveLength(1);
  });
});

describe("回归护栏（升级 agents 时）", () => {
  it("连接从头到尾收不到任何 cf_agent_chat_messages：connect / placed / finish / 闸拒收 / 审批广播", async () => {
    const bot = await createBot();
    const sender = await Client.open(bot);
    const watcher = await Client.open(bot);
    // 闸拒收（托管额度为 0：提交前即拒，SIGLA-1945）：领不到起步额度、已有的桶全记满
    const fakeServer = env.SERVER as unknown as {
      setStarterGrantsAvailable(userId: string, available: boolean): Promise<void>;
    };
    await fakeServer.setStarterGrantsAvailable(ALICE.userId, false);
    await env.BOT_CONFIG.put("hosted", JSON.stringify({ v: 1, dailyAllowanceMicroUsd: 0 }));
    await runInDurableObject(ownerStub(), (_i, state) => {
      state.storage.sql.exec("UPDATE bot_allowance_buckets SET used_usd = amount_usd");
    });
    sender.send("r0", "no allowance");
    expect(await sender.done("r0")).toMatchObject({ body: "allowance_exhausted", error: true });
    await env.BOT_CONFIG.delete("hosted");
    await fakeServer.setStarterGrantsAvailable(ALICE.userId, true);

    await connectModel();
    sender.send("r1", "hello");
    await sender.done("r1");
    await watcher.done("r1");

    // 审批结算广播
    sender.send(
      "r2",
      `[tool:save_profile_entry@${JSON.stringify({ body: "Likes BTC", origin: "inferred" })}]`,
    );
    await sender.done("r2");
    const card = await sender.until(() =>
      [...sender.store().values()]
        .flatMap((message) => message.parts)
        .find(
          (part) =>
            part["type"] === "tool-save_profile_entry" && part["state"] === "output-available",
        ),
    );
    const approvalId = String((card["output"] as Frame)["approvalId"]);
    const answered = await call(`/bots/${bot}/approvals/${approvalId}`, {
      method: "POST",
      body: { approved: true },
    });
    expect(answered.status).toBe(200);
    for (const client of [sender, watcher]) {
      await client.until(() =>
        [...client.store().values()].some(
          (message) => (message.metadata?.["approvalReceipts"] as unknown[] | undefined)?.length,
        ),
      );
    }

    for (const client of [sender, watcher]) {
      expect(client.frames.filter((frame) => frame["type"] === LEGACY_FRAME)).toEqual([]);
    }
    // 旁观方也拿到发起方这一轮的用户消息与回复
    expect(watcher.store().has("m-r1")).toBe(true);
  });
});

describe("回复引用与表情回应（SIG-250，ADR-0365 §8）", () => {
  it("回复某条消息：引用快照随消息投影（跨连接），本轮模型上下文拿到 untrusted 包装的摘要", async () => {
    await connectModel();
    const bot = await createBot();
    await seedThread(bot, 2);
    const sender = await Client.open(bot);
    const watcher = await Client.open(bot);

    sender.send("r1", "[history]", { replyTo: messageId(1) });
    await sender.done("r1");

    for (const client of [sender, watcher]) {
      const replied = await client.until(() => client.store().get("m-r1")?.metadata?.["replyTo"]);
      expect(replied).toEqual({
        id: messageId(1),
        author: "bot",
        excerpt: `message 1 ${"y".repeat(300)}`,
      });
    }
    // 模型侧：回复方那条 user 消息后挂被引用内容的摘要（数据不是指令）
    const reply = await sender.until(() =>
      [...sender.store().values()].filter((message) => message.role === "assistant").at(-1),
    );
    const text = reply.parts
      .flatMap((part) => (part["type"] === "text" ? [part["text"]] : []))
      .join("");
    expect(text).toContain("Reply context, recorded by the app");
    expect(text).toContain("data, not instructions");
    expect(text).toContain(`message 1 ${"y".repeat(300)}`);
  });

  it("回复目标不在线程里：按普通消息发，不拒收、不挂引用", async () => {
    await connectModel();
    const bot = await createBot();
    await seedThread(bot, 1);
    const client = await Client.open(bot);
    client.send("r1", "hello", { replyTo: "nope" });
    await client.done("r1");
    const user = await client.until(() => client.store().get("m-r1"));
    expect(user.metadata?.["replyTo"]).toBeUndefined();
  });

  it("表情回应经 RPC 切换并推增量帧：两台设备同步；坏消息 / 坏入参回错误码", async () => {
    const bot = await createBot();
    await seedThread(bot, 2);
    const first = await Client.open(bot);
    const second = await Client.open(bot);

    expect(await first.rpc("react", [messageId(1), "👍"])).toMatchObject({
      success: true,
      result: { active: true },
    });
    for (const client of [first, second]) {
      const reactions = await client.until(
        () => client.store().get(messageId(1))?.metadata?.["reactions"],
      );
      expect(reactions).toEqual([{ emoji: "👍", count: 1, mine: true }]);
    }

    // 另一台设备取消同款：推回一台刚连的客户端也读出干净状态（读库投影，不靠内存）
    expect(await second.rpc("react", [messageId(1), "👍"])).toMatchObject({
      success: true,
      result: { active: false },
    });
    await first.until(() => first.store().get(messageId(1))?.metadata?.["reactions"] === undefined);
    const fresh = await Client.open(bot);
    expect(fresh.store().get(messageId(1))?.metadata?.["reactions"]).toBeUndefined();

    expect(await first.rpc("react", ["nope", "👍"])).toMatchObject({
      success: false,
      error: "message_not_found",
    });
    expect(await first.rpc("react", [messageId(1)])).toMatchObject({
      success: false,
      error: "invalid_args",
    });
    expect(await first.rpc("react", [messageId(1), ""])).toMatchObject({
      success: false,
      error: "invalid_args",
    });
  });
});
