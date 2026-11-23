// 旧版单序列 schema 的所有者库在真 DO SQLite 上（workerd）整库清空后从头迁（SIG-137，ADR-0327 §4）。node-sqlite 替身测不出
// `deleteAll()` 对 SQL 表 / FTS5 虚表 / KV 的真实清理面——这里在一个 SQLite 后端的 DO（身份索引 DO 的存储当裸 SQLite 用，它的
// 构造不碰 SQL）上，造一份 v81 形状的旧库，走 `BotOwner` 构造同一序列：resetLegacyStorage → migrateNamespaces → 开库。
// TODO(SIG-93 testnet 验收 + mainnet 首发都跑过后删)：随旧库重置分支一起删。
import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { hasLegacySchemaMigrations, migrateNamespaces, resetLegacyStorage } from "@sigla/do-sqlite";

import { OWNER_MIGRATION_SETS } from "./owner/migrationSets";
import { assembleOwnerStores } from "./owner/ownerStores";

const NOW = () => new Date("2026-11-19T00:00:00.000Z");

/** 一个全新的 SQLite DO 实例的存储。 */
function freshStorage<T>(run: (storage: DurableObjectStorage) => T | Promise<T>): Promise<T> {
  const stub = env.TELEGRAM_IDENTITY.getByName(`legacy-reset:${crypto.randomUUID()}`);
  return runInDurableObject(stub, (_instance, state) => run(state.storage));
}

function tableNames(storage: DurableObjectStorage): string[] {
  return storage.sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name",
    )
    .toArray()
    .map((row) => row.name);
}

/** v81 形状的旧库：单序列版本账、无前缀的业务表、FTS5 虚表、Think 的会话表、一个 KV 值。 */
async function seedLegacy(storage: DurableObjectStorage): Promise<void> {
  storage.sql.exec(
    "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  for (let version = 1; version <= 81; version += 1) {
    storage.sql.exec("INSERT INTO schema_migrations VALUES (?, 'x')", version);
  }
  storage.sql.exec("CREATE TABLE bots (bot_id TEXT PRIMARY KEY, name TEXT NOT NULL)");
  storage.sql.exec("INSERT INTO bots VALUES ('b-old', 'Old')");
  storage.sql.exec(
    "CREATE TABLE runs (run_id TEXT PRIMARY KEY, bot_id TEXT NOT NULL REFERENCES bots(bot_id) ON DELETE CASCADE)",
  );
  storage.sql.exec("INSERT INTO runs VALUES ('r-old', 'b-old')");
  storage.sql.exec(
    "CREATE VIRTUAL TABLE bot_thread_fts USING fts5(body, content = '', contentless_delete = 1)",
  );
  storage.sql.exec("CREATE TABLE cf_agents_session_messages (id TEXT PRIMARY KEY)");
  await storage.put("legacy-kv", 1);
}

describe("所有者库旧版 schema 重置（owner_storage_reset_legacy_schema）", () => {
  it("旧库：整库清空（表 / 虚表 / Think 表 / KV），再从头迁到 outbox + bot + execution_target / model_access / skills / connectors / routines 命名空间（bot 到 v3；trade_execution 随 SIG-88 搬出所有者 DO），能开库建 bot", async () => {
    await freshStorage(async (storage) => {
      await seedLegacy(storage);
      expect(hasLegacySchemaMigrations(storage)).toBe(true);

      expect(await resetLegacyStorage(storage)).toBe(true);
      expect(tableNames(storage)).toEqual([]);
      expect(await storage.get("legacy-kv")).toBeUndefined();

      expect(migrateNamespaces(storage, OWNER_MIGRATION_SETS, NOW)).toEqual([
        { namespace: "outbox", from: 0, to: 1, applied: [1] },
        { namespace: "bot", from: 0, to: 3, applied: [1, 2, 3] },
        { namespace: "execution_target", from: 0, to: 1, applied: [1] },
        { namespace: "model_access", from: 0, to: 1, applied: [1] },
        { namespace: "skills", from: 0, to: 1, applied: [1] },
        { namespace: "connectors", from: 0, to: 1, applied: [1] },
        { namespace: "routines", from: 0, to: 2, applied: [1, 2] },
      ]);
      const tables = tableNames(storage);
      expect(tables).toContain("bot_bots");
      expect(tables).not.toContain("te_venue_executions");
      expect(tables).not.toContain("bots");
      expect(tables).not.toContain("cf_agents_session_messages");

      const db = assembleOwnerStores(storage, { now: NOW });
      const bot = db.bots.create({
        name: "Scout",
        instructions: "",
        avatar: { shape: "bull", color: "violet" },
        templateKey: null,
        templateVersion: null,
      });
      expect(db.bots.list().map((row) => row.botId)).toEqual([bot.botId]);
    });
  });

  it("已是新版的库与空库：不清、迁移幂等", async () => {
    await freshStorage(async (storage) => {
      expect(await resetLegacyStorage(storage)).toBe(false);
      migrateNamespaces(storage, OWNER_MIGRATION_SETS, NOW);
      storage.sql.exec(
        "INSERT INTO bot_owner (id, user_id, master_address, status_changed_at, created_at) VALUES (1, 'u', '0x0', 'x', 'x')",
      );

      expect(await resetLegacyStorage(storage)).toBe(false);
      expect(
        migrateNamespaces(storage, OWNER_MIGRATION_SETS, NOW).flatMap((set) => set.applied),
      ).toEqual([]);
      expect(storage.sql.exec("SELECT user_id FROM bot_owner").toArray()).toEqual([
        { user_id: "u" },
      ]);
    });
  });
});
