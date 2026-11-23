// 官方 skill 与官方引用条目的 HTTP 面（SIGLA-2494，ADR-0307 §10）：真所有者 DO。覆盖：开库即全员预置的两条、官方目录、添加 / 状态 / 移除、
// 复制为我的、撞官方 key 的新建被拒；模型侧（目录 + `read_skill` 读平台最新版）用 provider 替身脚本驱动。
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import type { SkillDetail } from "@sigla/skills/server";

import {
  call,
  ChatClient,
  connectDeepSeek,
  createBot,
  deleteAllBots,
  installKek,
  openAccess,
} from "../tests/testing/longThreadKit";

interface Library {
  readonly skills: SkillDetail[];
  readonly official: { key: string; enabled: boolean; scope: unknown }[];
  readonly officialCatalog: { key: string; status: { kind: string; skillId?: string } }[];
}

async function library(): Promise<Library> {
  const response = await call("/skills");
  expect(response.status).toBe(200);
  return response.json<Library>();
}

const clients: ChatClient[] = [];

beforeAll(async () => {
  await installKek();
  await openAccess();
  await connectDeepSeek();
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await deleteAllBots();
  // 复原：两条预置条目回到库里、复制出的副本删掉
  for (const skill of (await library()).skills) {
    await call(`/skills/${skill.skillId}`, { method: "DELETE" });
  }
  for (const key of ["risk-check", "trade-journal"]) {
    await call(`/skills/official/${key}`, { method: "POST" });
    await call(`/skills/official/${key}/state`, {
      method: "PATCH",
      body: { enabled: true, scope: { mode: "all_bots" }, invocation: "model_and_owner" },
    });
  }
  await call("/skills/official/morning-brief", { method: "DELETE" });
});

describe("官方条目（ADR-0307 §10）", () => {
  it("开库即有两条启用、全部 bot 的预置条目；官方目录列四份与各自状态", async () => {
    const lib = await library();
    expect(lib.official.map((entry) => [entry.key, entry.enabled, entry.scope])).toEqual([
      ["risk-check", true, { mode: "all_bots" }],
      ["trade-journal", true, { mode: "all_bots" }],
    ]);
    expect(lib.officialCatalog.map((item) => [item.key, item.status.kind])).toEqual([
      ["morning-brief", "available"],
      ["risk-check", "added"],
      ["trade-review", "available"],
      ["trade-journal", "added"],
    ]);
  });

  it("添加 / 改状态 / 移除；读最新版正文；未知 key 404", async () => {
    const added = await call("/skills/official/morning-brief", { method: "POST" });
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({
      entry: { skillId: "official-morning-brief", key: "morning-brief", enabled: true },
    });
    const patched = await call("/skills/official/morning-brief/state", {
      method: "PATCH",
      body: { invocation: "owner_only" },
    });
    expect(await patched.json()).toMatchObject({ entry: { invocation: "owner_only" } });
    const content = await call("/skills/official/morning-brief");
    expect(await content.json()).toMatchObject({
      content: { key: "morning-brief", version: 1 },
    });
    expect((await call("/skills/official/morning-brief", { method: "DELETE" })).status).toBe(204);
    expect((await call("/skills/official/morning-brief", { method: "DELETE" })).status).toBe(404);
    expect((await call("/skills/official/nope", { method: "POST" })).status).toBe(404);
  });

  it("复制为我的：201、可信、my-<key>，再复制递增；撞官方 key 的新建 409 NAME_TAKEN", async () => {
    const first = await call("/skills/official/risk-check/copy", {
      method: "POST",
      body: { title: "风控检查" },
    });
    expect(first.status).toBe(201);
    expect(await first.json()).toMatchObject({
      skill: {
        name: "my-risk-check",
        title: "风控检查",
        origin: "copy_official",
        trust: "trusted",
        enabled: true,
      },
    });
    const second = await call("/skills/official/risk-check/copy", {
      method: "POST",
      body: { title: "" },
    });
    expect(await second.json()).toMatchObject({ skill: { name: "my-risk-check-2" } });
    const taken = await call("/skills", {
      method: "POST",
      body: { name: "risk-check", title: "", description: "Mine.", body: "Mine." },
    });
    expect(taken.status).toBe(409);
    expect(await taken.json()).toEqual({ error: "NAME_TAKEN" });
  });

  it("模型侧：目录里有预置条目，read_skill 读到平台最新版；停用后不在目录", async () => {
    const bot = await createBot("Official skill check");
    const client = await ChatClient.open(bot);
    clients.push(client);
    await client.say("o1", "[system]");
    expect(client.answer("o1")).toContain("- risk-check:");
    await call("/skills/official/risk-check/state", { method: "PATCH", body: { enabled: false } });
    await client.say("o2", "[system]");
    expect(client.answer("o2")).not.toContain("- risk-check:");
  });
});

describe("模板实例化（SIG-271 / ADR-0370）", () => {
  it("相关官方 skill 进所有者库（范围 = 新 bot）；Routine 无 skill 引用，task 自然语言点名", async () => {
    const response = await call("/bots/from-template", {
      method: "POST",
      body: { templateKey: "morning_brief", timeZone: "Asia/Shanghai" },
    });
    expect(response.status).toBe(201);
    const { bot, routine } = await response.json<{
      bot: { botId: string };
      routine: Record<string, unknown> & { task: string };
    }>();
    expect(routine.task).toContain("morning-brief");
    expect(routine).not.toHaveProperty("skillRefs");
    expect(routine).not.toHaveProperty("skills");

    const lib = await library();
    expect(lib.official.find((entry) => entry.key === "morning-brief")).toMatchObject({
      enabled: true,
      scope: { mode: "bots", botIds: [bot.botId] },
    });
    expect(lib.officialCatalog.find((item) => item.key === "morning-brief")?.status).toEqual({
      kind: "added",
      skillId: "official-morning-brief",
    });
  });
});
