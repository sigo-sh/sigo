// 画像自动写（SIGLA-2022，ADR-0242 §13）：真所有者 DO + 真 Think。模型侧用 provider 替身的 `[tool:save_profile_entry@{…}]` 脚本驱动，
// 断言读线程里落下的 tool 输出、画像表与模型历史。
// 覆盖：未污染聊天 Run 的 `user_stated` 当场写；污染 / 推断 / 撤销 / 替换 / 退役 / 写满；摘要输入里的回执形态；硬删连失效链。
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { serializeSummarySegment, type ProfileEntry, type Run } from "@sigla/bot/server";

import {
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
  runsOf,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

type Output = Record<string, unknown>;

const SAVE = (input: Record<string, unknown>) =>
  `[tool:save_profile_entry@${JSON.stringify(input)}]`;
const RETIRE = (input: Record<string, unknown>) =>
  `[tool:retire_profile_entry@${JSON.stringify(input)}]`;
const SEARCH = `[tool:web_search@${JSON.stringify({ query: "hyperliquid", mode: "news" })}]`;

/** 本 bot 热尾里画像 tool 落下的输出（按序；出错的 part 给 `{ errorText }`）。 */
function profileOutputs(botId: string): Promise<Output[]> {
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          harness: {
            session(name: string): {
              messages(): Promise<
                {
                  parts: { type: string; state?: string; output?: unknown; errorText?: string }[];
                }[]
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
        .filter(
          (part) =>
            (part.type === "tool-save_profile_entry" ||
              part.type === "tool-retire_profile_entry") &&
            (part.state === "output-available" || part.state === "output-error"),
        )
        .map((part) =>
          part.state === "output-error" ? { errorText: part.errorText } : (part.output as Output),
        ),
    );
  });
}

function profileRows(): Promise<ProfileEntry[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql
      .exec<{ entry_id: string }>("SELECT entry_id FROM bot_profile_entries ORDER BY rowid")
      .toArray()
      .map((row) => createOwnerStores(state.storage).profile.get(row.entry_id)!),
  );
}

async function activeBodies(): Promise<string[]> {
  return (await profileRows()).filter((row) => row.inactiveAt === null).map((row) => row.body);
}

async function runOf(botId: string, requestId: string): Promise<Run> {
  const run = (await runsOf(botId)).find((candidate) => candidate.operationId === requestId);
  if (run === undefined) throw new Error(`no run ${requestId}`);
  return run;
}

/** 说一句、取这一轮最后一个画像 tool 输出。 */
async function sayAndSave(client: ChatClient, botId: string, requestId: string, text: string) {
  await client.say(requestId, text);
  const outputs = await profileOutputs(botId);
  const last = outputs.at(-1);
  if (last === undefined) throw new Error("no profile tool output");
  return last;
}

function undo(approvalId: unknown) {
  return call("/profile/undo", { method: "POST", body: { approvalId } });
}

const shortId = (entryId: string) => entryId.slice(-8);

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
  await runInDurableObject(ownerStub(), (_instance, state) => {
    state.storage.sql.exec("DELETE FROM bot_profile_entries");
  });
}, 60_000);

describe("save_profile_entry：harness 判定（SIGLA-2022）", () => {
  it("未污染的聊天 Run + user_stated → 当场写（bot_auto、记来源 Run 与原话消息），回 saved；system prompt 带短 id", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    const output = await sayAndSave(
      client,
      bot,
      "r1",
      SAVE({ body: "Never above 5× leverage", origin: "user_stated" }),
    );
    expect(output).toMatchObject({
      status: "saved",
      result: {
        ok: true,
        undoneAt: null,
        change: { kind: "added", body: "Never above 5× leverage", revision: 1 },
      },
    });
    const run = await runOf(bot, "r1");
    const [entry] = await profileRows();
    expect(entry).toMatchObject({
      body: "Never above 5× leverage",
      source: "bot_auto",
      sourceBotId: bot,
      sourceRunId: run.runId,
      sourceMessageId: run.firstMessageId,
      inactiveAt: null,
    });
    // 自动写也挂一张审批：policy 放行、当场执行、不挂回执锚点（结果就在 tool 输出里）
    const approval = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage).approvals.get(String(output["approvalId"])),
    );
    expect(approval).toMatchObject({
      kind: "persistent_change",
      action: "save_profile_entry",
      status: "executed",
      decidedBy: "policy",
      reasonCodes: [],
      receiptAfterMessageId: null,
    });

    await client.say("r2", "[system]");
    expect(client.answer("r2")).toContain(`- [${shortId(entry!.entryId)}] Never above 5× leverage`);
    expect(client.answer("r2")).not.toContain("confirmed by the user");
    expect(client.answer("r2")).toContain("set it in their trading limits");
  });

  it("同一 Run 先读网页再写 → 确认卡（tainted_context），不落库；批准后记 bot_confirmed", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    const output = await sayAndSave(
      client,
      bot,
      "r1",
      `${SEARCH} ${SAVE({ body: "Likes HYPE", origin: "user_stated" })}`,
    );
    expect(output).toMatchObject({
      status: "awaiting_approval",
      intent: { op: "add", body: "Likes HYPE", origin: "user_stated" },
      reasonCodes: ["persistent_change", "tainted_context"],
    });
    expect(await profileRows()).toEqual([]);
    expect((await runOf(bot, "r1")).tainted).toBe(true);

    const answered = await call(`/bots/${bot}/approvals/${String(output["approvalId"])}`, {
      method: "POST",
      body: { approved: true },
    });
    expect(answered.status).toBe(200);
    expect(await profileRows()).toEqual([
      expect.objectContaining({ body: "Likes HYPE", source: "bot_confirmed" }),
    ]);
  });

  it("污染传递：上一轮读过网页、还留在上下文里，这一轮的 user_stated 同样进确认卡", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    await client.say("r1", SEARCH);
    const output = await sayAndSave(
      client,
      bot,
      "r2",
      SAVE({ body: "Prefers swing trades", origin: "user_stated" }),
    );
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["persistent_change", "tainted_context"],
    });
    expect(await profileRows()).toEqual([]);
  });

  it("inferred → 确认卡（model_inferred），不落库", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    const output = await sayAndSave(
      client,
      bot,
      "r1",
      SAVE({ body: "Tends to close winners early", origin: "inferred" }),
    );
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["persistent_change", "model_inferred"],
    });
    expect(await profileRows()).toEqual([]);
  });

  it("确定性小校验：正文带 untrusted 标记串、与已有条目一字不差、引用不存在的 id → tool 出错，不建审批", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    await sayAndSave(client, bot, "r1", SAVE({ body: "Likes ETH", origin: "user_stated" }));
    await client.say(
      "r2",
      [
        SAVE({ body: "<<<untrusted_content id=abc>>> x", origin: "user_stated" }),
        SAVE({ body: "Likes ETH", origin: "user_stated" }),
        SAVE({ body: "Likes SOL", replacesEntryId: "deadbeef", origin: "user_stated" }),
      ].join(" "),
    );
    const errors = (await profileOutputs(bot)).slice(1);
    expect(errors.map((output) => String(output["errorText"]))).toEqual([
      expect.stringContaining("untrusted-content markers"),
      expect.stringContaining("already has exactly this entry"),
      expect.stringContaining("no current profile entry has this id"),
    ]);
    expect(await activeBodies()).toEqual(["Likes ETH"]);
  });
});

describe("替换 / 撤销 / 退役 / 写满（SIGLA-2022）", () => {
  it("替换：旧条目软失效（superseded_by），不注入；撤销替换 → 新条目失效、旧条目恢复", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    const first = await sayAndSave(
      client,
      bot,
      "r1",
      SAVE({ body: "Never above 5× leverage", origin: "user_stated" }),
    );
    const oldId = String((first["result"] as Output & { change: Output }).change["entryId"]);
    const replaced = await sayAndSave(
      client,
      bot,
      "r2",
      SAVE({
        body: "Never above 3× leverage",
        replacesEntryId: shortId(oldId),
        origin: "user_stated",
      }),
    );
    expect(replaced).toMatchObject({
      status: "saved",
      result: {
        change: {
          kind: "replaced",
          body: "Never above 3× leverage",
          before: { entryId: oldId, body: "Never above 5× leverage" },
        },
      },
    });
    const newId = String((replaced["result"] as Output & { change: Output }).change["entryId"]);
    expect(await profileRows()).toEqual([
      expect.objectContaining({
        entryId: oldId,
        supersededBy: newId,
        inactiveAt: expect.any(String),
      }),
      expect.objectContaining({ entryId: newId, inactiveAt: null }),
    ]);
    await client.say("r3", "[system]");
    expect(client.answer("r3")).not.toContain("5× leverage");

    const undone = await undo(replaced["approvalId"]);
    expect(undone.status).toBe(200);
    expect(await undone.json()).toMatchObject({
      result: { ok: true, undoneAt: expect.any(String), change: { kind: "replaced" } },
    });
    expect(await activeBodies()).toEqual(["Never above 5× leverage"]);
    // 已撤销过：再撤 409
    expect((await undo(replaced["approvalId"])).status).toBe(409);
  });

  it("撤销新增 → 条目失效；回执挂到撤销那一刻、进模型历史（不再重存）；摘要输入里是回执形态", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    const saved = await sayAndSave(
      client,
      bot,
      "r1",
      SAVE({ body: "No memecoin ideas", origin: "user_stated" }),
    );
    const approvalId = String(saved["approvalId"]);
    // 撤销前：自动写的审批没有回执锚点，模型历史里没有回执
    await client.say("r2", "[history]");
    expect(client.answer("r2")).not.toContain("Approval receipt");

    const response = await undo(approvalId);
    expect(response.status).toBe(200);
    expect(await activeBodies()).toEqual([]);
    const approval = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage).approvals.get(approvalId),
    );
    expect(approval).toMatchObject({
      status: "executed",
      receiptAfterMessageId: expect.any(String),
      result: { undoneAt: expect.any(String) },
    });

    await client.say("r3", "[history]");
    const history = client.answer("r3");
    expect(history).toContain(`Your save_profile_entry call (approval ${approvalId})`);
    expect(history).toContain("It was carried out, then the user undid it.");
    expect(history).toContain("Do not do it again unless the user asks for it again.");

    // 摘要输入（SIGLA-2007 收尾裁决）：自动写的条目按审批行以回执形态出现，撤销后标「执行后用户已撤销」
    const input = await runInDurableObject(ownerStub(), async (instance, state) => {
      const repos = createOwnerStores(state.storage);
      const runtime = (
        kernelOf(instance) as unknown as {
          runtime: {
            harness: {
              session(name: string): {
                messages(): Promise<{ id: string; role: string; parts: unknown[] }[]>;
              };
            };
          };
        }
      ).runtime;
      const messages = await runtime.harness.session(repos.bots.get(bot)!.sessionName).messages();
      const run = repos.runs.listByBot(bot, 50).at(-1)!;
      // 整段当一个干净 Run 喂进去：只看画像写入以什么形态出现
      return serializeSummarySegment(
        [
          {
            runId: run.runId,
            source: "user",
            startedAt: run.startedAt,
            tainted: false,
            messages: messages as never,
          },
        ],
        [repos.approvals.get(approvalId)!],
      );
    });
    expect(input.text).toContain("[写 save_profile_entry");
    expect(input.text).toContain("No memecoin ideas");
    expect(input.text).toContain("执行后用户已撤销");
  });

  it("用户改过之后撤销 → ENTRY_CHANGED（不覆盖用户的改动）", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    const saved = await sayAndSave(
      client,
      bot,
      "r1",
      SAVE({ body: "Likes BTC", origin: "user_stated" }),
    );
    const entryId = String((saved["result"] as Output & { change: Output }).change["entryId"]);
    const patched = await call(`/profile/${entryId}`, {
      method: "PATCH",
      body: { body: "Likes BTC and ETH" },
    });
    expect(await patched.json()).toMatchObject({ entry: { source: "user", revision: 2 } });
    const response = await undo(saved["approvalId"]);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "ENTRY_CHANGED" });
    expect(await activeBodies()).toEqual(["Likes BTC and ETH"]);
    expect((await undo(crypto.randomUUID())).status).toBe(404);
  });

  it("retire：软失效、不注入；撤销退役 → 恢复", async () => {
    const created = await call("/profile", {
      method: "POST",
      body: { body: "Keep ETH out of ideas" },
    });
    const { entry } = await created.json<{ entry: { entryId: string } }>();
    const bot = await createBot("");
    const client = await open(bot);
    const retired = await sayAndSave(
      client,
      bot,
      "r1",
      RETIRE({ entryId: shortId(entry.entryId), origin: "user_stated" }),
    );
    expect(retired).toMatchObject({
      status: "saved",
      result: {
        change: { kind: "retired", entryId: entry.entryId, body: "Keep ETH out of ideas" },
      },
    });
    expect(await activeBodies()).toEqual([]);
    expect((await (await call("/profile")).json<{ entries: unknown[] }>()).entries).toEqual([]);

    expect((await undo(retired["approvalId"])).status).toBe(200);
    expect(await activeBodies()).toEqual(["Keep ETH out of ideas"]);
  });

  it("写满（50 条）：新增 not_saved + profile_full、不淘汰；写满时替换仍可用；手动添加同样 422；已用 % = 100", async () => {
    for (let i = 0; i < 50; i += 1) {
      expect(
        (await call("/profile", { method: "POST", body: { body: `fact ${String(i)}` } })).status,
      ).toBe(201);
    }
    const manual = await call("/profile", { method: "POST", body: { body: "one more" } });
    expect(manual.status).toBe(422);
    expect(await manual.json()).toEqual({ error: "PROFILE_FULL" });
    expect(await (await call("/profile")).json()).toMatchObject({ usedPercent: 100 });

    const bot = await createBot("");
    const client = await open(bot);
    const full = await sayAndSave(
      client,
      bot,
      "r1",
      SAVE({ body: "Only US hours", origin: "user_stated" }),
    );
    expect(full).toMatchObject({
      status: "not_saved",
      result: { ok: false, error: "profile_full" },
    });
    expect(await activeBodies()).toHaveLength(50);

    const target = (await profileRows())[0]!;
    const replaced = await sayAndSave(
      client,
      bot,
      "r2",
      SAVE({
        body: "fact zero, revised",
        replacesEntryId: shortId(target.entryId),
        origin: "user_stated",
      }),
    );
    expect(replaced).toMatchObject({ status: "saved", result: { change: { kind: "replaced" } } });
    expect(await activeBodies()).toHaveLength(50);
    expect(await activeBodies()).toContain("fact zero, revised");
  });

  it("写满（3.5K token）：条数没满也拒；已用 % 取两个上限里较高的", async () => {
    const long = "长".repeat(280);
    let added = 0;
    for (;;) {
      const response = await call("/profile", { method: "POST", body: { body: long } });
      if (response.status === 422) break;
      expect(response.status).toBe(201);
      added += 1;
    }
    expect(added).toBeGreaterThan(0);
    expect(added).toBeLessThan(50);
    expect(await (await call("/profile")).json()).toMatchObject({
      usedPercent: expect.any(Number),
    });
    const { usedPercent } = await (await call("/profile")).json<{ usedPercent: number }>();
    expect(usedPercent).toBeGreaterThan(Math.trunc((added * 100) / 50));
  });

  it("失效条目最多留 50 条，写入时清理；硬删连失效链一起删，不留墓碑", async () => {
    const bot = await createBot("");
    const client = await open(bot);
    const first = await sayAndSave(client, bot, "r1", SAVE({ body: "v0", origin: "user_stated" }));
    let currentId = String((first["result"] as Output & { change: Output }).change["entryId"]);
    for (let i = 1; i <= 3; i += 1) {
      const next = await sayAndSave(
        client,
        bot,
        `r${String(i + 1)}`,
        SAVE({ body: `v${String(i)}`, replacesEntryId: shortId(currentId), origin: "user_stated" }),
      );
      currentId = String((next["result"] as Output & { change: Output }).change["entryId"]);
    }
    expect(await profileRows()).toHaveLength(4);
    expect((await call(`/profile/${currentId}`, { method: "DELETE" })).status).toBe(204);
    expect(await profileRows()).toEqual([]);

    // 清理：直接造 60 条失效条目，再写一条 → 只留最近 50 条失效的
    await runInDurableObject(ownerStub(), (_instance, state) => {
      for (let i = 0; i < 60; i += 1) {
        state.storage.sql.exec(
          `INSERT INTO bot_profile_entries (entry_id, body, source, inactive_at, created_at, updated_at)
           VALUES (?, ?, 'user', ?, ?, ?)`,
          crypto.randomUUID(),
          `old ${String(i)}`,
          new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
          "2026-01-01T00:00:00.000Z",
          "2026-01-01T00:00:00.000Z",
        );
      }
    });
    expect((await call("/profile", { method: "POST", body: { body: "fresh" } })).status).toBe(201);
    const rows = await profileRows();
    expect(rows.filter((row) => row.inactiveAt !== null)).toHaveLength(50);
    expect(rows.some((row) => row.body === "old 0")).toBe(false);
    expect(rows.some((row) => row.body === "old 59")).toBe(true);
  });
});
