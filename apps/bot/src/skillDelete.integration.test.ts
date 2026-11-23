// Skill 硬删（SIGLA-2485，ADR-0307 §3.3 / §7.5）：真所有者 DO + 真 Think。`DELETE /skills/:id` 后热尾与冷归档里该 skill 的 `read_skill`
// 结果换成 `[skill removed]`、点名投影渲染占位，别的 skill 不受影响，`skill_thread_refs` 无残留；审计不含 name 与正文。库表与配额
// 细节在 `@sigla/bot` 的 `SkillService.delete.test.ts`。
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type Run } from "@sigla/bot/server";
import { type SkillDetail } from "@sigla/skills/server";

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
  runsOf,
} from "../tests/testing/longThreadKit";
import { kernelOf } from "../tests/testing/ownerKernel";
import { createOwnerStores } from "./owner/ownerStores";

const GONE = {
  name: "morning-note",
  title: "Morning Brief",
  description: "Write the user's morning market brief.",
  body: "GONE-SKILL-BODY",
};
const KEPT = {
  name: "risk-scan",
  title: "Risk Check",
  description: "Check the user's risk.",
  body: "KEPT-SKILL-BODY",
};

const clients: ChatClient[] = [];
async function open(botId: string): Promise<ChatClient> {
  const client = await ChatClient.open(botId);
  clients.push(client);
  return client;
}

async function createSkill(body: Record<string, unknown>): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

async function runOf(botId: string, requestId: string): Promise<Run> {
  const run = (await runsOf(botId)).find((candidate) => candidate.operationId === requestId);
  if (run === undefined) throw new Error(`no run ${requestId}`);
  return run;
}

const readSkill = (name: string) => `[tool:read_skill@${JSON.stringify({ name })}]`;

type StoredParts = { parts: { type: string; state?: string; output?: unknown }[] };

/** 热尾或冷归档（R2，ADR-0328）里 `read_skill` 落下的输出，按序。 */
async function readOutputs(botId: string, archived: boolean): Promise<unknown[]> {
  const outputsOf = (messages: readonly StoredParts[]) =>
    messages.flatMap((message) =>
      message.parts
        .filter((part) => part.type === "tool-read_skill" && part.state === "output-available")
        .map((part) => part.output),
    );
  if (archived) {
    return outputsOf(
      (await archivedMessages(botId)).map((row) => row.message as unknown as StoredParts),
    );
  }
  return runInDurableObject(ownerStub(), async (instance, state) => {
    const runtime = (
      kernelOf(instance) as unknown as {
        runtime: {
          harness: { session(name: string): { messages(): Promise<StoredParts[]> } };
        };
      }
    ).runtime;
    const bot = createOwnerStores(state.storage).bots.get(botId);
    if (bot === null) throw new Error("no bot");
    return outputsOf(await runtime.harness.session(bot.sessionName).messages());
  });
}

function sqlRows(query: string, ...args: string[]): Promise<Record<string, unknown>[]> {
  return runInDurableObject(ownerStub(), (_instance, state) =>
    state.storage.sql.exec(query, ...args).toArray(),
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
    for (const table of [
      "skill_thread_refs",
      "skill_version_files",
      "skill_versions",
      "skill_blobs",
      "skill_entries",
    ]) {
      state.storage.sql.exec(`DELETE FROM ${table}`);
    }
  });
}, 60_000);

describe("硬删清线程副本（ADR-0307 §3.3）", () => {
  it("热尾与冷归档里被删 skill 的 read_skill 结果与点名均为 [skill removed]；别的 skill 不动；索引无残留；助手正文保留", async () => {
    const gone = await createSkill(GONE);
    const kept = await createSkill(KEPT);
    const bot = await createBot("Scout", { preload: false });
    const client = await open(bot);

    // 两轮各读两份；第一轮搬进冷归档、第二轮留在热尾；第三轮点名被删的那份
    await client.say("r1", `${readSkill(GONE.name)}${readSkill(KEPT.name)}`);
    await client.say("r2", `${readSkill(GONE.name)}${readSkill(KEPT.name)}`);
    const first = await runOf(bot, "r1");
    expect(await archiveThread(bot, first.lastMessageId ?? "")).toMatchObject({ ok: true });
    await client.say("r3", "brief please", "completed", undefined, [gone.skillId]);

    const before = [...(await readOutputs(bot, true)), ...(await readOutputs(bot, false))];
    expect(JSON.stringify(before)).toContain("GONE-SKILL-BODY");
    expect(
      await sqlRows("SELECT kind FROM skill_thread_refs WHERE skill_id = ?", gone.skillId),
    ).not.toEqual([]);

    const response = await call(`/skills/${gone.skillId}`, { method: "DELETE" });
    expect(response.status).toBe(204);

    for (const archived of [true, false]) {
      const outputs = await readOutputs(bot, archived);
      expect(outputs).toEqual([
        "[skill removed]",
        expect.objectContaining({ skillId: kept.skillId, body: "KEPT-SKILL-BODY" }),
      ]);
    }
    expect(
      await sqlRows("SELECT kind FROM skill_thread_refs WHERE skill_id = ?", gone.skillId),
    ).toEqual([]);
    expect(
      await sqlRows("SELECT kind FROM skill_thread_refs WHERE skill_id = ?", kept.skillId),
    ).not.toEqual([]);

    // 点名投影：那条 user 消息后挂的是占位
    await client.say("r4", "[history]");
    const history = client.answer("r4");
    expect(history).toContain("brief please[skill removed]");
    // 替身助手回复里回声的当时正文是「bot 据此写的助手正文」，按 §3.3 保留，不在此断言

    // 库里没了；再删 404
    expect((await call(`/skills/${gone.skillId}`)).status).toBe(404);
    expect((await call(`/skills/${gone.skillId}`, { method: "DELETE" })).status).toBe(404);
  }, 90_000);

  it("审计：所有者级 skill_deleted，记 skillId / 版本数 / 最后版本 hash / actor，不含 name 与正文", async () => {
    const gone = await createSkill(GONE);
    expect((await call(`/skills/${gone.skillId}`, { method: "DELETE" })).status).toBe(204);
    const rows = await sqlRows(
      "SELECT bot_id, detail_json FROM bot_audit_events WHERE stage = 'skill_deleted'",
    );
    const row = rows.find((candidate) => String(candidate["detail_json"]).includes(gone.skillId));
    expect(row?.["bot_id"]).toBeNull();
    const detail = String(row?.["detail_json"]);
    expect(JSON.parse(detail)).toEqual({
      skillId: gone.skillId,
      versions: 1,
      lastContentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      actor: "owner",
    });
    for (const secret of [GONE.name, GONE.title, GONE.body, GONE.description]) {
      expect(detail).not.toContain(secret);
    }
  }, 60_000);
});
