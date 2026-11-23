// Skill 版本历史、恢复与撤销、库级配额的 HTTP 面（SIGLA-2484，ADR-0307 §3.2 / §7.1–§7.3）：真所有者 DO。裁剪 / 物理存储的细节在
// `@sigla/bot` 的 `SkillService.history.test.ts`（同一份 schema 与 repository），这里验路由、DO 装配与线上形状。
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import type { SkillDetail } from "@sigla/skills/server";

import { call, installKek, openAccess, ownerStub } from "../tests/testing/longThreadKit";

const DRAFT = {
  name: "morning-note",
  title: "Morning Brief",
  description: "Write the user's morning market brief.",
  body: "v1 body",
};

async function create(body: Record<string, unknown> = DRAFT): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

async function edit(skill: SkillDetail, patch: Record<string, unknown>): Promise<SkillDetail> {
  const response = await call(`/skills/${skill.skillId}`, {
    method: "PUT",
    body: { ...DRAFT, ...patch, baseVersion: skill.currentVersion },
  });
  expect(response.status).toBe(200);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

beforeAll(async () => {
  await installKek();
  await openAccess();
});

afterEach(async () => {
  await runInDurableObject(ownerStub(), (_instance, state) => {
    for (const table of ["skill_version_files", "skill_versions", "skill_blobs", "skill_entries"]) {
      state.storage.sql.exec(`DELETE FROM ${table}`);
    }
  });
});

describe("Skill 版本历史与恢复（ADR-0307 §7.1 / §7.3）", () => {
  it("History 列出版本元数据（新的在前、带 changeNote 与信任）；恢复出新版本，信任复制自目标", async () => {
    let skill = await create();
    skill = await edit(skill, { body: "v2 body", changeNote: "  shorter steps \r\n" });

    const history = await call(`/skills/${skill.skillId}/versions`);
    expect(history.status).toBe(200);
    const { versions } = await history.json<{ versions: Record<string, unknown>[] }>();
    expect(versions).toEqual([
      expect.objectContaining({
        version: 2,
        parentVersion: 1,
        origin: "owner_edit",
        changeNote: "shorter steps",
        trust: "trusted",
        contentPruned: false,
        actor: { kind: "owner" },
      }),
      expect.objectContaining({ version: 1, parentVersion: null, changeNote: null }),
    ]);

    // 完整版本内容（View / Compare 用）
    const v1 = await call(`/skills/${skill.skillId}/versions/1`);
    expect(await v1.json()).toEqual({
      version: expect.objectContaining({
        version: 1,
        body: "v1 body",
        description: DRAFT.description,
        references: [],
      }),
    });

    // 模拟 v2 不可信（导入票之前没有别的通道）：恢复到 v1 → 新版本可信，不并入父版本的污染
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        `UPDATE skill_versions SET taint_sources_json = '[{"kind":"skill_import"}]' WHERE version = 2`,
      );
    });
    const restored = await call(`/skills/${skill.skillId}/restore`, {
      method: "POST",
      body: { version: 1, baseVersion: 2 },
    });
    expect(restored.status).toBe(200);
    expect(await restored.json()).toMatchObject({
      versionCreated: true,
      skill: { currentVersion: 3, body: "v1 body" },
    });
    const after = await (
      await call(`/skills/${skill.skillId}/versions`)
    ).json<{ versions: Record<string, unknown>[] }>();
    expect(after.versions[0]).toMatchObject({
      version: 3,
      origin: "restore",
      restoredFrom: 1,
      parentVersion: 2,
      trust: "trusted",
    });
  });

  it("undo 只在当前版本可用：baseVersion 过期 409 带当前版本；恢复不存在 / 已清理的版本 404", async () => {
    let skill = await create();
    skill = await edit(skill, { body: "v2 body" });
    skill = await edit(skill, { body: "v3 body" });

    const stale = await call(`/skills/${skill.skillId}/restore`, {
      method: "POST",
      body: { version: 1, baseVersion: 2 },
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      error: "SKILL_CHANGED",
      currentVersion: 3,
      skill: { body: "v3 body" },
    });

    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(`UPDATE skill_versions SET content_pruned = 1 WHERE version = 1`);
    });
    const pruned = await call(`/skills/${skill.skillId}/restore`, {
      method: "POST",
      body: { version: 1, baseVersion: 3 },
    });
    expect(pruned.status).toBe(404);
    expect(await pruned.json()).toEqual({ error: "SKILL_VERSION_UNAVAILABLE" });

    const missing = await call(`/skills/nope/versions`);
    expect(missing.status).toBe(404);
  });

  it("Change note 超 280 字符 400；库列表带容量行", async () => {
    const tooLong = await call("/skills", {
      method: "POST",
      body: { ...DRAFT, changeNote: "x".repeat(281) },
    });
    expect(tooLong.status).toBe(400);

    await create();
    const library = await (await call("/skills")).json<{ usage: Record<string, number> }>();
    expect(library.usage).toEqual({
      count: 1,
      countLimit: 100,
      contentChars: DRAFT.body.length,
      contentCharsLimit: 5_000_000,
    });
  });
});
