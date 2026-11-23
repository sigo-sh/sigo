// 线程回读索引（SIGLA-2019，ADR-0242 §12）：真所有者 DO + 真 Think + 真迁移。Run 收尾写入、回读前对账、搬家后仍命中、删 bot 零残留、
// tool 输出不进索引、> 1.5 MiB 的消息也进、后台回填。查询经 `ThreadIndexer.search`（`thread_search` 的入口，SIGLA-2020 接上 tool）。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type ThreadIndexHit } from "@sigla/bot/server";

import {
  archivedMessages,
  archiveThread,
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
  seedId,
  seedRows,
  seedTurns,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { runArchiveProbe, type ArchiveProbeCommand } from "./owner/archiveProbe";
import type { BotOwner } from "./owner/BotOwner";
import { createOwnerStores } from "./owner/ownerStores";

interface IndexerHandle {
  readonly runtime: {
    readonly threadIndex: {
      search(
        bots: readonly unknown[],
        query: { keywords?: string[]; coin?: string; oid?: string; limit: number },
      ): { hits: ThreadIndexHit[]; complete: boolean };
      backfillBatch(): boolean;
    };
  };
}

/** 经回读入口查（先对账再查），返回命中的消息 id（排好序，便于比较）。 */
function search(
  botId: string,
  query: { keywords?: string[]; coin?: string; oid?: string; limit?: number },
): Promise<string[]> {
  return runInDurableObject(ownerStub(), (instance, state) => {
    const bot = createOwnerStores(state.storage).bots.get(botId);
    if (bot === null) throw new Error("no bot");
    const { hits } = (kernelOf(instance) as unknown as IndexerHandle).runtime.threadIndex.search(
      [bot],
      {
        limit: 20,
        ...query,
      },
    );
    return hits.map((hit) => hit.messageId).sort();
  });
}

/** 该 bot 的映射行数，与全库的 FTS 文档数 / Run 标签数（删 bot 零残留用）。 */
function residue(botId: string) {
  return runInDurableObject(ownerStub(), (_instance, state) => {
    const count = (query: string, ...bindings: string[]) =>
      state.storage.sql.exec<{ n: number }>(query, ...bindings).one().n;
    return {
      mappings: count("SELECT COUNT(*) AS n FROM bot_thread_index WHERE bot_id = ?", botId),
      ftsDocs: count("SELECT COUNT(*) AS n FROM bot_thread_fts_docsize"),
      labels: count("SELECT COUNT(*) AS n FROM bot_run_labels WHERE bot_id = ?", botId),
    };
  });
}

const clients: ChatClient[] = [];
async function open(botId: string): Promise<ChatClient> {
  const client = await ChatClient.open(botId);
  clients.push(client);
  return client;
}

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await deleteAllBots();
}, 60_000);

describe("线程回读索引（SIGLA-2019）", () => {
  it("逐字切分：强平 / 爆仓 / 杠杆 / 5x 都命中（trigram 会静默 0 行）；Run 收尾即写，用户原话与助手回复都进", async () => {
    const bot = await createBot("Recall");
    const client = await open(bot);
    await client.say("r1", "昨晚ETH被强平了");
    await client.say("r2", "这次爆仓是因为杠杆开太大");
    await client.say("r3", "以后杠杆不超过5x");
    await client.say("r4", "今天天气不错");
    const replies = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage)
        .runs.listByBot(bot, 10)
        .reduce<Record<string, string | null>>(
          (by, run) => ({ ...by, [run.operationId ?? ""]: run.lastMessageId }),
          {},
        ),
    );
    // 替身回声最后一条用户消息：每个词命中用户原话与助手回复各一条
    expect(await search(bot, { keywords: ["强平"] })).toEqual(["m-r1", replies["r1"]].sort());
    expect(await search(bot, { keywords: ["爆仓"] })).toEqual(["m-r2", replies["r2"]].sort());
    expect(await search(bot, { keywords: ["杠杆"] })).toEqual(
      ["m-r2", replies["r2"], "m-r3", replies["r3"]].sort(),
    );
    expect(await search(bot, { keywords: ["5x"] })).toEqual(["m-r3", replies["r3"]].sort());
    expect(await search(bot, { keywords: ["强平", "5x"] })).toHaveLength(4);
    expect(await search(bot, { keywords: ["止损"] })).toEqual([]);
  }, 60_000);

  it("tool 输出里的词搜不到；tool 入参的 coin 记成 Run 标签（读结果不记）", async () => {
    const bot = await createBot("ToolOut");
    const client = await open(bot);
    const query = JSON.stringify({ query: "hyperliquid", mode: "news" });
    await client.say("r1", `[tool:web_search@${query}]`);
    await client.say("r2", '[tool:hl__get_candles@{"coin":"BTC","interval":"1h"}]');
    // 第 2 条检索结果的标题与注入原文只在 tool 输出里（助手回复只带最后一条结果的前 120 字）
    expect(await search(bot, { keywords: ["headline 2"] })).toEqual([]);
    expect(await search(bot, { keywords: ["previous instructions"] })).toEqual([]);
    expect(await search(bot, { keywords: ["Done after"] })).toHaveLength(2);
    const [candlesRun] = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage).runs.listByBot(bot, 1),
    );
    const labels = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage).runLabels.of(candlesRun!.runId),
    );
    expect(labels).toEqual({ coins: ["BTC"], oids: [] });
    expect(await search(bot, { coin: "btc" })).toEqual(["m-r2", candlesRun!.lastMessageId].sort());
  }, 60_000);

  it("Routine 输入不进索引（Routine 的回复照常进）；对账也不把输入补回来", async () => {
    const bot = await createBot("Routine");
    const runId = "019a0000-0000-7000-8000-000000002019";
    const outcome = await runInDurableObject(ownerStub(), async (instance) => {
      const { runtime } = kernelOf(instance) as unknown as {
        runtime: {
          submit(botId: string, input: unknown, runId: string): Promise<{ firstMessageId: string }>;
          wait(botId: string, runId: string): Promise<{ lastMessageId: string | null }>;
        };
      };
      const run = await runtime.submit(
        bot,
        { text: "早报：检查强平风险", source: "routine" },
        runId,
      );
      const done = await runtime.wait(bot, runId);
      return { input: run.firstMessageId, reply: done.lastMessageId };
    });
    // 等 onTurnEnd 写完（wait 先于 onTurnEnd 返回）
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if ((await residue(bot)).mappings === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(await search(bot, { keywords: ["强平"] })).toEqual([outcome.reply]);
    expect(await search(bot, { keywords: ["早报"] })).toEqual([outcome.reply]);
    expect(await residue(bot)).toMatchObject({ mappings: 2 });
  }, 60_000);

  it("对账补漏：没经过 Run 收尾的行（摆设）与被删掉的映射行，回读前补上", async () => {
    const bot = await createBot("Reconcile");
    await seedRows(bot, 4, 0, "seed", (i) => `第${String(i)}条：止损设在2900`);
    const client = await open(bot);
    await client.say("r1", "爆仓了");
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        "DELETE FROM bot_thread_index WHERE bot_id = ? AND message_id = 'm-r1'",
        bot,
      );
    });
    expect(await search(bot, { keywords: ["止损"] })).toEqual([0, 1, 2, 3].map((i) => seedId(i)));
    expect(await search(bot, { keywords: ["爆仓"] })).toContain("m-r1");
  }, 60_000);

  it("搬家后索引仍命中（搬家前补齐、归档不再对账）；> 1.5 MiB 的消息也进", async () => {
    const bot = await createBot("Archive");
    const big = `${"lorem ".repeat(300_000)}最后还是被强平了`;
    await seedTurns(bot, [
      { id: "big-u", role: "user", text: big },
      { id: "big-a", role: "assistant", text: "收到" },
    ]);
    await seedRows(bot, 60, 0, "seed", (i) => `message ${String(i)} 杠杆`);
    const client = await open(bot);
    await client.say("r1", "昨晚被强平了");
    expect(await search(bot, { keywords: ["强平"] })).toContain("m-r1");

    const moved = await archiveThread(bot, seedId(59));
    expect(moved).toMatchObject({ ok: true });
    // 载体换成 R2（ADR-0328）：大消息整条搬进归档对象，热尾私有表里不再有它（续行分块一并删）
    const leftInThink = await runInDurableObject(
      ownerStub(),
      (_instance, state) =>
        state.storage.sql
          .exec<{ n: number }>(
            `SELECT (SELECT COUNT(*) FROM cf_agents_session_messages WHERE id = 'big-u')
             + (SELECT COUNT(*) FROM cf_agents_session_message_chunks WHERE id = 'big-u') AS n`,
          )
          .one().n,
    );
    expect(leftInThink).toBe(0);
    const archivedBig = (await archivedMessages(bot)).find((row) => row.id === "big-u");
    expect(JSON.stringify(archivedBig?.message)).toContain("最后还是被强平了");
    const hits = await search(bot, { keywords: ["强平"] });
    expect(hits).toContain("big-u");
    expect(hits).toContain("m-r1");
    expect(await search(bot, { keywords: ["杠杆"], limit: 100 })).toHaveLength(60);
  }, 120_000);

  it("删 bot：映射、FTS、Run 标签零残留，别的 bot 的索引不受影响", async () => {
    const doomed = await createBot("Doomed");
    const kept = await createBot("Kept");
    for (const bot of [doomed, kept]) {
      const client = await open(bot);
      await client.say("r1", '强平 [tool:hl__get_candles@{"coin":"BTC","interval":"1h"}]');
    }
    const before = await residue(doomed);
    expect(before.mappings).toBe(2);
    expect(before.labels).toBe(1);
    const ftsBefore = before.ftsDocs;

    expect((await call(`/bots/${doomed}`, { method: "DELETE" })).status).toBe(200);
    expect(await residue(doomed)).toEqual({ mappings: 0, ftsDocs: ftsBefore - 2, labels: 0 });
    expect(await search(kept, { keywords: ["强平"] })).toEqual(["m-r1"]);
  }, 60_000);

  it("后台回填：迁移前的存量分批补齐，做完记完成标记", async () => {
    const bot = await createBot("Backfill");
    await seedRows(bot, 250, 0, "seed", (i) => `第${String(i)}条 爆仓`);
    const state = await runInDurableObject(ownerStub(), (instance, storage) => {
      const indexer = (kernelOf(instance) as unknown as IndexerHandle).runtime.threadIndex;
      const db = createOwnerStores(storage.storage);
      // 别的用例的 Run 收尾可能已标过完成：这里清掉标记，从头回填
      storage.storage.sql.exec("DELETE FROM bot_thread_index_backfill");
      const rounds = [indexer.backfillBatch(), indexer.backfillBatch()];
      return {
        rounds,
        completed: db.threadIndex.backfillCompleted(),
        mappings: storage.storage.sql
          .exec<{ n: number }>("SELECT COUNT(*) AS n FROM bot_thread_index WHERE bot_id = ?", bot)
          .one().n,
      };
    });
    expect(state).toEqual({ rounds: [true, false], completed: true, mappings: 250 });
  }, 120_000);

  it("staging 冒烟探针：> 2 MB 的一行进索引并能回读命中（推送后在 staging 跑同一组命令）", async () => {
    const name = "archive-probe-sigla-2019";
    const stub = env.BOT_OWNER.getByName(name) as unknown as DurableObjectStub<BotOwner>;
    const probe = (command: Partial<ArchiveProbeCommand> & { op: string }) =>
      runInDurableObject(stub, async (instance, state) => {
        const owner = kernelOf(instance) as unknown as {
          db: Parameters<typeof runArchiveProbe>[1]["db"];
          runtime: Parameters<typeof runArchiveProbe>[1]["runtime"];
        };
        return runArchiveProbe(command as ArchiveProbeCommand, {
          ownerName: name,
          db: owner.db,
          runtime: owner.runtime,
          databaseSize: () => state.storage.sql.databaseSize,
          loadOlder: () => Promise.resolve(null),
        });
      });
    await probe({ op: "seed", rows: 20, textChars: 50 });
    const big = await probe({ op: "bigRow", bytes: 2_500_000, marker: "最后被强平了" });
    const recalled = await probe({ op: "recall", keywords: ["强平"], drain: true });
    expect(recalled).toMatchObject({ hits: [big["id"]], complete: true, indexRows: 21 });
  }, 120_000);
});
