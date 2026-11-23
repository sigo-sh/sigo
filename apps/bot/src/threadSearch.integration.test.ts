// `thread_search`（SIGLA-2020，ADR-0242 §12）：真所有者 DO + 真 Think + 真索引（SIGLA-2019）。模型侧用 provider 替身的
// `[tool:thread_search@{…}]` 脚本驱动，断言读线程里落下的 tool 输出。
// 覆盖：污染 Run 隔离与 `includeUntrusted` 后的人审、每 Run 4 次与单次 4K、`all_bots` 来源标注、聊天跳热尾、发送日期戳不破前缀。
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type Run, type ThreadSearchOutput } from "@sigla/bot/server";

import {
  archiveThread,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
  runsOf,
  seedTurns,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

type Output = Partial<ThreadSearchOutput> & { readonly error?: string };

/** 本 bot 热尾里 `thread_search` 落下的输出（按序）。 */
function searchOutputs(botId: string): Promise<Output[]> {
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          harness: {
            session(name: string): {
              messages(): Promise<
                { parts: { type: string; state?: string; output?: unknown }[] }[]
              >;
            };
          };
        };
      }
    ).runtime;
    const bot = createOwnerStores(state.storage).bots.get(botId);
    if (bot === null) throw new Error("no bot");
    const messages = await runtime.harness.session(bot.sessionName).messages();
    return messages.flatMap((message) =>
      message.parts
        .filter((part) => part.type === "tool-thread_search" && part.state === "output-available")
        .map((part) => part.output as Output),
    );
  });
}

/** 按 operation（= 请求 id）取 Run。 */
async function runOf(botId: string, requestId: string): Promise<Run> {
  const run = (await runsOf(botId)).find((candidate) => candidate.operationId === requestId);
  if (run === undefined) throw new Error(`no run ${requestId}`);
  return run;
}

const search = (input: Record<string, unknown>, times = 1) =>
  `[tool:thread_search${times > 1 ? `*${String(times)}` : ""}@${JSON.stringify(input)}]`;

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

describe("thread_search（SIGLA-2020）", () => {
  it("污染 Run 的助手文本默认不给正文（只进 withheld）；includeUntrusted 后包装返回，Run 污染位为 true，写意图进人审", async () => {
    const bot = await createBot("Recall");
    const client = await open(bot);
    await client.say("r1", "开空ETH，理由是资金费率转正");
    await client.say("r2", "开空BTC，网页说要跌");
    await client.say("pad", "好的");
    const dirty = await runOf(bot, "r2");
    expect(await archiveThread(bot, dirty.lastMessageId ?? "")).toMatchObject({ ok: true });
    // 搬家之后才把 r2 标成污染 Run：归档状态没继承污染，后面 Run 的污染只能来自回读
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        `UPDATE bot_runs SET taint_sources_json = '[{"kind":"web","ref":"example.com"}]' WHERE run_id = ?`,
        dirty.runId,
      );
    });
    const clean = await runOf(bot, "r1");

    await client.say("r3", search({ keywords: ["开空"] }));
    const [plain] = await searchOutputs(bot);
    expect(plain?.hits?.map((hit) => hit.messageId).sort()).toEqual(
      ["m-r1", clean.lastMessageId, "m-r2"].sort(),
    );
    expect(plain?.withheld).toEqual([expect.objectContaining({ runId: dirty.runId })]);
    expect(JSON.stringify(plain)).not.toContain("网页说要跌\n");
    expect(plain?.hits?.some((hit) => hit.messageId === dirty.lastMessageId)).toBe(false);
    expect(await runOf(bot, "r3")).toMatchObject({ readUntrusted: false, tainted: false });

    const propose = `[tool:save_profile_entry@${JSON.stringify({ body: "Shorts on funding flips", origin: "user_stated" })}]`;
    await client.say("r4", `${search({ keywords: ["开空"], includeUntrusted: true })} ${propose}`);
    const [, wrapped] = await searchOutputs(bot);
    const dirtyHit = wrapped?.hits?.find((hit) => hit.messageId === dirty.lastMessageId);
    expect(dirtyHit?.text).toMatch(/^<<<untrusted_content id="[^"]+">>>\n/);
    expect(wrapped?.withheld).toEqual([]);
    // 聊天跳热尾：r3 的输入（JSON 里也有「开空」）与回复都在热尾，不回读
    expect(wrapped?.hits?.some((hit) => hit.messageId === "m-r3")).toBe(false);
    const proposer = await runOf(bot, "r4");
    expect(proposer).toMatchObject({ readUntrusted: true, tainted: true });
    const reasons = await runInDurableObject(ownerStub(), (_instance, state) =>
      state.storage.sql
        .exec<{ reason_codes_json: string }>(
          "SELECT reason_codes_json FROM bot_approvals WHERE bot_id = ? AND source_run_id = ?",
          bot,
          proposer.runId,
        )
        .toArray(),
    );
    expect(reasons).toHaveLength(1);
    expect(JSON.parse(reasons[0]!.reason_codes_json)).toContain("tainted_context");
  }, 90_000);

  it("端点上下文的回复：本 Run 不在端点上时隔离；includeUntrusted 取回后本 Run 记端点来源位、不记读第三方文本（ADR-0242 §14）", async () => {
    const bot = await createBot("Endpoint");
    const client = await open(bot);
    await client.say("r1", "做空的理由：端点说的");
    await client.say("pad", "好的");
    const endpoint = await runOf(bot, "r1");
    expect(await archiveThread(bot, endpoint.lastMessageId ?? "")).toMatchObject({ ok: true });
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE bot_runs SET custom_context = 1 WHERE run_id = ?",
        endpoint.runId,
      );
    });
    await client.say("r2", search({ keywords: ["做空"] }));
    await client.say("r3", search({ keywords: ["做空"], includeUntrusted: true }));
    const [plain, included] = await searchOutputs(bot);
    expect(plain?.withheld).toEqual([expect.objectContaining({ runId: endpoint.runId })]);
    expect(await runOf(bot, "r2")).toMatchObject({ customContext: false, tainted: false });
    expect(included?.hits?.some((hit) => hit.messageId === endpoint.lastMessageId)).toBe(true);
    // 端点来源位由回读当场落；包装段进了下一次模型调用的上下文，beforeTurn 照 §14「切离后按污染处理」再打污染位（只会更严）。
    // 不是读第三方文本：readUntrusted 仍为 false。
    expect(await runOf(bot, "r3")).toMatchObject({
      customContext: true,
      tainted: true,
      readUntrusted: false,
    });
  }, 60_000);

  it("Run 过了保留期查不到（runs 行已删）：回复按污染处理（fail-closed）", async () => {
    const bot = await createBot("Expired");
    const client = await open(bot);
    await client.say("r1", "做空的理由：资金费率");
    await client.say("pad", "好的");
    const old = await runOf(bot, "r1");
    expect(await archiveThread(bot, old.lastMessageId ?? "")).toMatchObject({ ok: true });
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM bot_runs WHERE run_id = ?", old.runId);
    });
    await client.say("r2", search({ keywords: ["做空"] }));
    const [output] = await searchOutputs(bot);
    expect(output?.hits?.map((hit) => hit.messageId)).toEqual(["m-r1"]);
    expect(output?.withheld).toEqual([expect.objectContaining({ runId: old.runId })]);
  }, 60_000);

  it("每 Run 超 4 次返回结构化错误（不计入预算）；单次超 4K 截断并标 truncated，跨标点的逐字命中被滤掉", async () => {
    const bot = await createBot("Limits");
    await seedTurns(bot, [
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `long-${String(i)}`,
        role: "user" as const,
        text: `第${String(i)}次：资金费率${"理由很长".repeat(220)}`,
      })),
      { id: "cross", role: "user", text: "资金。费率之外" },
      { id: "tail", role: "assistant", text: "收到" },
      { id: "pad-u", role: "user", text: "好的" },
      { id: "pad-a", role: "assistant", text: "嗯" },
    ]);
    expect(await archiveThread(bot, "tail")).toMatchObject({ ok: true });
    const client = await open(bot);
    await client.say("r1", search({ keywords: ["资金费率"], limit: 10 }, 5));
    const outputs = await searchOutputs(bot);
    expect(outputs).toHaveLength(5);
    const [first] = outputs;
    expect(first?.truncated).toBe(true);
    expect(first?.hits?.[0]?.truncated).toBe(true);
    expect(first?.hits?.length).toBeLessThan(10);
    expect(first?.hits?.some((hit) => hit.messageId === "cross")).toBe(false);
    expect(outputs.slice(0, 4).every((output) => output.error === undefined)).toBe(true);
    expect(outputs[4]).toMatchObject({ error: "thread_search_limit_exceeded" });
    expect(await runOf(bot, "r1")).toMatchObject({ toolCallCount: 4 });
  }, 60_000);

  it("默认只查本 bot；scope all_bots 跨 bot 并标来源 bot", async () => {
    const mine = await createBot("Mine");
    const other = await createBot("Other");
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec("UPDATE bot_bots SET name = 'Other' WHERE bot_id = ?", other);
    });
    const otherClient = await open(other);
    await otherClient.say("o1", "开空SOL，理由乙");
    const client = await open(mine);
    await client.say("r1", "开空SOL，理由甲");
    await client.say("pad", "好的");
    expect(await archiveThread(mine, (await runOf(mine, "r1")).lastMessageId ?? "")).toMatchObject({
      ok: true,
    });
    await client.say("r2", search({ keywords: ["开空SOL"] }));
    await client.say("r3", search({ keywords: ["开空SOL"], scope: "all_bots" }));
    const [own, all] = await searchOutputs(mine);
    expect(new Set(own?.hits?.map((hit) => hit.sourceBot.id))).toEqual(new Set([mine]));
    expect(own?.hits?.some((hit) => hit.messageId === "m-r1")).toBe(true);
    const fromOther = all?.hits?.filter((hit) => hit.sourceBot.id === other) ?? [];
    expect(fromOther.map((hit) => hit.messageId)).toContain("m-o1");
    expect(fromOther.every((hit) => hit.sourceBot.name === "Other")).toBe(true);
    expect(all?.hits?.some((hit) => hit.sourceBot.id === mine)).toBe(true);
  }, 60_000);

  it("发送日期挂在 user 消息上、不进 system：换天后 system 逐字不变，历史前缀逐字不变", async () => {
    const bot = await createBot("Prefix");
    const client = await open(bot);
    await client.say("r1", "早上好");
    // r1 改成三个月前发的：之后每次调用它的戳都是那天
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE cf_agents_session_messages SET created_at = ? WHERE id = 'm-r1'",
        Date.parse("2026-08-01T09:00:00Z"),
      );
    });
    await client.say("r2", "[history]");
    await client.say("r3", "[history]");
    await client.say("s1", "[system]");
    await client.say("s2", "[system]");
    const r2 = client.answer("r2");
    const r3 = client.answer("r3");
    const today = new Date().toISOString().slice(0, 10);
    expect(r2).toContain("user: [2026-08-01 UTC]早上好");
    expect(r2).toContain(`user: [${today} UTC][history]`);
    // 前缀缓存：后一次请求的历史以前一次的整段请求开头
    expect(r3.startsWith(`${r2.replace(/^History: /, "History: ")} | `)).toBe(true);
    expect(client.answer("s1")).toBe(client.answer("s2"));
    expect(client.answer("s1")).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(client.answer("s1")).toContain("starts with the UTC date it was sent");
  }, 60_000);
});
