// Skill 版本历史、恢复与撤销、保留与库级配额（SIGLA-2484，ADR-0307 §3.2 / §7.1–§7.3）：真实 schema + 真实 repository，只把 DO 的
// SqlStorage 换成 node:sqlite 替身（同一 `transactionSync` 回滚语义）。
import { describe, expect, it } from "vitest";

import { skillUndoTarget } from "../../domain/skills/skillHistory";
import {
  SKILL_CONTENT_CHARS_LIMIT,
  SKILL_COUNT_LIMIT,
  type SkillCreateRequest,
  type SkillDetail,
} from "../../domain/skills/skillProtocol";
import { setup } from "../../infrastructure/sqlite/__fixtures__/skillsDbHarness";
import { SkillRepository } from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import { SkillService } from "./SkillService";

const DRAFT: SkillCreateRequest = {
  name: "morning-note",
  title: "Morning Brief",
  description: "Write the morning brief.",
  body: "v1 body",
  references: [],
  requiredConnections: [],
};

function harness(options: { readonly storageBytesLimit?: number } = {}) {
  const { storage, now, host } = setup();
  let seq = 0;
  const repo = new SkillRepository(
    { storage, now, newId: () => `skill-${String((seq += 1)).padStart(3, "0")}` },
    {
      host,
      ...(options.storageBytesLimit === undefined
        ? {}
        : { storageBytesLimit: options.storageBytesLimit }),
    },
  );
  const service = new SkillService({
    skills: () => repo,
    grants: () => ({}),
    isOfficialConnector: () => true,
    stateEvents: () => [],
  });
  const sql = <T extends Record<string, unknown>>(query: string, ...args: (string | number)[]) =>
    storage.sql.exec<T & Record<string, never>>(query, ...args).toArray() as unknown as T[];
  return { service, repo, sql };
}

type Harness = ReturnType<typeof harness>;

async function create(
  h: Harness,
  overrides: Partial<SkillCreateRequest> = {},
): Promise<SkillDetail> {
  const result = await h.service.create({ ...DRAFT, ...overrides });
  if (!result.ok) throw new Error(`create failed: ${result.error}`);
  return result.skill;
}

async function edit(
  h: Harness,
  skill: SkillDetail,
  overrides: Partial<SkillCreateRequest>,
): Promise<SkillDetail> {
  const result = await h.service.update(skill.skillId, {
    ...DRAFT,
    name: skill.name,
    body: skill.body,
    ...overrides,
    baseVersion: skill.currentVersion,
  });
  if (!result.ok) throw new Error(`edit failed: ${result.error}`);
  return result.skill;
}

/** 模拟一个不可信版本（导入票之前没有别的通道产出污染来源）。 */
function taint(h: Harness, skillId: string, version: number): void {
  h.sql(
    `UPDATE skill_versions SET taint_sources_json = '[{"kind":"skill_import","ref":"paste abc"}]'
     WHERE skill_id = ? AND version = ?`,
    skillId,
    version,
  );
}

describe("恢复与撤销（§7.3）", () => {
  it("恢复出新版本：origin = restore、restoredFrom、父版本 = 当前版本，内容复制目标", async () => {
    const h = harness();
    let skill = await create(h);
    skill = await edit(h, skill, { body: "v2 body", changeNote: "tighter steps" });
    skill = await edit(h, skill, { body: "v3 body" });

    const result = h.service.restore(skill.skillId, { version: 1, baseVersion: 3 });
    expect(result.ok && result.versionCreated).toBe(true);
    if (!result.ok) return;
    expect(result.skill.currentVersion).toBe(4);
    expect(result.skill.body).toBe("v1 body");
    const [v4, v3, v2] = h.service.versions(skill.skillId)!;
    expect(v4).toMatchObject({
      version: 4,
      parentVersion: 3,
      origin: "restore",
      restoredFrom: 1,
      changeNote: null,
      actor: { kind: "owner" },
      trust: "trusted",
    });
    expect(v3!.origin).toBe("owner_edit");
    expect(v2!.changeNote).toBe("tighter steps");
    // 恢复复用目标版本的 blob，不另写内容
    expect(h.sql<{ n: number }>(`SELECT COUNT(*) AS n FROM skill_blobs`)[0]!.n).toBe(3);
  });

  it("信任复制自目标版本，不并入父版本：从不可信当前回到可信 v1 即可信；恢复到不可信版本即不可信", async () => {
    const h = harness();
    let skill = await create(h);
    skill = await edit(h, skill, { body: "v2 body" });
    taint(h, skill.skillId, 2);

    const back = h.service.restore(skill.skillId, { version: 1, baseVersion: 2 });
    expect(back.ok).toBe(true);
    expect(h.service.versions(skill.skillId)![0]).toMatchObject({ version: 3, trust: "trusted" });

    const again = h.service.restore(skill.skillId, { version: 2, baseVersion: 3 });
    expect(again.ok).toBe(true);
    const v4 = h.sql<{ taint_sources_json: string }>(
      `SELECT taint_sources_json FROM skill_versions WHERE skill_id = ? AND version = 4`,
      skill.skillId,
    )[0]!;
    expect(JSON.parse(v4.taint_sources_json)).toEqual([{ kind: "skill_import", ref: "paste abc" }]);
    expect(h.service.versions(skill.skillId)![0]!.trust).toBe("untrusted");
    // §7.6 不变量 1（SIGLA-2486）：恢复到不可信版本、又没有所有者亲写的目录描述 ⇒ 同一事务自动停用
    expect(h.service.get(skill.skillId)).toMatchObject({ enabled: false, trust: "untrusted" });
  });

  it("undo 只在当前版本可用：之后再改过，按旧 baseVersion 的 undo 被拒并带回当前版本", async () => {
    const h = harness();
    let skill = await create(h);
    skill = await edit(h, skill, { body: "v2 body" });
    expect(skillUndoTarget(h.service.versions(skill.skillId)!, skill.currentVersion)).toBe(1);

    const stale = skill.currentVersion;
    skill = await edit(h, skill, { body: "v3 body" });
    const result = h.service.restore(skill.skillId, { version: 1, baseVersion: stale });
    expect(result).toMatchObject({ ok: false, error: "skill_changed", currentVersion: 3 });
    if (!result.ok && result.error === "skill_changed") expect(result.current.body).toBe("v3 body");

    // 只有 v1 的 skill 没有 undo
    const fresh = await create(h, { name: "solo" });
    expect(skillUndoTarget(h.service.versions(fresh.skillId)!, 1)).toBeNull();
  });

  it("恢复到与当前相同的内容不出版本；被裁的版本不能恢复", async () => {
    const h = harness();
    let skill = await create(h);
    skill = await edit(h, skill, { body: "v2 body" });
    skill = await edit(h, skill, { body: "v1 body" });
    const same = h.service.restore(skill.skillId, { version: 1, baseVersion: 3 });
    expect(same).toMatchObject({ ok: true, versionCreated: false });

    h.sql(
      `UPDATE skill_versions SET content_pruned = 1 WHERE skill_id = ? AND version = 2`,
      skill.skillId,
    );
    expect(h.service.restore(skill.skillId, { version: 2, baseVersion: 3 })).toEqual({
      ok: false,
      error: "skill_version_unavailable",
    });
  });
});

describe("编辑器保存冲突（§7.1）", () => {
  it("baseVersion 不符：拒写并返回当前版本全部内容", async () => {
    const h = harness();
    const v1 = await create(h);
    await edit(h, v1, { body: "someone else" });
    const result = await h.service.update(v1.skillId, { ...DRAFT, body: "mine", baseVersion: 1 });
    expect(result).toMatchObject({
      ok: false,
      error: "skill_changed",
      currentVersion: 2,
      current: { body: "someone else", currentVersion: 2 },
    });
  });
});

describe("保留（§7.2）", () => {
  it("第 21 版写入后最旧非保护版本内容被裁、元数据仍在、共享 blob 不误删", async () => {
    const h = harness();
    const shared = { path: "references/shared.md", content: "same in every version" };
    let skill = await create(h, { references: [shared] });
    for (let version = 2; version <= 20; version += 1) {
      skill = await edit(h, skill, { body: `body ${String(version)}`, references: [shared] });
    }
    expect(h.service.versions(skill.skillId)!.some((item) => item.contentPruned)).toBe(false);

    skill = await edit(h, skill, { body: "body 21", references: [shared] });
    const versions = h.service.versions(skill.skillId)!;
    expect(versions).toHaveLength(21);
    expect(versions.filter((item) => item.contentPruned).map((item) => item.version)).toEqual([1]);
    expect(h.service.pinnedVersion(skill.skillId, 1)).toBeNull();
    // v1 独有的正文 blob 回收了；共享的参考文件 blob 还在，当前版本照常可读
    expect(h.sql(`SELECT 1 FROM skill_blobs WHERE text = 'v1 body'`)).toHaveLength(0);
    expect(h.sql(`SELECT 1 FROM skill_blobs WHERE text = ?`, shared.content)).toHaveLength(1);
    expect(h.service.get(skill.skillId)!.references).toEqual([shared]);
  });

  it("保护集永不被裁：最近一个可信版本落在 20 版之外也留，当前版本恒在", async () => {
    const h = harness();
    let skill = await create(h);
    for (let version = 2; version <= 20; version += 1) {
      skill = await edit(h, skill, { body: `body ${String(version)}` });
      taint(h, skill.skillId, version);
    }
    // 只能经恢复写出不可信版本（复制目标的污染来源）：v21 = v19、v22 = v18
    let result = h.service.restore(skill.skillId, { version: 19, baseVersion: 20 });
    expect(result.ok).toBe(true);
    result = h.service.restore(skill.skillId, { version: 18, baseVersion: 21 });
    expect(result.ok).toBe(true);

    const versions = h.service.versions(skill.skillId)!;
    const pruned = versions.filter((item) => item.contentPruned).map((item) => item.version);
    expect(pruned).toEqual([2]);
    expect(h.service.pinnedVersion(skill.skillId, 1)?.body).toBe("v1 body");
    expect(h.service.get(skill.skillId)!.currentVersion).toBe(22);
  });
});

describe("配额（§3.2）", () => {
  it("数量超额：整笔回滚，返回 skill_quota_exceeded 带四项", async () => {
    const h = harness();
    for (let index = 0; index < SKILL_COUNT_LIMIT; index += 1) {
      await create(h, { name: `skill-${String(index)}` });
    }
    const blobsBefore = h.sql(`SELECT hash FROM skill_blobs`).length;
    const result = await h.service.create({ ...DRAFT, name: "one-too-many", body: "new text" });
    expect(result).toEqual({
      ok: false,
      error: "skill_quota_exceeded",
      quota: { kind: "count", limit: SKILL_COUNT_LIMIT, used: SKILL_COUNT_LIMIT, needed: 1 },
    });
    expect(h.service.snapshot().usage.count).toBe(SKILL_COUNT_LIMIT);
    expect(h.sql(`SELECT hash FROM skill_blobs`)).toHaveLength(blobsBefore);
  });

  it("当前内容超额：拒写带四项；超额状态下改小与停用仍成功", async () => {
    const h = harness();
    const big = (index: number): Partial<SkillCreateRequest> => ({
      name: `big-${String(index)}`,
      body: `${String(index)}`.padEnd(16_000, "b"),
      references: [1, 2, 3, 4].map((file) => ({
        path: `references/part-${String(file)}.md`,
        content: `${String(index)}-${String(file)}`.padEnd(46_000, "r"),
      })),
    });
    const skills: SkillDetail[] = [];
    for (let index = 0; index < 25; index += 1) skills.push(await create(h, big(index)));
    expect(h.service.snapshot().usage).toEqual({
      count: 25,
      countLimit: SKILL_COUNT_LIMIT,
      contentChars: SKILL_CONTENT_CHARS_LIMIT,
      contentCharsLimit: SKILL_CONTENT_CHARS_LIMIT,
    });

    const rejected = await h.service.create({ ...DRAFT, name: "extra", body: "12345" });
    expect(rejected).toEqual({
      ok: false,
      error: "skill_quota_exceeded",
      quota: {
        kind: "content_chars",
        limit: SKILL_CONTENT_CHARS_LIMIT,
        used: SKILL_CONTENT_CHARS_LIMIT,
        needed: 5,
      },
    });
    expect(h.service.snapshot().usage.count).toBe(25);

    const first = skills[0]!;
    // 超额状态（调低配额 / 存量超线同形）：改小、停用永远允许
    h.sql(
      `UPDATE skill_versions SET content_chars = content_chars + 10 WHERE skill_id = ? AND version = 1`,
      first.skillId,
    );
    const shrink = await edit(h, first, { ...big(0), body: "short now", references: [] });
    expect(shrink.currentVersion).toBe(2);
    const second = skills[1]!;
    await expect(h.service.setState(second.skillId, { enabled: false })).resolves.toMatchObject({
      enabled: false,
    });
  });

  it("物理存储超限：同一事务全库从旧到新裁非保护版本，直到回到线内", async () => {
    const h = harness({ storageBytesLimit: 3_000 });
    const body = (tag: string) => tag.padEnd(500, ".");
    let a = await create(h, { name: "alpha", body: body("a1") });
    let b = await create(h, { name: "beta", body: body("b1") });
    a = await edit(h, a, { body: body("a2") });
    b = await edit(h, b, { body: body("b2") });
    // 4 份 × 500 字节；当前版本与最近可信版本是同一份 → 各 skill 只有当前版本受保护
    a = await edit(h, a, { body: body("a3") });
    a = await edit(h, a, { body: body("a4") });
    // 第 6 份写入后 3000 字节到线：再写一份超线，最旧的 a1 先被裁
    b = await edit(h, b, { body: body("b3") });
    expect(h.service.versions(a.skillId)!.find((item) => item.version === 1)!.contentPruned).toBe(
      true,
    );
    expect(h.service.versions(b.skillId)!.some((item) => item.contentPruned)).toBe(false);
    const bytes = h.sql<{ total: number }>(`SELECT SUM(bytes) AS total FROM skill_blobs`)[0]!.total;
    expect(bytes).toBeLessThanOrEqual(3_000);
  });

  it("物理存储裁完仍超且本次写入变大：整体回滚（含已做的裁剪），返回 storage_bytes", async () => {
    const h = harness({ storageBytesLimit: 1_200 });
    let a = await create(h, { name: "alpha", body: "a".repeat(500) });
    a = await edit(h, a, { body: "b".repeat(500) });
    const before = h.service.versions(a.skillId)!;

    const result = await h.service.create({ ...DRAFT, name: "gamma", body: "c".repeat(800) });
    expect(result).toMatchObject({
      ok: false,
      error: "skill_quota_exceeded",
      quota: { kind: "storage_bytes", limit: 1_200, used: 1_000 },
    });
    expect(h.service.versions(a.skillId)).toEqual(before);
    expect(h.service.snapshot().skills).toHaveLength(1);
  });
});
