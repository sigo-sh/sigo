import { describe, expect, it } from "vitest";

import { migrateNamespaces } from "@sigla/do-sqlite";
import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { seedBot, setup } from "./__fixtures__/skillsDbHarness";
import { SKILLS_MIGRATIONS } from "./migrationSets";

const NOW = () => new Date("2026-11-20T00:00:00.000Z");

// skills 命名空间 v1（SIG-142）：由 bot 的 `bot_skill*` 七张表迁来，表名前缀 `skill_`，外加库级设置表。这里守形状：前缀纪律、对象数、版本账；
// 以及跨命名空间后由应用层承担的「删 bot 联动」。
describe("skills 的 schema（skills 命名空间）", () => {
  it("空库跑到最新：v1，表 / 索引全部 skill_ 前缀", () => {
    const storage = createNodeSqliteOwnerStorage();

    expect(migrateNamespaces(storage, [SKILLS_MIGRATIONS], NOW)).toEqual([
      { namespace: "skills", from: 0, to: 1, applied: [1] },
    ]);
    const objects = storage.sql
      .exec<{
        type: string;
        name: string;
      }>(
        "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations' ORDER BY name",
      )
      .toArray();
    expect(objects.filter((object) => !object.name.startsWith("skill_"))).toEqual([]);
    expect(
      objects.filter((object) => object.type === "table").map((object) => object.name),
    ).toEqual([
      "skill_blobs",
      "skill_bot_scopes",
      "skill_entries",
      "skill_official_preinstalls",
      "skill_settings",
      "skill_thread_refs",
      "skill_version_files",
      "skill_versions",
    ]);
  });

  it("再迁幂等：不重跑", () => {
    const storage = createNodeSqliteOwnerStorage();
    migrateNamespaces(storage, [SKILLS_MIGRATIONS], NOW);
    expect(migrateNamespaces(storage, [SKILLS_MIGRATIONS], NOW)).toEqual([
      { namespace: "skills", from: 1, to: 1, applied: [] },
    ]);
  });
});

describe("库级设置与删 bot 联动", () => {
  it("「允许 bot 写 skill」：没有设置行时缺省开；关了再开是同一行 upsert", () => {
    const { repos } = setup();
    expect(repos.skills.botWritesEnabled()).toBe(true);
    repos.skills.setBotWritesEnabled(false);
    expect(repos.skills.botWritesEnabled()).toBe(false);
    repos.skills.setBotWritesEnabled(true);
    expect(repos.skills.botWritesEnabled()).toBe(true);
  });

  it("removeBotFromScopes 同事务清该 bot 的可见范围与线程副本索引（原先靠外键级联）", () => {
    const { repos, storage, host } = setup();
    const bot = seedBot(host);
    storage.sql.exec(
      `INSERT INTO skill_thread_refs (skill_id, bot_id, message_id, kind) VALUES ('s1', ?, 'm1', 'read')`,
      bot.botId,
    );
    repos.skills.removeBotFromScopes(bot.botId);
    expect(storage.sql.exec(`SELECT * FROM skill_thread_refs`).toArray()).toEqual([]);
  });
});
