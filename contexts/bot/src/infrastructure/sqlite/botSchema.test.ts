import { describe, expect, it } from "vitest";

import { migrateNamespaces } from "@sigla/do-sqlite";
import { createNodeSqliteOwnerStorage } from "@sigla/do-sqlite/testing";

import { openTestOwnerDatabase } from "./__fixtures__/ownerDb";
import { BOT_MIGRATIONS, OWNER_OUTBOX_MIGRATIONS } from "./migrationSets";

// bot 命名空间 v1 = 原 v1–v91 终态压成一版（SIG-137）。压版时已逐表比对过列 / 外键 / 索引 / 触发器 / 种子与旧终态一致；
// 这里守住压版后的形状：前缀纪律、对象数、种子行、版本账。SIG-92 又把后来的 v2–v9 压回 v1：交易 / 云电脑 / 模型 / Skill / 连接的表已搬去各自命名空间，v1 里不再建。
// SIG-250 追加 v2：回复引用（bot_thread_replies）与表情回应（bot_thread_reactions）；SIG-256 追加 v3：编辑 / 撤回覆写（bot_thread_overrides）。

const NOW = () => new Date("2026-11-19T00:00:00.000Z");

function objects(storage: ReturnType<typeof createNodeSqliteOwnerStorage>) {
  return storage.sql
    .exec<{
      type: string;
      name: string;
    }>("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name")
    .toArray();
}

describe("所有者 DO 的 schema（outbox + bot 两个命名空间）", () => {
  it("空库跑到最新：outbox 记 v1、bot 记 v3，除 outbox 与版本账外的表 / 索引 / 触发器全部 bot_ 前缀", () => {
    const storage = createNodeSqliteOwnerStorage();

    expect(migrateNamespaces(storage, [OWNER_OUTBOX_MIGRATIONS, BOT_MIGRATIONS], NOW)).toEqual([
      { namespace: "outbox", from: 0, to: 1, applied: [1] },
      { namespace: "bot", from: 0, to: 3, applied: [1, 2, 3] },
    ]);
    expect(
      storage.sql.exec("SELECT namespace, version FROM schema_migrations ORDER BY rowid").toArray(),
    ).toEqual([
      { namespace: "outbox", version: 1 },
      { namespace: "bot", version: 1 },
      { namespace: "bot", version: 2 },
      { namespace: "bot", version: 3 },
    ]);

    const all = objects(storage);
    const foreign = all.filter(
      (object) =>
        !object.name.startsWith("bot_") &&
        !object.name.startsWith("outbox") &&
        object.name !== "schema_migrations",
    );
    expect(foreign).toEqual([]);
    const bot = all.filter((object) => object.name.startsWith("bot_"));
    const count = (type: string) => bot.filter((object) => object.type === type).length;
    // 39 张表（净）；v1 是 SIG-92 把 v2–v9 压回后的终态（冷归档表 + 审批投影列与未终结投影索引在内，交易 / 云电脑 / 模型 / Skill / 连接 / Routine 的表已搬走）+ FTS5 的 4 张影子表，
    // v2 加回复引用与表情回应两张；v3 加编辑 / 撤回覆写一张；27 个显式索引（自动索引名是 sqlite_autoindex_*，不计；新表都是 WITHOUT ROWID、主键自带排序）；1 个触发器
    expect({ table: count("table"), index: count("index"), trigger: count("trigger") }).toEqual({
      table: 39,
      index: 27,
      trigger: 1,
    });
  });

  it("v2 的两张表只建在 bot_ 前缀下：回复引用带作者 / 摘录 / nonce，表情一人一种一行", () => {
    const storage = createNodeSqliteOwnerStorage();
    openTestOwnerDatabase(storage, { now: NOW });
    expect(
      storage.sql
        .exec<{ name: string }>(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('bot_thread_replies', 'bot_thread_reactions') ORDER BY name",
        )
        .toArray(),
    ).toEqual([{ name: "bot_thread_reactions" }, { name: "bot_thread_replies" }]);
    expect(
      storage.sql
        .exec<{ sql: string }>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bot_thread_replies'",
        )
        .one().sql,
    ).toContain("CHECK (author IN ('bot','human'))");
    expect(
      storage.sql
        .exec<{ sql: string }>(
          "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bot_thread_reactions'",
        )
        .one().sql,
    ).toContain("PRIMARY KEY (bot_id, message_id, emoji)");
  });

  it("v3 的覆写表只建在 bot_ 前缀下：一条消息一行，撤回后正文为空、墓碑不可编辑", () => {
    const storage = createNodeSqliteOwnerStorage();
    openTestOwnerDatabase(storage, { now: NOW });
    const sql = storage.sql
      .exec<{ sql: string }>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'bot_thread_overrides'",
      )
      .one().sql;
    expect(sql).toContain("PRIMARY KEY (bot_id, message_id)");
    expect(sql).toContain("CHECK (removed_at IS NULL OR body IS NULL)");
    expect(sql).toContain("CHECK (edited_at IS NOT NULL OR removed_at IS NOT NULL)");
  });

  it("种子行：内置 HL 连接", () => {
    const storage = createNodeSqliteOwnerStorage();
    openTestOwnerDatabase(storage, { now: NOW });

    expect(
      storage.sql
        .exec("SELECT connection_id, connector_id, alias, status FROM conn_connections")
        .toArray(),
    ).toEqual([{ connection_id: "hl", connector_id: "hl", alias: "hl", status: "active" }]);
  });

  it("再开库幂等：不重跑迁移、种子不重复", () => {
    const storage = createNodeSqliteOwnerStorage();
    openTestOwnerDatabase(storage, { now: NOW });

    expect(migrateNamespaces(storage, [OWNER_OUTBOX_MIGRATIONS, BOT_MIGRATIONS], NOW)).toEqual([
      { namespace: "outbox", from: 1, to: 1, applied: [] },
      { namespace: "bot", from: 3, to: 3, applied: [] },
    ]);
    openTestOwnerDatabase(storage, { now: NOW });
    expect(
      storage.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM conn_connections").one().n,
    ).toBe(1);
  });
});
