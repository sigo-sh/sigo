// 冷归档搬家（SIGLA-2009，ADR-0242 §1 与不变量 1–8、12；载体 R2：SIG-138，ADR-0328）：只测存储层——切点、搬家（先写 R2 再单事务
// 删热尾写索引）、`loadOlder` 跨归档、入口挡已归档 id、删 bot 清热尾与 R2、搬家失败留痕。载体相关的断言（归档行在哪、怎么数）随
// ADR-0328 改读 `bot_archive_messages` 与 R2，行为断言不变。触发（什么时候搬）归压缩编排，这里经内部入口 `BotOwner.archiveThread` 直接搬。
// 用例翻自 spike 探针（research/bot-cold-archive-verify，docs/spikes/bot-long-context/cold-archive-move-verify.md）。
import { runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { type Run } from "@sigla/bot/server";

import {
  archivedMessages,
  archivedRows,
  archiveObjectKeys,
  archiveThread,
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  evict,
  installKek,
  openAccess,
  ORIGIN,
  ownerStub,
  recoverAfterEviction,
  runningRun,
  runsOf,
  seedId,
  seedRows,
  sessionRows,
  settledRun,
  storedTaint,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

const hotOf = (botId: string) => `bot-${botId}`;
/** 120 行摆设搬到 seed-0069（含）：热尾从 seed-0070 起（不给切点会一直搬到在跑 Run 首行之前）。 */
const THROUGH_SEED_69 = seedId(69);
const SLOW = "[slow] one two three four five six seven eight nine ten";
const SEARCH = `[tool:web_search@${JSON.stringify({ query: "hyperliquid", mode: "news" })}]`;

const clients: ChatClient[] = [];
async function open(botId: string): Promise<ChatClient> {
  const client = await ChatClient.open(botId);
  clients.push(client);
  return client;
}

/** 连上之后又收到的 reset 帧（首连那一帧不算）。 */
function laterResets(client: ChatClient, since: number): number {
  return client.frames
    .slice(since)
    .filter((frame) => frame["type"] === "sigla_thread_sync" && frame["mode"] === "reset").length;
}

/** 线程可见行（热尾路径，根 → 叶）。 */
function visibleIds(botId: string): Promise<string[]> {
  return runInDurableObject(ownerStub(), async (instance) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: { harness: { session(id: string): { messages(): Promise<{ id: string }[]> } } };
      }
    ).runtime;
    return (await runtime.harness.session(hotOf(botId)).messages()).map((message) => message.id);
  });
}

function archiveState(botId: string) {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    createOwnerStores(state.storage).threadArchive.get(botId),
  );
}

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  vi.restoreAllMocks();
  await deleteAllBots();
}, 60_000);

describe("切点（不变量 1–3）", () => {
  it("切点碰在跑 Run 的行被拒；劈开一轮被拒", async () => {
    const bot = await createBot("Cut");
    await seedRows(bot, 100);
    const client = await open(bot);
    client.send("r1", SLOW);
    const running = await runningRun(bot);
    expect(running.firstMessageId).toBe("m-r1");

    // 把在跑用户行也搬走 = 违反切点不变量（SIGLA-1981 V1.e：Run 仍记 succeeded、线程只剩 1 行）
    expect(await archiveThread(bot, "m-r1")).toEqual({ ok: false, reason: "cut_in_running_run" });
    // 搬到 seed-0048（含）：边界 seed-0049 是 assistant
    expect(await archiveThread(bot, seedId(48))).toEqual({ ok: false, reason: "not_run_boundary" });
    expect(await archivedRows(bot)).toEqual([]);
    await client.until(() => client.frames.some((frame) => frame["done"] === true), 20_000);
    expect(await settledRun(bot)).toMatchObject({ status: "succeeded" });
  }, 60_000);
});

describe("Run 在跑时搬家（ADR-0242 §7：搬家不影响在跑与排队的 Run）", () => {
  it("流式中搬家：流不断、Run 成功、热尾根断开父指针、0 个 reset 帧；下一轮照常", async () => {
    const bot = await createBot("Stream");
    await seedRows(bot, 120);
    const client = await open(bot);
    const connected = client.frames.length;
    client.send("r1", SLOW);
    await runningRun(bot);
    await client.until(() => client.streamed("r1"));

    const outcome = await archiveThread(bot, THROUGH_SEED_69);
    expect(outcome).toMatchObject({ ok: true, moved: 70, boundaryId: seedId(70) });
    await client.until(
      () => client.frames.find((frame) => frame["id"] === "r1" && frame["done"] === true),
      20_000,
    );
    expect(await settledRun(bot)).toMatchObject({ operationId: "r1", status: "succeeded" });
    expect(client.answer("r1")).toContain("ten");

    await client.say("r2", "next");
    expect((await runsOf(bot))[0]).toMatchObject({ operationId: "r2", status: "succeeded" });
    const hot = await sessionRows(hotOf(bot));
    expect(hot[0]).toMatchObject({ id: seedId(70), parent_id: null });
    expect(hot.filter((row) => row.parent_id === null)).toHaveLength(1);
    expect(await visibleIds(bot)).toHaveLength(50 + 4);
    expect(laterResets(client, connected)).toBe(0);
  }, 60_000);

  it("多步 Run 的 step 之间搬家：后续 step 的模型输入只剩热尾，Run 成功", async () => {
    const bot = await createBot("Steps");
    await seedRows(bot, 120);
    const contexts: { step: number; ids: string[] }[] = [];
    await runInDurableObject(ownerStub(), (instance) => {
      // 模拟在 step 1 的 beforeTurn 里搬家（真编排只在首调前搬，见 compaction.integration.test.ts）；探针接在真 beforeTurn 外面。
      const runtime = (kernelOf(instance) as unknown as { runtime: Record<string, unknown> })
        .runtime;
      const real = (runtime["beforeTurn"] as (context: unknown) => Promise<unknown>).bind(runtime);
      runtime["beforeTurn"] = async (context: {
        step: number;
        operationId: string;
        messages: { id: string }[];
      }) => {
        if (context.operationId === "s1") {
          contexts.push({ step: context.step, ids: context.messages.map((message) => message.id) });
          if (context.step === 1) await archiveThread(bot, THROUGH_SEED_69);
        }
        return real(context);
      };
    });
    const client = await open(bot);
    await client.say("s1", `[tool:hl__get_candles*2@{"coin":"BTC","interval":"1h"}]`);
    expect(await settledRun(bot)).toMatchObject({ operationId: "s1", status: "succeeded" });
    expect(contexts.map((context) => context.step)).toEqual([0, 1, 2]);
    expect(contexts[0]!.ids[0]).toBe(seedId(0));
    // step 1 的 context 在 hook 前已读好（ADR-0242 §7：当次不生效，硬上限路径要自己过滤）；step 2 只见热尾
    expect(contexts[2]!.ids[0]).toBe(seedId(70));
    expect(contexts[2]!.ids).toContain("m-s1");
    expect((await archiveState(bot))?.generations).toBe(1);
  }, 60_000);

  it("搬家后被驱逐：唤醒续写成功，在跑用户行与半截回复都在热尾", async () => {
    const bot = await createBot("Evict");
    await seedRows(bot, 120);
    const client = await open(bot);
    client.send("e1", "[hang] alpha beta gamma delta");
    await runningRun(bot);
    await client.until(() => client.streamed("e1"));
    // 半截回复要先落盘（Think 按流式块周期写），驱逐后才有东西续写
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await archiveThread(bot, THROUGH_SEED_69)).toMatchObject({ ok: true, moved: 70 });

    await evict();
    await client.until(() => client.frames.length > 0);
    const settled = await recoverAfterEviction(bot);
    expect(settled).toMatchObject({ operationId: "e1", status: "succeeded" });
    const visible = await visibleIds(bot);
    expect(visible[0]).toBe(seedId(70));
    expect(visible).toContain("m-e1");
    expect(visible.at(-1)).toBe(settled.lastMessageId);
  }, 60_000);

  it("在跑 + 排队 Routine 时搬家：严格串行，Routine 接在热尾叶子后，热尾只有 1 个根", async () => {
    const bot = await createBot("Queue");
    await seedRows(bot, 120);
    const client = await open(bot);
    client.send("q1", SLOW);
    await runningRun(bot);
    await runInDurableObject(ownerStub(), async (instance) => {
      const runtime = (
        kernelOf(instance) as unknown as {
          runtime: { submit(botId: string, input: unknown, runId: string): Promise<unknown> };
        }
      ).runtime;
      await runtime.submit(bot, { text: "routine task", source: "routine" }, "rt-1");
    });
    // 不给切点（SIGLA-2069 起热尾没有行数下限）：一直搬到在跑 Run 首行之前，在跑用户行与排队的 Routine 都不动
    expect(await archiveThread(bot)).toMatchObject({ ok: true, moved: 120, boundaryId: "m-q1" });

    let runs: Run[] = [];
    for (let attempt = 0; attempt < 200; attempt += 1) {
      runs = await runsOf(bot);
      if (runs.length === 2 && runs.every((run) => run.status !== "running")) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(runs.map((run) => [run.operationId, run.status])).toEqual([
      ["rt-1", "succeeded"],
      ["q1", "succeeded"],
    ]);
    const hot = await sessionRows(hotOf(bot));
    expect(hot.filter((row) => row.parent_id === null).map((row) => row.id)).toEqual(["m-q1"]);
    const visible = await visibleIds(bot);
    expect(visible[0]).toBe("m-q1");
    expect(visible.indexOf(runs[0]!.firstMessageId!)).toBeGreaterThan(visible.indexOf("m-q1"));
  }, 60_000);
});

describe("loadOlder 跨归档（ADR-0229 修订：帧协议不变）", () => {
  it("三代搬家后从叶子翻到底与搬家前逐字节相同；边界页、被搬走的游标、未知 id、到底", async () => {
    const bot = await createBot("Pages");
    await seedRows(bot, 300);
    const client = await open(bot);
    const leaf = seedId(299);
    const baseline = await client.walkOlder(leaf);
    expect(baseline.messages).toHaveLength(299);
    const raw = (page: unknown) => JSON.stringify(page);
    const baselinePages = new Map<string, string>();
    for (const cursor of [seedId(180), seedId(179), seedId(130), seedId(40), seedId(1)]) {
      baselinePages.set(cursor, raw(await client.olderPage(cursor)));
    }

    // 不变量 8：压缩不动已加载的延迟 tool 集
    const loadedTools = () =>
      runInDurableObject(ownerStub(), (_instance, state) =>
        createOwnerStores(state.storage).loadedTools.list(bot),
      );
    await runInDurableObject(ownerStub(), (_instance, state) => {
      createOwnerStores(state.storage).loadedTools.apply(bot, {
        add: ["hl__get_candles"],
        remove: [],
      });
    });
    const loadedBefore = await loadedTools();
    expect(loadedBefore).toContain("hl__get_candles");

    const framesBefore = client.frames.length;
    for (const through of [seedId(39), seedId(99), seedId(179)]) {
      expect(await archiveThread(bot, through)).toMatchObject({ ok: true });
    }
    // 搬家 0 事件：在连客户端 0 帧
    expect(client.frames.length).toBe(framesBefore);
    expect(await archiveState(bot)).toMatchObject({
      leafId: seedId(179),
      generations: 3,
      archivedRows: 180,
    });
    expect((await archivedRows(bot)).filter((row) => row.parent_id === null)).toHaveLength(1);
    // ADR-0328 §1：每代一个 R2 对象；搬走的行不再在 Think 私有表里
    expect(await archiveObjectKeys(bot)).toHaveLength(3);
    expect((await archivedMessages(bot)).map((row) => row.id)).toEqual(
      Array.from({ length: 180 }, (_, i) => seedId(i)),
    );
    const moved = new Set(Array.from({ length: 180 }, (_, i) => seedId(i)));
    expect((await sessionRows(hotOf(bot))).filter((row) => moved.has(row.id))).toEqual([]);

    expect(await loadedTools()).toEqual(loadedBefore);
    const after = await client.walkOlder(leaf);
    expect(raw(after.messages)).toBe(raw(baseline.messages));
    expect(after.pages).toEqual([
      [50, true],
      [50, true],
      [50, true],
      [50, true],
      [50, true],
      [49, false],
    ]);
    // 热尾根（seed-0180）往前全在归档；游标被搬走（seed-0130 / seed-0040）；离底一条
    for (const [cursor, page] of baselinePages)
      expect(raw(await client.olderPage(cursor))).toBe(page);
    // 热尾 older 恰好不够一页：热尾里的部分 + 从归档叶子补齐
    expect(raw(await client.olderPage(seedId(200)))).toBe(
      raw({ messages: baseline.messages.slice(150, 200), hasOlder: true }),
    );
    expect(await client.rpc("loadOlder", ["nope", 50])).toMatchObject({
      success: false,
      error: "cursor_not_found",
    });
    expect(await client.olderPage(seedId(1))).toMatchObject({ hasOlder: false });

    // 新客户端：热尾 120 行，首推 50 条 + hasOlder（不变量 3）
    const fresh = await open(bot);
    expect(fresh.frames.find((frame) => frame["type"] === "sigla_thread_sync")).toMatchObject({
      mode: "reset",
      hasOlder: true,
    });
  }, 120_000);
});

describe("热尾没有行数下限（SIGLA-2069）：hasOlder 也看冷归档", () => {
  it("搬到只剩最近一轮：首推热尾全量 + hasOlder=true，从它往前翻到线程第一条", async () => {
    const bot = await createBot("Short");
    await seedRows(bot, 2);
    // 只有一轮：最近一整轮不搬，没有可切的
    expect(await archiveThread(bot)).toEqual({ ok: false, reason: "nothing_to_cut" });
    await seedRows(bot, 58, 2);
    expect(await archiveThread(bot)).toMatchObject({ ok: true, moved: 58 });
    expect(await visibleIds(bot)).toEqual([seedId(58), seedId(59)]);

    const client = await open(bot);
    const sync = client.frames.find((frame) => frame["type"] === "sigla_thread_sync")!;
    expect(sync).toMatchObject({ mode: "reset", hasOlder: true });
    const pushed = sync["messages"] as { id: string }[];
    expect(pushed.map((message) => message.id)).toEqual([seedId(58), seedId(59)]);

    const older = await client.walkOlder(seedId(58));
    expect(older.messages.map((message) => message["id"])).toEqual(
      Array.from({ length: 58 }, (_, i) => seedId(i)),
    );
    expect(older.pages).toEqual([
      [50, true],
      [8, false],
    ]);
  }, 60_000);
});

describe("入口：已归档 id 按已落过处理（不变量 5）", () => {
  it("重发已归档的用户消息 id：skipped、不调模型、不写行；下一次搬家不撞主键", async () => {
    const bot = await createBot("Resend");
    const client = await open(bot);
    await client.say("a1", "first question");
    await seedRows(bot, 120, 0, "later");
    expect(await archiveThread(bot)).toMatchObject({ ok: true });
    const archived = (await archivedRows(bot)).map((row) => row.id);
    expect(archived).toContain("m-a1");
    const runsBefore = (await runsOf(bot)).length;
    const hotBefore = (await sessionRows(hotOf(bot))).length;

    client.send("a1", "first question");
    const done = await client.until(() =>
      client.frames.find(
        (frame) =>
          frame["type"] === "cf_agent_use_chat_response" &&
          frame["id"] === "a1" &&
          frame["done"] === true &&
          frame["outcome"] === "skipped",
      ),
    );
    expect(done).toMatchObject({ body: "", outcome: "skipped" });
    expect(await runsOf(bot)).toHaveLength(runsBefore);
    expect(await sessionRows(hotOf(bot))).toHaveLength(hotBefore);

    await seedRows(bot, 60, 120, "later");
    expect(await archiveThread(bot)).toMatchObject({ ok: true });
    expect((await archiveState(bot))?.failures).toBe(0);
    await client.say("a2", "normal message");
    expect((await runsOf(bot))[0]).toMatchObject({ operationId: "a2", status: "succeeded" });
  }, 60_000);
});

describe("删 bot（不变量 7）", () => {
  it("热尾全库零残留，R2 前缀清空，归档状态与位置索引随 bot 级联删", async () => {
    const bot = await createBot("Delete");
    const client = await open(bot);
    await client.say("d1", SEARCH);
    await seedRows(bot, 120);
    await runInDurableObject(ownerStub(), async (instance) => {
      // FTS 表首次 search 才建：建出来，让搬家与 reset 都覆盖它
      const runtime = (
        kernelOf(instance) as unknown as {
          runtime: {
            harness: { session(id: string): { search(query: string): Promise<unknown> } };
          };
        }
      ).runtime;
      await runtime.harness.session(hotOf(bot)).search("message");
    });
    expect(await archiveThread(bot)).toMatchObject({ ok: true });
    expect(await archiveObjectKeys(bot)).toHaveLength(1);
    client.close();
    expect((await call(`/bots/${bot}`, { method: "DELETE" })).status).toBe(200);
    expect(await archiveObjectKeys(bot)).toEqual([]);

    const residue = await runInDurableObject(ownerStub(), (_instance, state) => {
      const sql = state.storage.sql;
      const tables = sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'cf_agents_session_%' AND sql LIKE '%session_id%'",
        )
        .toArray()
        .map((row) => row.name);
      const left: Record<string, number> = {};
      for (const table of tables) {
        const n = sql
          .exec<{ n: number }>(
            `SELECT COUNT(*) AS n FROM "${table}" WHERE session_id = ?`,
            hotOf(bot),
          )
          .one().n;
        if (n > 0) left[table] = n;
      }
      const archiveRows =
        sql
          .exec<{ n: number }>("SELECT COUNT(*) AS n FROM bot_thread_archive WHERE bot_id = ?", bot)
          .one().n +
        sql
          .exec<{
            n: number;
          }>("SELECT COUNT(*) AS n FROM bot_archive_messages WHERE bot_id = ?", bot)
          .one().n;
      return { tables, left, archiveRows };
    });
    expect(residue.tables).toEqual(
      expect.arrayContaining(["cf_agents_session_messages", "cf_agents_session_fts"]),
    );
    expect(residue.left).toEqual({});
    expect(residue.archiveRows).toBe(0);
  }, 60_000);
});

describe("搬家失败（不变量 6）", () => {
  it("事务回滚、不影响在跑的 Run；失败留痕计数 + 原因，打 thread_archive_failed 告警", async () => {
    const bot = await createBot("Fail");
    await seedRows(bot, 120);
    // 归档里已有同 id 的行（入口挡住之前的存量形状）：搬到它就撞位置索引的主键
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        `INSERT INTO bot_archive_messages (bot_id, message_id, generation, ordinal, parent_id, role, recorded_at)
         VALUES (?, ?, 99, 0, NULL, 'user', '2026-01-01T00:00:00.000Z')`,
        bot,
        seedId(5),
      );
    });
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args) => void lines.push(args.join(" ")));
    const client = await open(bot);
    client.send("f1", SLOW);
    await runningRun(bot);
    // 在跑那轮的回复行会随流式落盘，只比摆设行
    const seeded = async () =>
      (await sessionRows(hotOf(bot))).filter((row) => row.id.startsWith("seed-"));
    const hotBefore = await seeded();

    expect(await archiveThread(bot)).toEqual({ ok: false, reason: "move_failed" });
    expect(await seeded()).toEqual(hotBefore);
    expect((await archivedRows(bot)).map((row) => row.id)).toEqual([seedId(5)]);
    expect(await archiveThread(bot)).toEqual({ ok: false, reason: "move_failed" });
    expect(await archiveState(bot)).toMatchObject({
      leafId: null,
      generations: 0,
      failures: 2,
      lastFailureReason: "duplicate_message_id",
    });
    const alerts = lines
      .filter((line) => line.includes('"thread_archive_failed"'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(alerts.at(-1)).toEqual({
      event: "thread_archive_failed",
      reason: "duplicate_message_id",
      failures: 2,
      user_id: expect.any(String),
    });

    await client.until(
      () => client.frames.find((frame) => frame["id"] === "f1" && frame["done"] === true),
      20_000,
    );
    expect(await settledRun(bot)).toMatchObject({ operationId: "f1", status: "succeeded" });
  }, 60_000);
});

describe("R2 载体的崩溃安全（ADR-0328 §2）", () => {
  it("put 之后、事务之前抛错：热尾不变、只多一个无人引用的对象；重试覆盖同一代，结果与一次成功相同", async () => {
    const crashed = await createBot("Crash");
    const clean = await createBot("Clean");
    for (const bot of [crashed, clean]) await seedRows(bot, 120);
    const client = await open(crashed);
    const baseline = await client.walkOlder(seedId(119));

    // 下一次搬家写完 R2 之后、进事务那一刻抛错（模拟 DO 在两步之间崩掉）
    await runInDurableObject(ownerStub(), (instance) => {
      const archive = (
        kernelOf(instance) as unknown as {
          runtime: { coldArchive: { deps: { storage: () => DurableObjectStorage } } };
        }
      ).runtime.coldArchive;
      const real = archive.deps.storage;
      let crashedOnce = false;
      archive.deps = {
        ...archive.deps,
        storage: () => {
          const storage = real();
          if (crashedOnce) return storage;
          return new Proxy(storage, {
            get(target, property) {
              if (property === "transactionSync") {
                return () => {
                  crashedOnce = true;
                  throw new Error("crash between put and commit");
                };
              }
              const value: unknown = Reflect.get(target, property);
              return typeof value === "function"
                ? (value as (...args: unknown[]) => unknown).bind(target)
                : value;
            },
          });
        },
      };
    });
    const hotBefore = await sessionRows(hotOf(crashed));
    expect(await archiveThread(crashed, THROUGH_SEED_69)).toEqual({
      ok: false,
      reason: "move_failed",
    });
    expect(await sessionRows(hotOf(crashed))).toEqual(hotBefore);
    expect(await archivedRows(crashed)).toEqual([]);
    expect(await archiveObjectKeys(crashed)).toHaveLength(1);
    expect(await archiveState(crashed)).toMatchObject({ generations: 0, failures: 1 });

    expect(await archiveThread(crashed, THROUGH_SEED_69)).toMatchObject({ ok: true, moved: 70 });
    expect(await archiveThread(clean, THROUGH_SEED_69)).toMatchObject({ ok: true, moved: 70 });
    for (const bot of [crashed, clean]) {
      expect(await archiveObjectKeys(bot)).toHaveLength(1);
      expect(await archiveState(bot)).toMatchObject({
        generations: 1,
        archivedRows: 70,
        failures: 0,
      });
    }
    const shape = async (bot: string) =>
      (await archivedMessages(bot)).map((row) => ({
        id: row.id,
        role: row.role,
        message: row.message,
      }));
    expect(await shape(crashed)).toEqual(await shape(clean));
    expect((await archivedRows(crashed)).map((row) => row.id)).toEqual(
      (await archivedRows(clean)).map((row) => row.id),
    );
    const after = await client.walkOlder(seedId(119));
    expect(JSON.stringify(after.messages)).toBe(JSON.stringify(baseline.messages));
  }, 120_000);
});

describe("搬家不解除污染（SIGLA-2005 收尾裁决）", () => {
  it("污染 Run 的行搬进归档后，下一个 Run 仍为污染；runs 行与污染位不随消息搬走", async () => {
    const bot = await createBot("Taint");
    const client = await open(bot);
    await client.say("t1", SEARCH);
    // 后面的轮次都不带污染：搬完后热尾干净，只剩归档状态能让判定与搬家前一致
    await seedRows(bot, 120);
    const [read] = await runsOf(bot);
    expect(read).toMatchObject({ operationId: "t1", tainted: true });

    // 搬家前后各判一次「找不到 Run 时的回退路径」（`contextTainted`，ADR-0242 不变量 15 的第二个入口），结论要一致
    const verdict = () =>
      runInDurableObject(ownerStub(), async (instance, state) => {
        const runtime = (
          kernelOf(instance) as unknown as {
            runtime: { ctx: { contextTaintSources(bot: unknown, run: null): Promise<unknown> } };
          }
        ).runtime.ctx;
        return runtime.contextTaintSources(createOwnerStores(state.storage).bots.get(bot), null);
      });
    // 来源集合（ADR-0292 §1）：搬家前后都带出读网页那个 Run 的来源，搬家不丢
    expect(await verdict()).toEqual(read!.taintSources);
    expect(read!.taintSources).not.toEqual([]);
    expect(await archiveThread(bot)).toMatchObject({ ok: true });
    const archived = (await archivedRows(bot)).map((row) => row.id);
    expect(archived).toEqual(expect.arrayContaining(["m-t1", read!.lastMessageId]));
    expect(await verdict()).toEqual(read!.taintSources);
    expect(await archiveState(bot)).toMatchObject({ taintSources: read!.taintSources });

    await client.say("t3", "anything else?");
    const [next] = await runsOf(bot);
    expect(next).toMatchObject({
      operationId: "t3",
      tainted: true,
      taintSources: read!.taintSources,
    });
    expect(await storedTaint(read!.runId)).not.toEqual([]);
  }, 60_000);

  it("对照：干净线程搬家后，下一个 Run 仍不污染", async () => {
    const bot = await createBot("Clean");
    const client = await open(bot);
    await client.say("c1", "hello");
    await seedRows(bot, 120);
    expect(await archiveThread(bot)).toMatchObject({ ok: true });
    expect(await archiveState(bot)).toMatchObject({ taintSources: [], customOrigin: false });
    await client.say("c2", "again");
    expect((await runsOf(bot))[0]).toMatchObject({ operationId: "c2", tainted: false });
  }, 60_000);
});

describe("staging 实测入口（`/internal/archive-probe`）", () => {
  const probe = (label: string, body: unknown, token = "test-archive-probe-token") =>
    exports.default.fetch(
      new Request(`${ORIGIN}/v1/internal/archive-probe/${label}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );

  it("token 不对 → 404；seed → walk → archive → walk：搬家后翻页结果不变", async () => {
    expect((await probe("rehearsal", { op: "stats" }, "wrong")).status).toBe(404);
    for (let i = 0; i < 2; i += 1) {
      expect((await probe("rehearsal", { op: "seed", rows: 150, textChars: 50 })).status).toBe(200);
    }
    const before = await (await probe("rehearsal", { op: "walk" })).json<Record<string, unknown>>();
    expect(before).toMatchObject({ count: 299 });
    const archived = await (
      await probe("rehearsal", { op: "archive" })
    ).json<Record<string, unknown>>();
    expect(archived).toMatchObject({ outcome: { ok: true, moved: 298 } });
    const after = await (await probe("rehearsal", { op: "walk" })).json<Record<string, unknown>>();
    expect(after).toMatchObject({ count: 299, sha256: before["sha256"] });
  }, 60_000);
});
