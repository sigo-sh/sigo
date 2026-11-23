// Skill 库状态与门控（SIGLA-2482，ADR-0307 §1 / §3.3 / §6.1 / §7.5）：真所有者 DO + 真 Think，模型侧用 provider 替身的 `[system]` /
// `[tool:read_skill@{…}]` 脚本驱动。覆盖：可见范围（两个 bot 对照）、仅点名、需要的连接（只读授予挡 write 声明，授予与审批零变化）、删 bot 致
// 指定集合变空的自动停用 + 审计 + 回执，以及库状态审计的最近活动视图。
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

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

const DRAFT = {
  name: "inbox-digest",
  title: "Inbox Digest",
  description: "Summarise the user's unread mail. Use when the user asks for an inbox digest.",
  body: "1. List unread mail.\n2. Group by sender.\n3. End with DIGEST-MARKER.",
};
const CATALOG_LINE = `- inbox-digest: ${DRAFT.description}`;

const clients: ChatClient[] = [];
async function open(botId: string): Promise<ChatClient> {
  const client = await ChatClient.open(botId);
  clients.push(client);
  return client;
}

async function createSkill(body: Record<string, unknown> = DRAFT): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

async function patchState(skillId: string, body: Record<string, unknown>): Promise<Response> {
  return call(`/skills/${skillId}/state`, { method: "PATCH", body });
}

async function systemOf(client: ChatClient, requestId: string): Promise<string> {
  await client.say(requestId, "[system]");
  return client.answer(requestId);
}

/** 本 bot 热尾里最近一次 `read_skill` 的输出。 */
function lastReadOutput(botId: string): Promise<Record<string, unknown> | undefined> {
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
    return messages
      .flatMap((message) =>
        message.parts
          .filter((part) => part.type === "tool-read_skill" && part.state === "output-available")
          .map((part) => part.output as Record<string, unknown>),
      )
      .at(-1);
  });
}

const readSkill = (input: Record<string, string>) => `[tool:read_skill@${JSON.stringify(input)}]`;

/**
 * 对所有 bot 可见的另一份 skill：目录非空时 `read_skill` 才挂出来（§4.2），有它在才能证明被门控的那份是「读不到」，而不是 tool 不在。
 */
function createCompanion(): Promise<SkillDetail> {
  return createSkill({
    name: "price-check",
    title: "",
    description: "Check a coin price.",
    body: "Read the mid price.",
  });
}

/** 给 bot 一个 gmail 连接与授予（不经授权流：只测门控读授予这一侧）。 */
function grantGmail(botId: string, level: "read" | "write"): Promise<void> {
  return runInDurableObject(ownerStub(), (_instance, state) => {
    const db = createOwnerStores(state.storage);
    const existing = db.connections.list().find((item) => item.connectorId === "gmail");
    const connectionId = existing?.connectionId ?? db.connections.newId();
    if (existing === undefined) {
      db.connections.create({
        connectionId,
        connectorId: "gmail",
        alias: "work",
        externalAccount: "me@example.com",
        externalSubject: "sub-1",
        scopes: [],
      });
    }
    db.connections.setGrants([{ connectionId, botId, level }]);
  });
}

function grantRows(): Promise<unknown[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql
      .exec(
        "SELECT connection_id, bot_id, level, write_mode FROM conn_connection_grants WHERE connection_id <> 'hl' ORDER BY bot_id",
      )
      .toArray(),
  );
}

function approvalCount(): Promise<number> {
  return runInDurableObject(
    ownerStub(),
    (_instance, state) =>
      state.storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM bot_approvals").one().n,
  );
}

function skillAudit(skillId: string): Promise<Record<string, unknown>[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    createOwnerStores(state.storage)
      .audit.listOwnerEventsByStage(["skill_state_changed"], 50)
      .filter((event) => event.botId === null && event.detail["skillId"] === skillId)
      .map((event) => event.detail)
      .reverse(),
  );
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
    for (const statement of [
      "DELETE FROM skill_thread_refs",
      "DELETE FROM skill_version_files",
      "DELETE FROM skill_versions",
      "DELETE FROM skill_blobs",
      "DELETE FROM skill_entries",
      "DELETE FROM conn_connections WHERE connection_id <> 'hl'",
    ]) {
      state.storage.sql.exec(statement);
    }
  });
}, 60_000);

describe("可见范围（ADR-0307 §1）", () => {
  it("指定 bot 的 skill 只进这些 bot 的目录、只有它们读得到；改回全部 bot 两个都有；指定不存在的 bot 422；变化写审计", async () => {
    const skill = await createSkill();
    expect(skill.scope).toEqual({ mode: "all_bots" });
    await createCompanion();
    const scout = await createBot("Scout", { preload: false });
    const pilot = await createBot("Pilot", { preload: false });

    const scoped = await patchState(skill.skillId, { scope: { mode: "bots", botIds: [scout] } });
    expect(await scoped.json()).toMatchObject({
      skill: { scope: { mode: "bots", botIds: [scout] }, enabled: true },
    });

    const scoutChat = await open(scout);
    const pilotChat = await open(pilot);
    expect(await systemOf(scoutChat, "s1")).toContain(CATALOG_LINE);
    expect(await systemOf(pilotChat, "p1")).not.toContain("inbox-digest");

    await scoutChat.say("s2", readSkill({ name: "inbox-digest" }));
    expect(await lastReadOutput(scout)).toMatchObject({ name: "inbox-digest", version: 1 });
    await pilotChat.say("p2", readSkill({ name: "inbox-digest" }));
    expect(await lastReadOutput(pilot)).toMatchObject({ error: "skill_not_found" });
    await pilotChat.say("p3", readSkill({ query: "unread mail digest" }));
    expect(await lastReadOutput(pilot)).toEqual({ skills: [] });

    const unknown = await patchState(skill.skillId, { scope: { mode: "bots", botIds: ["nope"] } });
    expect(unknown.status).toBe(422);
    expect(await unknown.json()).toEqual({ error: "INVALID_SCOPE" });
    const empty = await patchState(skill.skillId, { scope: { mode: "bots", botIds: [] } });
    expect(empty.status).toBe(400);

    await patchState(skill.skillId, { scope: { mode: "all_bots" } });
    expect(await systemOf(pilotChat, "p4")).toContain(CATALOG_LINE);
    // 无可见 skill 的 bot：目录段整段不出现、read_skill 不挂
    await patchState(skill.skillId, { scope: { mode: "bots", botIds: [scout] } });
    const companion = (await (await call("/skills")).json<{ skills: SkillDetail[] }>()).skills.find(
      (item) => item.name === "price-check",
    );
    await patchState(companion!.skillId, { enabled: false });
    // 全员预置的官方条目（SIGLA-2494）也移出库，库里对 pilot 就一份可见的都没有
    for (const key of ["risk-check", "trade-journal"]) {
      await call(`/skills/official/${key}`, { method: "DELETE" });
    }
    expect(await systemOf(pilotChat, "p5")).not.toContain("Skills (methods for recurring tasks");
    await pilotChat.say("p6", "[tools]");
    expect(pilotChat.answer("p6")).not.toContain("read_skill");

    expect(await skillAudit(skill.skillId)).toEqual([
      {
        skillId: skill.skillId,
        field: "scope",
        scope: { mode: "bots", botIds: [scout] },
        actor: "owner",
      },
      { skillId: skill.skillId, field: "scope", scope: { mode: "all_bots" }, actor: "owner" },
      {
        skillId: skill.skillId,
        field: "scope",
        scope: { mode: "bots", botIds: [scout] },
        actor: "owner",
      },
    ]);
  }, 90_000);
});

describe("调用方式（ADR-0307 §1）", () => {
  it("仅点名：不进目录、query 搜不到、按 name 也读不到；改回模型与所有者即恢复；变化写审计", async () => {
    const skill = await createSkill();
    await createCompanion();
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);

    const ownerOnly = await patchState(skill.skillId, { invocation: "owner_only" });
    expect(await ownerOnly.json()).toMatchObject({ skill: { invocation: "owner_only" } });
    expect(await systemOf(client, "r1")).not.toContain("inbox-digest");
    await client.say("r3", readSkill({ query: "unread mail digest" }));
    expect(await lastReadOutput(bot)).toEqual({ skills: [] });
    await client.say("r4", readSkill({ name: "inbox-digest" }));
    expect(await lastReadOutput(bot)).toMatchObject({ error: "skill_not_found" });

    await patchState(skill.skillId, { invocation: "model_and_owner" });
    expect(await systemOf(client, "r5")).toContain(CATALOG_LINE);
    expect(await skillAudit(skill.skillId)).toEqual([
      { skillId: skill.skillId, field: "invocation", invocation: "owner_only", actor: "owner" },
      {
        skillId: skill.skillId,
        field: "invocation",
        invocation: "model_and_owner",
        actor: "owner",
      },
    ]);
  }, 60_000);
});

describe("需要的连接（ADR-0307 §6.1）", () => {
  it("需要 gmail:write 而 bot 只有读授予：不进目录、读不到；授予零变化、不出任何确认卡；升到写授予后出现", async () => {
    const skill = await createSkill({
      ...DRAFT,
      requiredConnections: [{ connector: "gmail", level: "write" }],
    });
    expect(skill.requiredConnections).toEqual([{ connector: "gmail", level: "write" }]);
    await createCompanion();
    const bot = await createBot("Scout", { preload: false });
    await grantGmail(bot, "read");
    const grantsBefore = await grantRows();
    const approvalsBefore = await approvalCount();
    const client = await open(bot);

    expect(await systemOf(client, "r1")).not.toContain("inbox-digest");
    await client.say("r2", readSkill({ name: "inbox-digest" }));
    expect(await lastReadOutput(bot)).toMatchObject({ error: "skill_not_found" });
    await client.say("r3", readSkill({ query: "unread mail digest" }));
    expect(await lastReadOutput(bot)).toEqual({ skills: [] });
    // 反证：门控永不影响授予——授予行逐字不变，没有任何审批（授予卡 / 确认卡）出现
    expect(await grantRows()).toEqual(grantsBefore);
    expect(await approvalCount()).toBe(approvalsBefore);

    await grantGmail(bot, "write");
    expect(await systemOf(client, "r4")).toContain(CATALOG_LINE);
    await client.say("r5", readSkill({ name: "inbox-digest" }));
    expect(await lastReadOutput(bot)).toMatchObject({ name: "inbox-digest", version: 1 });
  }, 90_000);

  it("算版本内容：改需要的连接出新版本；只认官方目录 connector（自加 MCP 形状、未知 id 都 422）", async () => {
    const skill = await createSkill();
    const edited = await call(`/skills/${skill.skillId}`, {
      method: "PUT",
      body: {
        ...DRAFT,
        requiredConnections: [{ connector: "gmail", level: "read" }],
        baseVersion: 1,
      },
    });
    expect(await edited.json()).toMatchObject({
      versionCreated: true,
      skill: { currentVersion: 2, requiredConnections: [{ connector: "gmail", level: "read" }] },
    });
    const unknown = await call("/skills", {
      method: "POST",
      body: {
        ...DRAFT,
        name: "other",
        requiredConnections: [
          { connector: "nope", level: "read" },
          { connector: "mcp_mine", level: "read" },
        ],
      },
    });
    expect(unknown.status).toBe(422);
    expect(await unknown.json()).toEqual({
      error: "INVALID_DRAFT",
      issues: [{ field: "requiredConnections", code: "invalid_connector", connector: "mcp_mine" }],
    });
    const notOfficial = await call("/skills", {
      method: "POST",
      body: {
        ...DRAFT,
        name: "other",
        requiredConnections: [{ connector: "nope", level: "read" }],
      },
    });
    expect(await notOfficial.json()).toEqual({
      error: "INVALID_DRAFT",
      issues: [{ field: "requiredConnections", code: "unknown_connector", connector: "nope" }],
    });
  });
});

describe("删 bot 联动（ADR-0307 §3.3）与最近活动（§7.5）", () => {
  it("删 bot：指定集合变空的 skill 自动停用（集合留空）、写审计、回执带上；集合非空的只移除该 bot；全部 bot 的不受影响", async () => {
    const scout = await createBot("Scout", { preload: false });
    const pilot = await createBot("Pilot", { preload: false });
    const only = await createSkill();
    const shared = await createSkill({ ...DRAFT, name: "shared-digest", title: "" });
    const everyone = await createSkill({ ...DRAFT, name: "everyone-digest", title: "" });
    await patchState(only.skillId, { scope: { mode: "bots", botIds: [scout] } });
    await patchState(shared.skillId, { scope: { mode: "bots", botIds: [scout, pilot] } });

    const deleted = await call(`/bots/${scout}`, { method: "DELETE" });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({
      disabledSkills: [{ skillId: only.skillId, name: "inbox-digest", title: "Inbox Digest" }],
    });

    const skills = new Map(
      (await (await call("/skills")).json<{ skills: SkillDetail[] }>()).skills.map((skill) => [
        skill.skillId,
        skill,
      ]),
    );
    expect(skills.get(only.skillId)).toMatchObject({
      enabled: false,
      scope: { mode: "bots", botIds: [] },
    });
    expect(skills.get(shared.skillId)).toMatchObject({
      enabled: true,
      scope: { mode: "bots", botIds: [pilot] },
    });
    expect(skills.get(everyone.skillId)).toMatchObject({
      enabled: true,
      scope: { mode: "all_bots" },
    });
    expect((await skillAudit(only.skillId)).at(-1)).toEqual({
      skillId: only.skillId,
      field: "enabled",
      enabled: false,
      actor: "system",
      reason: "bot_deleted",
      botId: scout,
    });
    expect((await skillAudit(shared.skillId)).at(-1)).toMatchObject({ field: "scope" });

    // 最近活动：新的在前，skill 名现查；自动停用标明原因与被删的 bot
    const activity = (
      await (await call("/skills/activity")).json<{ activity: Record<string, unknown>[] }>()
    ).activity;
    expect(activity[0]).toMatchObject({
      skillId: only.skillId,
      label: "Inbox Digest",
      field: "enabled",
      enabled: false,
      actor: "system",
      reason: "bot_deleted",
      botId: scout,
    });
    expect(activity.some((item) => item["field"] === "scope")).toBe(true);
  }, 60_000);
});
