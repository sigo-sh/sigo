// bot 自写 skill 的自动写一侧（SIGLA-2489，ADR-0307 §8）：真所有者 DO + 真 Think，模型侧用 provider 替身的 `[tool:…]` 脚本。
// 未污染聊天 Run 里所有者要求 → 当场写出可信版本（`origin = bot_write`、写入者 = 该 bot + 线程、缺省仅本 bot 可见）、回执可 Undo（新建 = 硬删，
// 修改 = 恢复到父版本）；修改正文 `edits` 唯一匹配；没读过就改 → `not_loaded`；锁定 → `skill_locked`；关开关 → tool 不挂；每 Run 第 3 次被拒；
// 24 h 第 11 次自动写转 `awaiting_approval`。
import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { type SkillDetail, type SkillVersionSummary } from "@sigla/skills/server";

import {
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
  ownerStub,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

const NEW_SKILL = {
  name: "funding-review",
  title: "Funding review",
  description: "Review funding on open positions. Use when asked about funding.",
  body: "1. List positions.\n2. Check funding.\n3. Summarize.",
  changeNote: "Saved the funding review steps you asked for.",
  origin: "user_requested",
};

const OWNER_DRAFT = {
  name: "risk-scan",
  title: "Risk Check",
  description: "Check position risk before any order. Use before trading.",
  body: "Step one: list positions.\nStep two: check margin.\nStep two: check margin.",
};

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
  await call("/skills/settings", { method: "PUT", body: { botWritesEnabled: true } });
  await runInDurableObject(ownerStub(), (_instance, state) => {
    for (const table of [
      "skill_thread_refs",
      "skill_bot_scopes",
      "skill_version_files",
      "skill_versions",
      "skill_blobs",
      "skill_entries",
    ]) {
      state.storage.sql.exec(`DELETE FROM ${table}`);
    }
  });
});

afterAll(deleteAllBots);

const tool = (name: string, input: unknown) => `[tool:${name}@${JSON.stringify(input)}]`;

/** 本 bot 热尾里某 tool 落下的输出（按序）。 */
function toolOutputs(botId: string, name: string): Promise<Record<string, unknown>[]> {
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          harness: {
            session(session: string): {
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
        .filter((part) => part.type === `tool-${name}` && part.state === "output-available")
        .map((part) => part.output as Record<string, unknown>),
    );
  });
}

async function lastSaveOutput(botId: string): Promise<Record<string, unknown>> {
  const outputs = await toolOutputs(botId, "save_skill");
  return outputs.at(-1)!;
}

async function skills(): Promise<SkillDetail[]> {
  const { skills: list } = await (await call("/skills")).json<{ skills: SkillDetail[] }>();
  return list;
}

async function skill(skillId: string): Promise<SkillDetail | null> {
  const response = await call(`/skills/${skillId}`);
  if (response.status === 404) return null;
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

async function versions(skillId: string): Promise<SkillVersionSummary[]> {
  return (
    await (
      await call(`/skills/${skillId}/versions`)
    ).json<{
      versions: SkillVersionSummary[];
    }>()
  ).versions;
}

async function createOwnerSkill(): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body: OWNER_DRAFT });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

function undo(approvalId: unknown) {
  return call("/skills/undo", { method: "POST", body: { approvalId } });
}

function botSession(botId: string): Promise<string> {
  return runInDurableObject(ownerStub(), (_instance, state) => {
    const bot = createOwnerStores(state.storage).bots.get(botId);
    if (bot === null) throw new Error("no bot");
    return bot.sessionName;
  });
}

describe("bot 自写 skill：自动写（ADR-0307 §8）", () => {
  it("未污染聊天 Run 所有者要求 → 当场写出可信版本（仅本 bot 可见、启用）；回执 Undo = 硬删、撤销写进回执", async () => {
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${tool("save_skill", NEW_SKILL)} save it`);
    const output = await lastSaveOutput(bot);
    expect(output).toMatchObject({
      status: "saved",
      result: {
        ok: true,
        change: { kind: "created", name: NEW_SKILL.name, version: 1, parentVersion: null },
        undoneAt: null,
      },
    });
    const [saved] = await skills();
    expect(saved).toMatchObject({
      name: NEW_SKILL.name,
      origin: "bot_write",
      trust: "trusted",
      enabled: true,
      locked: false,
      scope: { mode: "bots", botIds: [bot] },
    });
    const [v1] = await versions(saved!.skillId);
    expect(v1).toMatchObject({
      origin: "bot_write",
      changeNote: NEW_SKILL.changeNote,
      actor: { kind: "bot", botId: bot, botName: "Longhaul", conversationDeleted: false },
    });
    // 写入者的线程 = 该 bot 当时的 Think session 名（History「来自已删除的对话」按它判）
    const thread = await runInDurableObject(ownerStub(), (_instance, state) =>
      state.storage.sql
        .exec<{ actor_thread_id: string }>(
          "SELECT actor_thread_id FROM skill_versions WHERE skill_id = ?",
          saved!.skillId,
        )
        .one(),
    );
    expect(thread.actor_thread_id).toBe(await botSession(bot));

    const undone = await undo(output["approvalId"]);
    expect(undone.status).toBe(200);
    const { result } = await undone.json<{ result: Record<string, unknown> }>();
    expect(result).toMatchObject({ ok: true, change: { kind: "created" } });
    expect(typeof result["undoneAt"]).toBe("string");
    expect(await skill(saved!.skillId)).toBeNull();
    // 已撤销过 → 409
    expect((await undo(output["approvalId"])).status).toBe(409);
    // 撤销回执挂在审批上（模型下一轮在历史里读到）
    const approval = await runInDurableObject(ownerStub(), (_instance, state) =>
      createOwnerStores(state.storage).approvals.get(String(output["approvalId"])),
    );
    expect(approval?.result).toMatchObject({ undoneAt: result["undoneAt"] });
  }, 120_000);

  it("没预加载的 bot：先 tool_search 加载 save_skill 再写（同生产路径）；关开关后加载不了", async () => {
    const bot = await createBot("Fresh", { preload: false });
    const client = await open(bot);
    await client.say(
      "r1",
      `${tool("tool_search", { names: ["save_skill"] })} ${tool("save_skill", NEW_SKILL)} save it`,
    );
    expect(await lastSaveOutput(bot)).toMatchObject({ status: "saved" });

    await call("/skills/settings", { method: "PUT", body: { botWritesEnabled: false } });
    const other = await createBot("Fresh2", { preload: false });
    const otherClient = await open(other);
    await otherClient.say("r1", `${tool("tool_search", { names: ["save_skill"] })} load`);
    const [search] = await toolOutputs(other, "tool_search");
    expect(JSON.stringify(search)).toContain("Not loadable here: save_skill");
  }, 120_000);

  it("修改：先 read_skill 再 edits 唯一匹配 → v2（字段摘要）；不唯一 / 找不到 / 没读过分别拒；Undo 恢复到 v1 的内容", async () => {
    const owned = await createOwnerSkill();
    const bot = await createBot("Helper");
    const client = await open(bot);
    const edit = (oldText: string) => ({
      skillId: owned.skillId,
      baseVersion: 1,
      edits: [{ oldText, newText: "Step one: list open positions." }],
      changeNote: "Clarified step one.",
      origin: "user_requested",
    });
    // 同一 Run：读过再改；出现两次的 oldText → edit_not_unique；找不到 → edit_not_found
    await client.say(
      "r1",
      [
        tool("read_skill", { name: OWNER_DRAFT.name }),
        tool("save_skill", edit("Step two: check margin.")),
        tool("save_skill", edit("Step nine")),
        tool("save_skill", edit("Step one: list positions.")),
      ].join(" "),
    );
    const outputs = await toolOutputs(bot, "save_skill");
    expect(outputs.map((item) => item["status"] === "rejected" && item["error"])).toEqual([
      "edit_not_unique",
      "edit_not_found",
      false,
    ]);
    expect(outputs[2]).toMatchObject({
      status: "saved",
      result: {
        change: {
          kind: "updated",
          version: 2,
          parentVersion: 1,
          fields: [{ field: "body", path: null, added: 1, removed: 1 }],
        },
      },
    });
    const updated = await skill(owned.skillId);
    expect(updated).toMatchObject({ currentVersion: 2, origin: "bot_write", trust: "trusted" });
    expect(updated?.body).toContain("Step one: list open positions.");

    // 下一 Run 没读就改 → not_loaded（v2 不在本 Run 的已加载集合里）
    await client.say("r2", `${tool("save_skill", { ...edit("x"), baseVersion: 2 })} again`);
    expect(await lastSaveOutput(bot)).toMatchObject({
      status: "rejected",
      error: "not_loaded",
      skillId: owned.skillId,
    });

    const undone = await undo(outputs[2]!["approvalId"]);
    expect(undone.status).toBe(200);
    const restored = await skill(owned.skillId);
    expect(restored).toMatchObject({ currentVersion: 3, origin: "restore" });
    expect(restored?.body).toBe(OWNER_DRAFT.body);
  }, 120_000);

  it("撤销时那一版已不是当前版本 → 409 SKILL_CHANGED（回执换「Changed since」）", async () => {
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${tool("save_skill", NEW_SKILL)} save it`);
    const output = await lastSaveOutput(bot);
    const [saved] = await skills();
    const edited = await call(`/skills/${saved!.skillId}`, {
      method: "PUT",
      body: { ...OWNER_DRAFT, name: NEW_SKILL.name, baseVersion: 1 },
    });
    expect(edited.status).toBe(200);
    const undone = await undo(output["approvalId"]);
    expect(undone.status).toBe(409);
    expect(await undone.json()).toEqual({ error: "SKILL_CHANGED" });
  }, 120_000);

  it("撞名 → name_taken 带已有 id；锁定 → skill_locked；锁定记审计", async () => {
    const owned = await createOwnerSkill();
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${tool("save_skill", { ...NEW_SKILL, name: OWNER_DRAFT.name })} save`);
    expect(await lastSaveOutput(bot)).toMatchObject({
      status: "rejected",
      error: "name_taken",
      skillId: owned.skillId,
    });

    const locked = await call(`/skills/${owned.skillId}/state`, {
      method: "PATCH",
      body: { locked: true },
    });
    expect(locked.status).toBe(200);
    expect((await locked.json<{ skill: SkillDetail }>()).skill.locked).toBe(true);
    await client.say(
      "r2",
      [
        tool("read_skill", { name: OWNER_DRAFT.name }),
        tool("save_skill", {
          skillId: owned.skillId,
          baseVersion: 1,
          description: "Changed.",
          changeNote: "n",
          origin: "user_requested",
        }),
      ].join(" "),
    );
    expect(await lastSaveOutput(bot)).toMatchObject({ status: "rejected", error: "skill_locked" });
    const { activity } = await (
      await call("/skills/activity")
    ).json<{
      activity: { field: string; locked: boolean | null }[];
    }>();
    expect(activity[0]).toMatchObject({ field: "locked", locked: true });
  }, 120_000);

  it("所有者关掉「允许 bot 写 skill」→ save_skill 不挂（调用被挡、什么都没写）", async () => {
    const settings = await call("/skills/settings", {
      method: "PUT",
      body: { botWritesEnabled: false },
    });
    expect(settings.status).toBe(200);
    expect(await settings.json()).toMatchObject({ botWritesEnabled: false });
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${tool("save_skill", NEW_SKILL)} save it`);
    // 不在本 Run 的 activeTools 里：模型侧调不到，没有任何 save_skill 结果落进线程
    expect(await toolOutputs(bot, "save_skill")).toEqual([]);
    expect(await skills()).toEqual([]);
  }, 120_000);

  it("频率：每 Run 第 3 次成功调用被拒；滚动 24 h 已有 10 次自动写 → 第 11 次转 awaiting_approval、不落库", async () => {
    const bot = await createBot("Helper");
    const client = await open(bot);
    const named = (name: string) => tool("save_skill", { ...NEW_SKILL, name });
    await client.say("r1", [named("one"), named("two"), named("three")].join(" "));
    const outputs = await toolOutputs(bot, "save_skill");
    expect(outputs.map((item) => item["status"])).toEqual(["saved", "saved", "rejected"]);
    expect(outputs[2]).toMatchObject({ error: "skill_write_run_limit" });

    // 再补 8 个 bot 自写版本（同一事务口径：origin = bot_write + created_at 在窗口内）→ 共 10
    await runInDurableObject(ownerStub(), (_instance, state) => {
      const [first] = state.storage.sql
        .exec<{ skill_id: string }>("SELECT skill_id FROM skill_entries LIMIT 1")
        .toArray();
      for (let version = 2; version <= 9; version += 1) {
        state.storage.sql.exec(
          `INSERT INTO skill_versions (skill_id, version, parent_version, origin, actor_kind, actor_bot_id, name, description,
             content_hash, content_chars, created_at)
           VALUES (?, ?, ?, 'bot_write', 'bot', ?, 'one', 'd', ?, 1, ?)`,
          first!.skill_id,
          version,
          version - 1,
          bot,
          "0".repeat(64),
          new Date().toISOString(),
        );
      }
    });
    await client.say("r2", `${named("eleven")} save`);
    expect(await lastSaveOutput(bot)).toMatchObject({ status: "awaiting_approval" });
    expect((await skills()).map((item) => item.name).sort()).toEqual(["one", "two"]);
  }, 120_000);
});
