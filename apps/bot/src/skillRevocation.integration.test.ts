// Skill 级联撤销与谱系的 HTTP 面（SIGLA-2491，ADR-0307 §7.4）：真所有者 DO。求解与事务细节在 `@sigla/bot` 的 `skillLineage.test.ts` 与
// `SkillService.revoke.test.ts`（同一份 schema 与 repository），这里验路由、DO 装配与线上形状。
import { runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import type { SkillDetail } from "@sigla/skills/server";

import { call, installKek, openAccess, ownerStub } from "../tests/testing/longThreadKit";

const DRAFT = {
  name: "root-skill",
  title: "Root",
  description: "The root method.",
  body: "root v1",
};

async function create(body: Record<string, unknown>): Promise<SkillDetail> {
  const response = await call("/skills", { method: "POST", body: { ...DRAFT, ...body } });
  expect(response.status).toBe(201);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

async function edit(skill: SkillDetail, body: string): Promise<SkillDetail> {
  const response = await call(`/skills/${skill.skillId}`, {
    method: "PUT",
    body: {
      ...DRAFT,
      name: skill.name,
      title: skill.title,
      body,
      baseVersion: skill.currentVersion,
    },
  });
  expect(response.status).toBe(200);
  return (await response.json<{ skill: SkillDetail }>()).skill;
}

/** 根 + 子（v2 派生自根 v1：模拟 bot 在加载过根的 Run 里写）。 */
async function family(suffix = ""): Promise<{ root: SkillDetail; child: SkillDetail }> {
  const root = await create({ name: `root-skill${suffix}` });
  let child = await create({ name: `child-skill${suffix}`, title: "Child", body: "child v1" });
  child = await edit(child, "child v2");
  await runInDurableObject(ownerStub(), (_instance, state) => {
    state.storage.sql.exec(
      `UPDATE skill_versions SET derived_from_json = ? WHERE skill_id = ? AND version = 2`,
      JSON.stringify([
        { skillId: root.skillId, version: 1, trust: "trusted", origin: "owner_edit" },
      ]),
      child.skillId,
    );
  });
  return { root, child };
}

async function get(skillId: string): Promise<SkillDetail> {
  return (await (await call(`/skills/${skillId}`)).json<{ skill: SkillDetail }>()).skill;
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
    state.storage.sql.exec(
      `DELETE FROM bot_audit_events WHERE stage IN ('skill_revoked', 'skill_deleted', 'skill_state_changed')`,
    );
  });
});

describe("级联撤销（ADR-0307 §7.4）", () => {
  it("预览 → 确认落地：根停用、子出 cascade_revoke 回到 v1；详情带派生自", async () => {
    const { root, child } = await family();
    expect((await get(child.skillId)).derivedFrom).toEqual([
      expect.objectContaining({
        skillId: root.skillId,
        version: 1,
        label: "Root",
        contentHash: null,
      }),
    ]);

    const previewed = await call("/skills/revocations/preview", {
      method: "POST",
      body: { root: { kind: "skill", skillId: root.skillId } },
    });
    expect(previewed.status).toBe(200);
    const { preview } = await previewed.json<{ preview: { steps: Record<string, unknown>[] } }>();
    expect(preview.steps).toEqual([
      {
        skillId: root.skillId,
        action: "disable",
        fromVersion: 1,
        root: true,
        label: "Root",
        enabled: true,
      },
      {
        skillId: child.skillId,
        action: "revert",
        fromVersion: 2,
        toVersion: 1,
        toTrust: "trusted",
        label: "Child",
        enabled: true,
      },
    ]);

    // 预览后库变了 → 409 + 新预览，什么都没落
    const stale = await call("/skills/revocations", {
      method: "POST",
      body: {
        root: { kind: "skill", skillId: root.skillId },
        expected: [{ skillId: root.skillId, action: "disable", fromVersion: 1, root: true }],
      },
    });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({
      error: "REVOCATION_CHANGED",
      preview: { steps: preview.steps },
    });

    const strip = ({ label: _label, enabled: _enabled, ...step }: Record<string, unknown>) => step;
    const revoked = await call("/skills/revocations", {
      method: "POST",
      body: { root: { kind: "skill", skillId: root.skillId }, expected: preview.steps.map(strip) },
    });
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toMatchObject({
      revocation: { revocationId: expect.any(String), steps: preview.steps },
    });
    expect(await get(root.skillId)).toMatchObject({ enabled: false });
    expect(await get(child.skillId)).toMatchObject({
      currentVersion: 3,
      origin: "cascade_revoke",
      body: "child v1",
    });
  });

  it("从污染来源出发查；根 skill 不存在 → 404；形状不对 → 400", async () => {
    const doc = await create({ name: "doc-skill", body: "doc v1" });
    await edit(doc, "doc v2");
    await runInDurableObject(ownerStub(), (_instance, state) => {
      state.storage.sql.exec(
        `UPDATE skill_versions SET taint_sources_json = '[{"kind":"web","ref":"evil.com"}]' WHERE version = 2`,
      );
    });
    const bySource = await call("/skills/revocations/preview", {
      method: "POST",
      body: { root: { kind: "source", source: { kind: "web", ref: "evil.com" } } },
    });
    expect(await bySource.json()).toMatchObject({
      preview: { steps: [{ skillId: doc.skillId, action: "revert", toVersion: 1 }] },
    });
    const missing = await call("/skills/revocations/preview", {
      method: "POST",
      body: { root: { kind: "skill", skillId: "nope" } },
    });
    expect(missing.status).toBe(404);
    const bad = await call("/skills/revocations", { method: "POST", body: { root: {} } });
    expect(bad.status).toBe(400);
  });

  it("DELETE ?cascade=1：同一事务连带撤销；不带则后代派生自留被删 skill 的 hash 快照", async () => {
    const first = await family();
    const deleted = await call(`/skills/${first.root.skillId}?cascade=1`, { method: "DELETE" });
    expect(deleted.status).toBe(204);
    expect(await get(first.child.skillId)).toMatchObject({
      currentVersion: 3,
      origin: "cascade_revoke",
    });

    const { root, child } = await family("-2");
    expect((await call(`/skills/${root.skillId}`, { method: "DELETE" })).status).toBe(204);
    expect(await get(child.skillId)).toMatchObject({
      currentVersion: 2,
      derivedFrom: [
        {
          skillId: root.skillId,
          version: 1,
          label: null,
          contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      ],
    });
  });
});
