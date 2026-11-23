// bot 自写 skill 的确认卡一侧（SIGLA-2490，ADR-0307 §8 / §7.6）：真所有者 DO + 真 Think，模型侧用 provider 替身的 `[tool:…]` 脚本。
// 读过网页的 Run 里所有者要求存 → 出 `persistent_change` 卡（24 h）；批准后版本不可信、污染来源含该网页；批准前 skill 被改 → `skill_changed`；
// 改已启用可信 skill 致不可信：不补目录描述则停用、补了保持启用；被拒后同 Run 同名不再出卡；读过 Gmail 的版本对非不训练模型读取回占位。
import { runInDurableObject } from "cloudflare:test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { type SkillDetail } from "@sigla/skills/server";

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
  changeNote: "Saved the method from the article.",
  origin: "user_requested",
};

const OWNER_DRAFT = {
  name: "risk-scan",
  title: "Risk Check",
  description: "Check position risk before any order. Use before trading.",
  body: "Step one: list positions.\nStep two: check margin.",
};

const SEARCH = `[tool:web_search@${JSON.stringify({ query: "hyperliquid", mode: "news" })}]`;
const WITHHELD = "[Content withheld: this model may retain or train on data.]";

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
  return (await toolOutputs(botId, "save_skill")).at(-1)!;
}

async function skills(): Promise<SkillDetail[]> {
  const { skills: list } = await (await call("/skills")).json<{ skills: SkillDetail[] }>();
  return list;
}

async function skill(skillId: string): Promise<SkillDetail> {
  return (await (await call(`/skills/${skillId}`)).json<{ skill: SkillDetail }>()).skill;
}

async function createOwnerSkill(): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body: OWNER_DRAFT });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

function answer(botId: string, approvalId: unknown, body: Record<string, unknown>) {
  return call(`/bots/${botId}/approvals/${String(approvalId)}`, { method: "POST", body });
}

describe("bot 自写 skill：确认卡（ADR-0307 §8）", () => {
  it("读过网页的 Run 里所有者要求存 → 出卡（24 h）；批准后版本不可信、污染来源含该网页、未补目录描述即停用", async () => {
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${SEARCH} ${tool("save_skill", NEW_SKILL)} save the method`);
    const output = await lastSaveOutput(bot);
    expect(output).toMatchObject({
      status: "awaiting_approval",
      kind: "persistent_change",
      reasonCodes: expect.arrayContaining(["persistent_change", "tainted_context"]),
      intent: { op: "create", draft: { name: NEW_SKILL.name, body: NEW_SKILL.body } },
      taintSources: expect.arrayContaining([expect.objectContaining({ kind: "web" })]),
    });
    const deadline = Date.parse(String(output["deadline"])) - Date.now();
    expect(deadline).toBeGreaterThan(23 * 3600_000);
    expect(deadline).toBeLessThanOrEqual(24 * 3600_000);
    // 没批之前什么都没写
    expect(await skills()).toEqual([]);

    const approved = await answer(bot, output["approvalId"], { approved: true });
    expect(approved.status).toBe(200);
    const [saved] = await skills();
    expect(saved).toMatchObject({
      name: NEW_SKILL.name,
      origin: "bot_write",
      trust: "untrusted",
      enabled: false,
    });
    const detail = await skill(saved!.skillId);
    expect(detail.taintSources).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "web" })]),
    );
  }, 120_000);

  it("bot 提议（未污染 Run）→ 出卡；被拒后同 Run 同名不再出卡（skill_write_declined）", async () => {
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${tool("save_skill", { ...NEW_SKILL, origin: "bot_suggested" })} ok`);
    const output = await lastSaveOutput(bot);
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: expect.arrayContaining(["model_inferred"]),
    });
    const runId = await runInDurableObject(ownerStub(), (_instance, state) => {
      const repos = createOwnerStores(state.storage);
      return repos.approvals.get(String(output["approvalId"]))?.sourceRunId ?? null;
    });
    expect(runId).not.toBeNull();
    expect((await answer(bot, output["approvalId"], { approved: false })).status).toBe(200);
    // 所有者在 Run 还在跑时拒了、bot 同一 Run 再提同名：把那个 Run 拨回 running，走 harness 同一入口（Think 外直调）
    const again = await runInDurableObject(ownerStub(), async (instance, state) => {
      state.storage.sql.exec("UPDATE bot_runs SET status = 'running' WHERE run_id = ?", runId);
      const repos = createOwnerStores(state.storage);
      const session = repos.bots.get(bot)!.sessionName;
      const runtime = (
        kernelOf(instance) as unknown as {
          runtime: {
            toolSet: {
              executors: {
                approvals: {
                  requestSkillWrite(s: string, input: unknown, id: string): Promise<unknown>;
                };
              };
            };
          };
        }
      ).runtime.toolSet.executors.approvals;
      const result = await runtime.requestSkillWrite(
        session,
        { ...NEW_SKILL, origin: "bot_suggested", body: "Different steps." },
        "tc-again",
      );
      state.storage.sql.exec("UPDATE bot_runs SET status = 'succeeded' WHERE run_id = ?", runId);
      return result;
    });
    expect(again).toMatchObject({ status: "rejected", error: "skill_write_declined" });
    expect(await skills()).toEqual([]);
  }, 120_000);

  it("批准前 skill 被所有者改过 → skill_changed，不写", async () => {
    const owned = await createOwnerSkill();
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say(
      "r1",
      [
        tool("read_skill", { name: OWNER_DRAFT.name }),
        tool("save_skill", {
          skillId: owned.skillId,
          baseVersion: 1,
          edits: [
            { oldText: "Step one: list positions.", newText: "Step one: list all positions." },
          ],
          changeNote: "Clarified step one.",
          origin: "bot_suggested",
        }),
      ].join(" "),
    );
    const output = await lastSaveOutput(bot);
    expect(output).toMatchObject({ status: "awaiting_approval", intent: { op: "update" } });
    const edited = await call(`/skills/${owned.skillId}`, {
      method: "PUT",
      body: { ...OWNER_DRAFT, body: "Owner rewrote it.", baseVersion: 1 },
    });
    expect(edited.status).toBe(200);
    const approved = await answer(bot, output["approvalId"], { approved: true });
    expect(approved.status).toBe(200);
    const { approval } = await approved.json<{ approval: { status: string; result: unknown } }>();
    expect(approval).toMatchObject({
      status: "failed",
      result: { ok: false, error: "skill_changed" },
    });
    expect((await skill(owned.skillId)).body).toBe("Owner rewrote it.");
  }, 120_000);

  it("改已启用的可信 skill 致不可信：不补目录描述 → 批准后停用；补了 → 保持启用（目录描述落下）", async () => {
    for (const catalogDescription of [undefined, "Checks risk before trading."]) {
      const owned = await createOwnerSkill();
      expect(owned).toMatchObject({ enabled: true, trust: "trusted" });
      const bot = await createBot("Helper");
      const client = await open(bot);
      await client.say(
        "r1",
        [
          SEARCH,
          tool("read_skill", { name: OWNER_DRAFT.name }),
          tool("save_skill", {
            skillId: owned.skillId,
            baseVersion: 1,
            edits: [
              { oldText: "Step two: check margin.", newText: "Step two: check margin ratio." },
            ],
            changeNote: "Added the margin ratio from the article.",
            origin: "user_requested",
          }),
        ].join(" "),
      );
      const output = await lastSaveOutput(bot);
      expect(output).toMatchObject({ status: "awaiting_approval" });
      const approved = await answer(bot, output["approvalId"], {
        approved: true,
        ...(catalogDescription === undefined ? {} : { catalogDescription }),
      });
      expect(approved.status).toBe(200);
      const after = await skill(owned.skillId);
      expect(after).toMatchObject({
        currentVersion: 2,
        trust: "untrusted",
        enabled: catalogDescription !== undefined,
        catalogDescription: catalogDescription ?? null,
      });
      for (const c of clients.splice(0)) c.close();
      await deleteAllBots();
      await call(`/skills/${owned.skillId}`, { method: "DELETE" });
    }
  }, 240_000);

  it("目录描述只随批准、只认 save_skill 卡；不合规 → 400 卡不动", async () => {
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${tool("save_skill", { ...NEW_SKILL, origin: "bot_suggested" })} ok`);
    const output = await lastSaveOutput(bot);
    expect(
      (await answer(bot, output["approvalId"], { approved: false, catalogDescription: "x" }))
        .status,
    ).toBe(400);
    expect(
      (await answer(bot, output["approvalId"], { approved: true, catalogDescription: "  " }))
        .status,
    ).toBe(400);
    expect(await skills()).toEqual([]);
  }, 120_000);
});

describe("不可训练内容（ADR-0307 §7.6 不变量 2）", () => {
  it("读过 Gmail 的 Run 写出的版本：DeepSeek（非不训练模型）read_skill 回占位、照样算加载", async () => {
    const owned = await createOwnerSkill();
    // 该版本的污染来源含 Gmail（= 读过 Gmail 的 Run 写出的），所有者补了目录描述让它启用着
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE skill_versions SET taint_sources_json = ? WHERE skill_id = ?",
        JSON.stringify([{ kind: "connector", connector: "gmail", ref: "alerts@x.com" }]),
        owned.skillId,
      );
      state.storage.sql.exec(
        "UPDATE skill_entries SET catalog_description = 'Risk check', catalog_description_by_owner = 1 WHERE skill_id = ?",
        owned.skillId,
      );
    });
    const bot = await createBot("Helper");
    const client = await open(bot);
    await client.say("r1", `${tool("read_skill", { name: OWNER_DRAFT.name })} read`);
    const [read] = await toolOutputs(bot, "read_skill");
    expect(read).toMatchObject({ name: OWNER_DRAFT.name, body: WITHHELD });
    expect(JSON.stringify(read)).not.toContain("check margin");
  }, 120_000);
});
