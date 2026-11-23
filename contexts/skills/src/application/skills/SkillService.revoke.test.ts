// Skill 级联撤销与谱系（SIGLA-2491，ADR-0307 §7.4 / §7.2 保护集 ③ / §3.3）：真实 schema + 真实 repository，只把 DO 的 SqlStorage 换成
// node:sqlite 替身。验：预览只读、确认一个事务落地（根停用、后代 cascade_revoke 复制目标信任与 Change note、一条批次审计）、任一步失败整批
// 回滚、预览后库变了即拒、删除时连带撤销与删后派生快照。
import { describe, expect, it } from "vitest";

import type { LoadedSkillVersion, TaintSource } from "@sigla/agent-tooling";

import { sha256Hex, skillContentHashInput } from "../../domain/skills/content/skillContent";
import { scanSkillDraft } from "../../domain/skills/content/skillScan";
import type { SkillRevocationRoot } from "../../domain/skills/skillLineage";
import type { SkillCreateRequest, SkillDetail } from "../../domain/skills/skillProtocol";
import type { SkillDraft } from "../../domain/skills/skillRules";
import {
  seedBot,
  setup,
  type FakeSkillHost,
} from "../../infrastructure/sqlite/__fixtures__/skillsDbHarness";
import { SkillRepository } from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import { SkillService } from "./SkillService";

const EVIL: TaintSource = { kind: "web", ref: "evil.com" };

const DRAFT: SkillCreateRequest = {
  name: "root-skill",
  title: "Root",
  description: "The root method.",
  body: "root v1",
  references: [],
  requiredConnections: [],
};

function harness(options: { failOn?: RegExp } = {}) {
  const { storage, now, host: baseHost } = setup();
  // 故障注入：命中的那个审计 stage 落不下去（模拟批次中途失败，整批须回滚）
  const host: FakeSkillHost = {
    ...baseHost,
    recordAudit: (stage, detail, at) => {
      if (options.failOn?.test(stage) === true) throw new Error("injected failure");
      baseHost.recordAudit(stage, detail, at);
    },
  };
  let seq = 0;
  const repo = new SkillRepository(
    {
      storage,
      now,
      newId: () => `id-${String((seq += 1)).padStart(3, "0")}`,
    },
    { host },
  );
  const notified: string[] = [];
  const service = new SkillService({
    skills: () => repo,
    grants: () => ({}),
    isOfficialConnector: () => true,
    stateEvents: () => [],
    notifyAutoDisabled: (skillId) => notified.push(skillId),
  });
  const sql = <T extends Record<string, unknown>>(query: string, ...args: (string | number)[]) =>
    storage.sql.exec<T & Record<string, never>>(query, ...args).toArray() as unknown as T[];
  const bot = seedBot(host);
  return { service, repo, sql, notified, bot };
}

type Harness = ReturnType<typeof harness>;

async function create(h: Harness, overrides: Partial<SkillCreateRequest>): Promise<SkillDetail> {
  const result = await h.service.create({ ...DRAFT, ...overrides });
  if (!result.ok) throw new Error(`create failed: ${result.error}`);
  return result.skill;
}

async function edit(h: Harness, skill: SkillDetail, body: string): Promise<SkillDetail> {
  const result = await h.service.update(skill.skillId, {
    ...DRAFT,
    name: skill.name,
    title: skill.title ?? "",
    body,
    baseVersion: skill.currentVersion,
  });
  if (!result.ok) throw new Error(`edit failed: ${result.error}`);
  return result.skill;
}

/** bot 在某个 Run 里写：派生自 = 该 Run 加载过的版本，污染 = 该 Run 的来源。 */
async function botWrite(
  h: Harness,
  skill: SkillDetail,
  body: string,
  context: { derivedFrom?: readonly LoadedSkillVersion[]; taint?: readonly TaintSource[] },
): Promise<SkillDetail> {
  const draft: SkillDraft = { ...DRAFT, name: skill.name, title: skill.title ?? "", body };
  const outcome = h.repo.writeVersion({
    skillId: skill.skillId,
    baseVersion: skill.currentVersion,
    draft,
    contentHash: await sha256Hex(skillContentHashInput(draft)),
    bodyHash: await sha256Hex(body),
    referenceHashes: new Map(),
    origin: "bot_write",
    actor: { botId: "bot-1", botName: "Bot", runId: "run-1", threadId: "thread-1" },
    derivedFrom: context.derivedFrom ?? [],
    writtenTaint: context.taint ?? [],
    scan: scanSkillDraft(draft, { trusted: (context.taint ?? []).length === 0 }),
    changeNote: "bot wrote it",
  });
  if (!outcome.ok) throw new Error(`bot write failed: ${outcome.error}`);
  return outcome.skill;
}

const loaded = (skill: SkillDetail): LoadedSkillVersion => ({
  skillId: skill.skillId,
  version: skill.currentVersion,
  trust: skill.trust,
  origin: skill.origin,
});

/** 根 → 子（bot 派生）→ 孙（bot 派生自子的坏版本）。 */
async function family(h: Harness) {
  const root = await create(h, { name: "root-skill", body: "root v1" });
  const child = await create(h, { name: "child-skill", body: "child v1" });
  const child2 = await botWrite(h, child, "child v2 from root", { derivedFrom: [loaded(root)] });
  const grand = await create(h, { name: "grand-skill", body: "grand v1" });
  const grand2 = await botWrite(h, grand, "grand v2 from child", {
    derivedFrom: [loaded(child2)],
  });
  return { root, child: child2, grand: grand2 };
}

const ROOT = (skillId: string): SkillRevocationRoot => ({ kind: "skill", skillId });

describe("级联撤销（§7.4）", () => {
  it("预览只读：根停用、后代回到不含该谱系的最近版本，带显示名", async () => {
    const h = harness();
    const { root, child, grand } = await family(h);
    const preview = h.service.previewRevocation(ROOT(root.skillId));
    expect(preview?.steps).toEqual([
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
        label: "Root",
        enabled: true,
      },
      {
        skillId: grand.skillId,
        action: "revert",
        fromVersion: 2,
        toVersion: 1,
        toTrust: "trusted",
        label: "Root",
        enabled: true,
      },
    ]);
    expect(h.service.get(child.skillId)?.currentVersion).toBe(2);
    expect(h.service.previewRevocation(ROOT("missing"))).toBeNull();
  });

  it("确认一个事务落地：cascade_revoke 版本复制目标、Change note 自动填、根停用、一条批次审计", async () => {
    const h = harness();
    const { root, child, grand } = await family(h);
    const preview = h.service.previewRevocation(ROOT(root.skillId))!;
    const outcome = h.service.revoke({ root: preview.root, expected: preview.steps });
    expect(outcome).toMatchObject({ ok: true });
    if (outcome === null || !outcome.ok) throw new Error("revoke failed");

    expect(h.service.get(root.skillId)).toMatchObject({ enabled: false, currentVersion: 1 });
    for (const skillId of [child.skillId, grand.skillId]) {
      expect(h.service.get(skillId)).toMatchObject({
        enabled: true,
        currentVersion: 3,
        origin: "cascade_revoke",
        trust: "trusted",
        derivedFrom: [],
      });
      expect(h.service.versions(skillId)![0]).toMatchObject({
        version: 3,
        parentVersion: 2,
        origin: "cascade_revoke",
        restoredFrom: null,
        changeNote: `Rolled back to v1 by a cascade revoke (${outcome.revocationId}).`,
      });
    }
    expect(h.service.get(child.skillId)?.body).toBe("child v1");
    const audits = h.sql<{ detail_json: string }>(
      `SELECT detail_json FROM host_audit_events WHERE stage = 'skill_revoked'`,
    );
    expect(audits).toHaveLength(1);
    expect(JSON.parse(audits[0]!.detail_json)).toMatchObject({
      revocationId: outcome.revocationId,
      root: { kind: "skill", skillId: root.skillId },
      actor: "owner",
    });
    // 撤完再预览：只剩根（已停用的根照样列出），后代不再受影响
    expect(h.service.previewRevocation(ROOT(root.skillId))?.steps.map((s) => s.skillId)).toEqual([
      root.skillId,
    ]);
  });

  it("任一步失败全部回滚：批次审计写不进去时版本、启停都不落", async () => {
    const h = harness({ failOn: /^skill_revoked$/ });
    const { root, child, grand } = await family(h);
    const preview = h.service.previewRevocation(ROOT(root.skillId))!;
    expect(() => h.service.revoke({ root: preview.root, expected: preview.steps })).toThrow(
      "injected failure",
    );
    expect(h.service.get(root.skillId)).toMatchObject({ enabled: true, currentVersion: 1 });
    expect(h.service.get(child.skillId)?.currentVersion).toBe(2);
    expect(h.service.get(grand.skillId)?.currentVersion).toBe(2);
    expect(h.sql(`SELECT 1 FROM skill_versions WHERE origin = 'cascade_revoke'`)).toHaveLength(0);
    expect(
      h.sql(`SELECT 1 FROM host_audit_events WHERE stage = 'skill_state_changed'`),
    ).toHaveLength(0);
  });

  it("预览之后库变了：拒 revocation_changed 并带新求解，什么都不落", async () => {
    const h = harness();
    const { root, child } = await family(h);
    const preview = h.service.previewRevocation(ROOT(root.skillId))!;
    await edit(h, h.service.get(child.skillId)!, "owner rewrote child");
    const outcome = h.service.revoke({ root: preview.root, expected: preview.steps });
    expect(outcome).toMatchObject({ ok: false, error: "revocation_changed" });
    expect(h.service.get(root.skillId)?.enabled).toBe(true);
    expect(h.sql(`SELECT 1 FROM host_audit_events WHERE stage = 'skill_revoked'`)).toHaveLength(0);
  });

  it("保护集 ③：曾经可信的后代即使 20 版之外全是污染版本，也回到那一版可信版本", async () => {
    const h = harness();
    let doc = await create(h, { name: "doc-skill", body: "trusted v1" });
    for (let i = 2; i <= 25; i += 1) {
      doc = await botWrite(h, doc, `tainted v${String(i)}`, { taint: [EVIL] });
    }
    const pruned = h.sql<{ version: number }>(
      `SELECT version FROM skill_versions WHERE skill_id = ? AND content_pruned = 1 ORDER BY version`,
      doc.skillId,
    );
    expect(pruned.map((row) => row.version)).toEqual([2, 3, 4, 5]);
    const preview = h.service.previewRevocation({ kind: "source", source: EVIL })!;
    expect(preview.steps).toMatchObject([
      { skillId: doc.skillId, action: "revert", fromVersion: 25, toVersion: 1, toTrust: "trusted" },
    ]);
    const outcome = h.service.revoke({ root: preview.root, expected: preview.steps });
    expect(outcome).toMatchObject({ ok: true });
    expect(h.service.get(doc.skillId)).toMatchObject({
      currentVersion: 26,
      trust: "trusted",
      taintSources: [],
      body: "trusted v1",
    });
  });

  it("回到不可信版本且没有目录描述：§7.6 不变量 1 同一事务停用并通知", async () => {
    const h = harness();
    const root = await create(h, { name: "root-skill", body: "root v1" });
    const imported = await h.service.importSkill({
      text: "---\nname: outside-skill\ndescription: From outside.\n---\noutside v1\n",
    });
    if (!imported.ok) throw new Error("import failed");
    // 所有者亲写目录描述后启用，bot 再派生自根写一版（不可信谱系传递）
    await h.service.setState(imported.skill.skillId, {
      catalogDescription: "Mine.",
      enabled: true,
    });
    const tainted = await botWrite(h, h.service.get(imported.skill.skillId)!, "outside v2", {
      derivedFrom: [loaded(root)],
    });
    expect(h.service.get(tainted.skillId)).toMatchObject({ enabled: true, trust: "untrusted" });
    // 回退目标 v1 不可信；去掉所有者亲写的目录描述（库状态直改，界面不允许清启用着的不可信 skill 的目录描述）
    h.sql(
      `UPDATE skill_entries SET catalog_description = NULL, catalog_description_by_owner = 0 WHERE skill_id = ?`,
      tainted.skillId,
    );
    const preview = h.service.previewRevocation(ROOT(root.skillId))!;
    expect(preview.steps[1]).toMatchObject({
      action: "revert",
      toVersion: 1,
      toTrust: "untrusted",
    });
    h.service.revoke({ root: preview.root, expected: preview.steps });
    expect(h.service.get(tainted.skillId)).toMatchObject({ enabled: false, trust: "untrusted" });
    expect(h.notified).toEqual([tainted.skillId]);
  });
});

describe("删除时连带撤销与删后派生（§7.4 / §3.3）", () => {
  it("不勾连带撤销：后代不动，派生自里留被删 skill 的 id + 版本 + hash 快照", async () => {
    const h = harness();
    const { root, child } = await family(h);
    const rootHash = h.sql<{ content_hash: string }>(
      `SELECT content_hash FROM skill_versions WHERE skill_id = ? AND version = 1`,
      root.skillId,
    )[0]!.content_hash;
    expect(h.service.get(child.skillId)?.derivedFrom).toEqual([
      {
        skillId: root.skillId,
        version: 1,
        trust: "trusted",
        origin: "owner_edit",
        label: "Root",
        contentHash: null,
        officialKey: null,
      },
    ]);
    expect(h.service.hardDelete(root.skillId)).toMatchObject({ skillId: root.skillId });
    expect(h.service.get(child.skillId)).toMatchObject({
      currentVersion: 2,
      derivedFrom: [{ skillId: root.skillId, version: 1, label: null, contentHash: rootHash }],
    });
    // 删后仍能从被删 skill 出发查到派生
    expect(h.service.previewRevocation({ kind: "skill", skillId: root.skillId })).toBeNull();
    expect(h.repo.previewRevocation(ROOT(root.skillId)).map((step) => step.skillId)).toEqual([
      child.skillId,
      expect.any(String),
    ]);
  });

  it("勾连带撤销：同一事务先撤后代再删，后代回到 v1；某步失败连删除一起回滚", async () => {
    const h = harness();
    const { root, child, grand } = await family(h);
    expect(h.service.hardDelete(root.skillId, { cascade: true })).toMatchObject({
      skillId: root.skillId,
    });
    expect(h.service.get(root.skillId)).toBeNull();
    expect(h.service.get(child.skillId)).toMatchObject({
      currentVersion: 3,
      origin: "cascade_revoke",
    });
    expect(h.service.get(grand.skillId)).toMatchObject({
      currentVersion: 3,
      origin: "cascade_revoke",
    });
    // 根随删除走，不单独记停用
    const audit = JSON.parse(
      h.sql<{ detail_json: string }>(
        `SELECT detail_json FROM host_audit_events WHERE stage = 'skill_revoked'`,
      )[0]!.detail_json,
    ) as { steps: { skillId: string }[] };
    expect(audit.steps.map((step) => step.skillId)).not.toContain(root.skillId);

    const failing = harness({ failOn: /^skill_revoked$/ });
    const kin = await family(failing);
    expect(() => failing.service.hardDelete(kin.root.skillId, { cascade: true })).toThrow(
      "injected failure",
    );
    expect(failing.service.get(kin.root.skillId)).not.toBeNull();
    expect(failing.service.get(kin.child.skillId)?.currentVersion).toBe(2);
  });
});
