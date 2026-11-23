// Skill 硬删与版本 actor 的删除联动（SIGLA-2485，ADR-0307 §3.3 / §7.5）：真实 schema + 真实 repository，只把 DO 的 SqlStorage 换成
// node:sqlite 替身。线程副本的原地替换在 Worker 侧（`apps/bot` 的集成测试），这里验库表、审计与待清索引。
import { describe, expect, it } from "vitest";

import {
  SKILL_CONTENT_CHARS_LIMIT,
  type SkillCreateRequest,
  type SkillDetail,
} from "../../domain/skills/skillProtocol";
import { seedBot, setup } from "../../infrastructure/sqlite/__fixtures__/skillsDbHarness";
import { SkillRepository } from "../../infrastructure/sqlite/repositories/skills/SkillRepository";
import { SkillService } from "./SkillService";

const DRAFT: SkillCreateRequest = {
  name: "morning-note",
  title: "Morning Brief",
  description: "Write the morning brief.",
  body: "SECRET-BODY v1",
  references: [],
  requiredConnections: [],
};

function harness() {
  const { storage, now, host } = setup();
  let seq = 0;
  const repo = new SkillRepository(
    {
      storage,
      now,
      newId: () => `skill-${String((seq += 1)).padStart(3, "0")}`,
    },
    { host },
  );
  const service = new SkillService({
    skills: () => repo,
    grants: () => ({}),
    isOfficialConnector: () => true,
    stateEvents: () => [],
  });
  const sql = <T extends Record<string, unknown>>(query: string, ...args: (string | number)[]) =>
    storage.sql.exec<T & Record<string, never>>(query, ...args).toArray() as unknown as T[];
  return { service, repo, host, sql };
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

const rowsOf = (h: Harness, table: string, skillId: string) =>
  h.sql(`SELECT * FROM ${table} WHERE skill_id = ?`, skillId);

describe("硬删（ADR-0307 §3.3）", () => {
  it("同一事务删条目、全部版本元数据、清单、无引用 blob、可见范围行；共享 blob 留给别的 skill", async () => {
    const h = harness();
    const bot = seedBot(h.host);
    const shared = { path: "references/shared.md", content: "SHARED" };
    let gone = await create(h, { references: [shared] });
    gone = await edit(h, gone, { body: "SECRET-BODY v2", references: [shared] });
    await h.service.setState(gone.skillId, { scope: { mode: "bots", botIds: [bot.botId] } });
    const kept = await create(h, { name: "risk-scan", body: "KEEP", references: [shared] });

    expect(h.service.hardDelete(gone.skillId)).toEqual({ skillId: gone.skillId, versions: 2 });

    expect(h.service.get(gone.skillId)).toBeNull();
    for (const table of [
      "skill_entries",
      "skill_versions",
      "skill_version_files",
      "skill_bot_scopes",
    ]) {
      expect(rowsOf(h, table, gone.skillId)).toEqual([]);
    }
    const texts = h.sql<{ text: string }>(`SELECT text FROM skill_blobs`).map((row) => row.text);
    expect(texts).not.toContain("SECRET-BODY v1");
    expect(texts).not.toContain("SECRET-BODY v2");
    expect(texts).toContain("SHARED");
    expect(h.service.get(kept.skillId)?.references).toEqual([shared]);
  });

  it("写所有者级审计：skillId、版本数、最后版本 hash、actor；不含 name 与正文", async () => {
    const h = harness();
    let skill = await create(h);
    skill = await edit(h, skill, { body: "SECRET-BODY v2" });
    const [last] = h.sql<{ content_hash: string }>(
      `SELECT content_hash FROM skill_versions WHERE skill_id = ? AND version = 2`,
      skill.skillId,
    );

    h.service.hardDelete(skill.skillId);

    const audits = h.sql<{ stage: string; detail_json: string }>(
      `SELECT stage, detail_json FROM host_audit_events WHERE stage = 'skill_deleted'`,
    );
    expect(audits).toHaveLength(1);
    expect(JSON.parse(audits[0]!.detail_json)).toEqual({
      skillId: skill.skillId,
      versions: 2,
      lastContentHash: last!.content_hash,
      actor: "owner",
    });
    expect(audits[0]!.detail_json).not.toContain("morning-note");
    expect(audits[0]!.detail_json).not.toContain("Morning Brief");
    expect(audits[0]!.detail_json).not.toContain("SECRET-BODY");
  });

  it("线程副本索引留到线程清完：硬删后列为待清，清完删行；别的 skill 的索引不动", async () => {
    const h = harness();
    const bot = seedBot(h.host);
    const gone = await create(h);
    const kept = await create(h, { name: "risk-scan" });
    h.repo.addThreadRefs([
      { skillId: gone.skillId, botId: bot.botId, messageId: "m1", kind: "read" },
      { skillId: gone.skillId, botId: bot.botId, messageId: "m2", kind: "mention" },
      { skillId: kept.skillId, botId: bot.botId, messageId: "m1", kind: "read" },
    ]);
    expect(h.repo.removedThreadRefs(10)).toEqual([]);

    h.service.hardDelete(gone.skillId);

    const pending = h.repo.removedThreadRefs(10);
    expect(pending).toEqual([
      { skillId: gone.skillId, botId: bot.botId, messageId: "m1", kind: "read" },
      { skillId: gone.skillId, botId: bot.botId, messageId: "m2", kind: "mention" },
    ]);
    h.repo.forgetThreadRefs(pending);
    expect(h.repo.removedThreadRefs(10)).toEqual([]);
    expect(h.sql(`SELECT skill_id FROM skill_thread_refs`)).toEqual([{ skill_id: kept.skillId }]);
  });

  it("不存在 → null，什么都不写", () => {
    const h = harness();
    expect(h.service.hardDelete("nope")).toBeNull();
    expect(h.sql(`SELECT * FROM host_audit_events`)).toEqual([]);
  });

  it("库超额状态下删除仍成功（SIGLA-2484 遗留）", async () => {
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
    // 推到超线（调低配额 / 存量超线同形）
    h.sql(
      `UPDATE skill_versions SET content_chars = content_chars + 10 WHERE skill_id = ?`,
      skills[0]!.skillId,
    );
    expect(h.service.snapshot().usage.contentChars).toBeGreaterThan(SKILL_CONTENT_CHARS_LIMIT);

    expect(h.service.hardDelete(skills[1]!.skillId)).toMatchObject({ versions: 1 });
    expect(h.service.snapshot().usage.count).toBe(24);
  });
});

describe("版本 actor 的删除联动（ADR-0307 §3.3）", () => {
  /** 模拟 bot 写的版本（bot 自写票之前没有别的通道）。 */
  function asBotVersion(h: Harness, skillId: string, bot: { botId: string; sessionName: string }) {
    h.sql(
      `UPDATE skill_versions SET origin = 'bot_write', actor_kind = 'bot', actor_bot_id = ?, actor_bot_name = 'Scout',
         actor_run_id = 'run-1', actor_thread_id = ? WHERE skill_id = ? AND version = 1`,
      bot.botId,
      bot.sessionName,
      skillId,
    );
  }

  it("bot 与线程都在：显示 bot 名快照，不标已删除的对话", async () => {
    const h = harness();
    const bot = seedBot(h.host);
    const skill = await create(h);
    asBotVersion(h, skill.skillId, bot);
    expect(h.service.versions(skill.skillId)?.[0]?.actor).toEqual({
      kind: "bot",
      botId: bot.botId,
      botName: "Scout",
      conversationDeleted: false,
    });
  });

  it("删 bot（线程随之删）后：仍显示 bot 名快照，标「来自已删除的对话」", async () => {
    const h = harness();
    const bot = seedBot(h.host);
    const skill = await create(h);
    asBotVersion(h, skill.skillId, bot);
    h.host.deleteBot(bot.botId);
    expect(h.service.versions(skill.skillId)?.[0]?.actor).toEqual({
      kind: "bot",
      botId: bot.botId,
      botName: "Scout",
      conversationDeleted: true,
    });
  });

  it("bot 还在但写它的线程已不在：标「来自已删除的对话」", async () => {
    const h = harness();
    const bot = seedBot(h.host);
    const skill = await create(h);
    asBotVersion(h, skill.skillId, { botId: bot.botId, sessionName: "an-old-thread" });
    expect(h.service.versions(skill.skillId)?.[0]?.actor).toMatchObject({
      botName: "Scout",
      conversationDeleted: true,
    });
  });
});
