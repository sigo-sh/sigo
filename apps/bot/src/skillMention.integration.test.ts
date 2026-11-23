// 所有者 `/` 点名 skill（SIGLA-2483，ADR-0307 §4.4）：真所有者 DO + 真 Think，模型侧用 provider 替身的 `[history]` 答回模型看到的消息。
// 覆盖：点名正文挂在那条 user 消息后、metadata 钉住版本；skill 出 v2 后历史点名投影字节不变；点名版本进 Run 的已加载集合与线程副本索引、不耗
// read_skill 与 tool 预算；不可点名的（停用 / 不在可见范围 / 连接不满足 / 超 3 个 / 重复）整组拒绝；仅点名的 skill 可点名；版本不存在渲染
// `[skill removed]`；
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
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
  runsOf,
} from "../tests/testing/longThreadKit";

const DRAFT = {
  name: "morning-note",
  title: "Morning Brief",
  description: "Write the user's morning market brief.",
  body: "1. Read BTC prices.\n2. End with MENTION-MARKER-V1.",
};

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

const patchState = (skillId: string, body: Record<string, unknown>) =>
  call(`/skills/${skillId}/state`, { method: "PATCH", body });

async function runOf(botId: string, requestId: string): Promise<Run> {
  const run = (await runsOf(botId)).find((candidate) => candidate.operationId === requestId);
  if (run === undefined) throw new Error(`no run ${requestId}`);
  return run;
}

/** 本轮 `[history]` 答回的模型视图。 */
async function historyOf(client: ChatClient, requestId: string): Promise<string> {
  await client.say(requestId, "[history]");
  return client.answer(requestId);
}

/** 发一条带点名的消息，等 done 帧，返回它的 `body` / `outcome`。 */
async function sendMention(
  client: ChatClient,
  requestId: string,
  text: string,
  skillIds: readonly string[],
): Promise<Record<string, unknown>> {
  client.send(requestId, text, undefined, skillIds);
  return client.until(() =>
    client.frames.find(
      (frame) =>
        frame["type"] === "cf_agent_use_chat_response" &&
        frame["id"] === requestId &&
        frame["done"] === true,
    ),
  );
}

function threadRefs(botId: string): Promise<Record<string, unknown>[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql
      .exec(
        "SELECT skill_id, message_id, kind FROM skill_thread_refs WHERE bot_id = ? ORDER BY kind",
        botId,
      )
      .toArray(),
  );
}

/** 线程里这条 user 消息的 metadata（客户端收到的线程帧）。 */
function metadataOf(client: ChatClient, messageId: string): unknown {
  for (const frame of [...client.frames].reverse()) {
    const messages = frame["messages"];
    if (!Array.isArray(messages)) continue;
    const found = (messages as Record<string, unknown>[]).find((m) => m["id"] === messageId);
    if (found !== undefined) return found["metadata"];
  }
  return undefined;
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
    ]) {
      state.storage.sql.exec(statement);
    }
  });
}, 60_000);

describe("`/` 点名（ADR-0307 §4.4）", () => {
  it("正文挂在那条 user 消息后、metadata 钉住版本；skill 出 v2 后历史点名投影不变；进已加载集合与线程索引、不耗 read_skill / tool 预算", async () => {
    const skill = await createSkill();
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);

    await client.say("r1", "do the brief", "completed", undefined, [skill.skillId]);
    expect(metadataOf(client, "m-r1")).toMatchObject({
      skillRefs: [{ skillId: skill.skillId, version: 1 }],
    });
    const first = await historyOf(client, "r2");
    expect(first).toContain("do the brief");
    expect(first).toContain("The user explicitly asked you to use this skill for this message.");
    expect(first).toContain("MENTION-MARKER-V1");

    const run = await runOf(bot, "r1");
    expect(run.toolCallCount).toBe(0);
    expect(run.loadedSkills).toEqual([
      { skillId: skill.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
    ]);
    expect(await threadRefs(bot)).toEqual([
      { skill_id: skill.skillId, message_id: "m-r1", kind: "mention" },
    ]);
    // Run 末尾的「Used skills」行：点名版本也在
    await client.until(() =>
      JSON.stringify(client.frames).includes(
        JSON.stringify({ skillId: skill.skillId, version: 1, label: "Morning Brief" }),
      ),
    );

    // 出 v2：历史上点名 v1 的消息投影不变（缓存稳定），v2 正文不出现
    const edited = await call(`/skills/${skill.skillId}`, {
      method: "PUT",
      body: { ...DRAFT, body: DRAFT.body.replace("V1", "V2"), baseVersion: 1 },
    });
    expect(edited.status).toBe(200);
    const second = await historyOf(client, "r3");
    const section = (text: string) =>
      text.slice(text.indexOf("do the brief"), text.indexOf("MENTION-MARKER-V1") + 17);
    expect(section(second)).toBe(section(first));
    expect(second).not.toContain("MENTION-MARKER-V2");

    // 下一次点名钉 v2
    await client.say("r4", "again", "completed", undefined, [skill.skillId]);
    expect(metadataOf(client, "m-r4")).toMatchObject({
      skillRefs: [{ skillId: skill.skillId, version: 2 }],
    });
  }, 90_000);

  it("仅点名的 skill 可点名；停用 / 不在可见范围 / 超 3 个 / 重复 / 不存在 → 整组拒绝，不产生 Run", async () => {
    const skill = await createSkill({ ...DRAFT, name: "only-mention" });
    await patchState(skill.skillId, { invocation: "owner_only" });
    const scout = await createBot("Scout", { preload: false });
    const pilot = await createBot("Pilot", { preload: false });
    const scoutChat = await open(scout);

    // 仅点名：不进目录，但可点名
    await scoutChat.say("r1", "go", "completed", undefined, [skill.skillId]);
    expect(await historyOf(scoutChat, "r2")).toContain("MENTION-MARKER-V1");

    const reject = async (ids: readonly string[], requestId: string) => {
      const done = await sendMention(scoutChat, requestId, "x", ids);
      expect(done).toMatchObject({ body: "invalid_skill_mentions", error: true, outcome: "error" });
    };
    await patchState(skill.skillId, { scope: { mode: "bots", botIds: [pilot] } });
    await reject([skill.skillId], "r3");
    await patchState(skill.skillId, { scope: { mode: "all_bots" }, enabled: false });
    await reject([skill.skillId], "r4");
    await patchState(skill.skillId, { enabled: true });
    await reject([skill.skillId, skill.skillId], "r5");
    await reject(["nope"], "r6");
    await reject(["a", "b", "c", "d"], "r7");
    const rejected = (await runsOf(scout)).filter((run) =>
      ["r3", "r4", "r5", "r6", "r7"].includes(run.operationId ?? ""),
    );
    expect(rejected).toEqual([]);
  }, 90_000);

  it("需要的连接不满足 → 拒绝", async () => {
    const skill = await createSkill({
      ...DRAFT,
      name: "needs-gmail",
      requiredConnections: [{ connector: "gmail", level: "read" }],
    });
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);
    const done = await sendMention(client, "r1", "x", [skill.skillId]);
    expect(done).toMatchObject({ body: "invalid_skill_mentions", error: true });
  }, 60_000);

  it("钉住的版本不存在（内容被裁剪）渲染 [skill removed]", async () => {
    const skill = await createSkill();
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);
    await client.say("r1", "brief please", "completed", undefined, [skill.skillId]);
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec("DELETE FROM skill_version_files");
    });
    const history = await historyOf(client, "r2");
    // 点名那条 user 消息后挂的是占位（助手上一轮的回声里仍有当时的正文，那是线程里的助手回复，不是投影）
    expect(history).toContain("brief please[skill removed]");
  }, 60_000);
});
