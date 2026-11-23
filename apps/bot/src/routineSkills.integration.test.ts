// Routine Run 用 skill（ADR-0370）：真所有者 DO + 真 Think，模型侧用 provider 替身的 `[history]` / `[system]` / `[tools]` /
// `[schema:…]` 答回模型看到的东西。覆盖：Routine 与聊天同权挂 skill 目录、能 `read_skill` 读库里当前版；skill 停用 / 删除不影响
// Routine 生效；`save_skill` 仍只挂聊天来源。
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { type AgentRuntime, type Run } from "@sigla/bot/server";
import { type RoutineView } from "@sigla/routines/server";
import { type SkillDetail } from "@sigla/skills/server";

import { preloadDeferredTools } from "../tests/testing/loadedTools";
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
import { ROUTINE_FIRE_CALLBACK } from "./owner/routineAlarms";

const SCHEDULE = { type: "schedule", v: 1, cadence: "daily", time: "08:00", tz: "UTC" };
const DRAFT = {
  name: "morning-note",
  title: "Morning Brief",
  description: "Write the user's morning market brief.",
  body: "1. Read BTC prices.\n2. End with PRELOAD-MARKER-V1.",
};

async function createSkill(body: Record<string, unknown> = DRAFT): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

async function updateSkill(skill: SkillDetail, body: string): Promise<SkillDetail> {
  const response = await call(`/skills/${skill.skillId}`, {
    method: "PUT",
    body: { ...DRAFT, body, baseVersion: skill.currentVersion },
  });
  expect(response.status).toBe(200);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

const patchState = (skillId: string, body: Record<string, unknown>) =>
  call(`/skills/${skillId}/state`, { method: "PATCH", body });

async function addRoutine(bot: string, task: string): Promise<RoutineView> {
  const created = await call(`/bots/${bot}/routines`, {
    method: "POST",
    body: { name: "Brief", task, trigger: SCHEDULE },
  });
  expect(created.status).toBe(201);
  return (await created.json<{ routine: RoutineView }>()).routine;
}

async function routineView(bot: string, routineId: string): Promise<RoutineView> {
  const response = await call(`/bots/${bot}/routines/${routineId}`);
  expect(response.status).toBe(200);
  return (await response.json<{ routine: RoutineView }>()).routine;
}

function runsOfRoutine(routineId: string): Promise<Run[]> {
  return runInDurableObject(ownerStub(), (_i, state) =>
    createOwnerStores(state.storage).runs.listByRoutine(routineId, 50),
  );
}

/** 把这条 Routine 的 job 拨到刚到期并跑 alarm（同 routineView.integration.test.ts）。 */
async function armDue(routineId: string): Promise<void> {
  const due = new Date(Date.now() - 1000).toISOString();
  await runInDurableObject(ownerStub(), (_i, state) => {
    const [job] = state.storage.sql
      .exec<{ id: string; payload: string }>(
        "SELECT id, payload FROM cf_agents_jobs WHERE fn = ?",
        ROUTINE_FIRE_CALLBACK,
      )
      .toArray()
      .filter((row) => row.payload.includes(routineId));
    if (job === undefined) throw new Error("routine has no schedule");
    const payload = JSON.parse(job.payload) as { payload: Record<string, unknown> };
    payload.payload["fireAt"] = due;
    state.storage.sql.exec(
      "UPDATE cf_agents_jobs SET time = ?, payload = ? WHERE id = ?",
      Date.parse(due),
      JSON.stringify(payload),
      job.id,
    );
    state.storage.sql.exec(
      "UPDATE routine_routines SET next_fire_at = ? WHERE routine_id = ?",
      due,
      routineId,
    );
  });
  await runDurableObjectAlarm(ownerStub());
}

async function fire(routineId: string): Promise<Run> {
  const before = await runsOfRoutine(routineId);
  await armDue(routineId);
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const [run] = await runsOfRoutine(routineId);
    if (run && run.status !== "running" && !before.some((old) => old.runId === run.runId)) {
      return run;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("routine run did not settle");
}

async function replyOf(botId: string, run: Run): Promise<string> {
  const thread = await runInDurableObject(ownerStub(), (instance) =>
    (kernelOf(instance) as unknown as { runtime: AgentRuntime }).runtime.thread(botId),
  );
  return thread.messages.find((message) => message.id === run.lastMessageId)?.text ?? "";
}

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
});

afterEach(async () => {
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

describe("Routine Run 与聊天同权用 skill（ADR-0370）", () => {
  it("无引用也挂 skill 目录：system 有目录段，read_skill 可用", async () => {
    await createSkill();
    const bot = await createBot("Desk", { preload: false });

    const system = await addRoutine(bot, "[system]");
    const systemReply = await replyOf(bot, await fire(system.routineId));
    expect(systemReply).toContain("Skills (methods for recurring tasks");
    expect(systemReply).toContain("morning-note");

    const tools = await addRoutine(bot, "[tools]");
    expect(await replyOf(bot, await fire(tools.routineId))).toContain("read_skill");
  });

  it("不预载任何正文：read_skill 读库里当前版，目录里别的 skill 也能读", async () => {
    const skill = await createSkill();
    await updateSkill(skill, "1. Read BTC prices.\n2. End with PRELOAD-MARKER-V2.");
    const other = await createSkill({
      ...DRAFT,
      name: "other-skill",
      title: "Other",
      body: "OTHER-MARKER",
    });
    const bot = await createBot("Desk", { preload: false });

    const history = await addRoutine(bot, "[history]");
    const historyReply = await replyOf(bot, await fire(history.routineId));
    expect(historyReply).not.toContain("PRELOAD-MARKER-V1");
    expect(historyReply).not.toContain("PRELOAD-MARKER-V2");

    const reader = await addRoutine(
      bot,
      `[tool:read_skill@${JSON.stringify({ name: "morning-note" })}] read`,
    );
    const readRun = await fire(reader.routineId);
    const calls = await runInDurableObject(ownerStub(), (_i, state) =>
      createOwnerStores(state.storage).runs.listToolCalls(readRun.runId),
    );
    expect(calls).toEqual([expect.objectContaining({ tool: "read_skill", ok: true })]);
    // 读的是库里的当前版（v2）
    expect(readRun.loadedSkills).toEqual([
      { skillId: skill.skillId, version: 2, trust: "trusted", origin: "owner_edit" },
    ]);

    const outsider = await addRoutine(
      bot,
      `[tool:read_skill@${JSON.stringify({ name: other.name })}] read`,
    );
    const outsiderRun = await fire(outsider.routineId);
    expect(await replyOf(bot, outsiderRun)).toContain("other-skill");
    expect(outsiderRun.loadedSkills).toEqual([
      { skillId: other.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
    ]);
  });

  it("task 点名的 skill 停用 / 删除后 Routine 仍生效：照常到点跑完，不出「引用不可用」", async () => {
    const skill = await createSkill();
    const bot = await createBot("Desk", { preload: false });
    const routine = await addRoutine(bot, "Use morning-note to write the brief. [system]");

    const disabled = await patchState(skill.skillId, { enabled: false });
    expect(disabled.status).toBe(200);
    expect(await routineView(bot, routine.routineId)).toMatchObject({
      enabled: true,
      blocker: null,
    });
    const afterDisable = await fire(routine.routineId);
    expect(afterDisable.status).toBe("succeeded");
    // 停用的 skill 不进目录（库里只剩它 → 目录段整段不挂），Routine 本身照跑
    expect(await replyOf(bot, afterDisable)).not.toContain("Skills (methods for recurring tasks");

    const deleted = await call(`/skills/${skill.skillId}`, { method: "DELETE" });
    expect(deleted.ok).toBe(true);
    expect(await routineView(bot, routine.routineId)).toMatchObject({
      enabled: true,
      blocker: null,
    });
    expect((await fire(routine.routineId)).status).toBe("succeeded");
  });

  it("Routine Run 不挂 save_skill（开着「允许 bot 写 skill」、已加载延迟 tool 时仍不挂）", async () => {
    await createSkill();
    const bot = await createBot("Desk", { preload: false });
    const settings = await call("/skills/settings", {
      method: "PUT",
      body: { botWritesEnabled: true },
    });
    expect(settings.status).toBe(200);
    await preloadDeferredTools(ownerStub(), bot);

    const routine = await addRoutine(bot, "[schema:save_skill]");
    expect(await replyOf(bot, await fire(routine.routineId))).toContain("Schema: none");

    // 同一 bot、同一份已加载集：聊天来源照常拿到 save_skill
    const client = await ChatClient.open(bot);
    await client.say("r1", "[schema:save_skill]");
    expect(client.answer("r1")).toContain("Schema: {");
  });
});
