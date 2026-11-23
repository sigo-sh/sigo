import { describe, expect, it } from "vitest";

import { createNodeSqliteOwnerStorage } from "./__fixtures__/nodeSqliteOwnerStorage";
import {
  hasLegacySchemaMigrations,
  migrateNamespaces,
  namespaceVersion,
  resetLegacyStorage,
  SchemaMigrationError,
  type MigrationSet,
  type SchemaMigration,
} from "./migrate";

const NOW = () => new Date("2026-11-19T00:00:00.000Z");

function step(version: number, ...statements: string[]): SchemaMigration {
  return {
    version,
    up(sql) {
      for (const statement of statements) sql.exec(statement);
    },
  };
}

const ALPHA: MigrationSet = {
  namespace: "alpha",
  tablePrefix: "alpha_",
  migrations: [
    step(1, "CREATE TABLE alpha_items (id TEXT PRIMARY KEY)"),
    step(
      2,
      "ALTER TABLE alpha_items ADD COLUMN label TEXT",
      "CREATE INDEX alpha_items_label ON alpha_items(label)",
    ),
  ],
};

const BETA: MigrationSet = {
  namespace: "beta",
  tablePrefix: "beta_",
  migrations: [
    step(
      1,
      "CREATE TABLE beta_links (id TEXT PRIMARY KEY, item_id TEXT REFERENCES alpha_items(id))",
    ),
  ],
};

function tables(storage: ReturnType<typeof createNodeSqliteOwnerStorage>): string[] {
  return storage.sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .toArray()
    .map((row) => row.name);
}

function ledger(storage: ReturnType<typeof createNodeSqliteOwnerStorage>) {
  return storage.sql
    .exec("SELECT namespace, version, applied_at FROM schema_migrations ORDER BY rowid")
    .toArray();
}

describe("migrateNamespaces", () => {
  it("多集按组合根给的顺序逐集迁，各集版本独立记账", () => {
    const storage = createNodeSqliteOwnerStorage();

    const results = migrateNamespaces(storage, [ALPHA, BETA], NOW);

    expect(results).toEqual([
      { namespace: "alpha", from: 0, to: 2, applied: [1, 2] },
      { namespace: "beta", from: 0, to: 1, applied: [1] },
    ]);
    expect(ledger(storage)).toEqual([
      { namespace: "alpha", version: 1, applied_at: "2026-11-19T00:00:00.000Z" },
      { namespace: "alpha", version: 2, applied_at: "2026-11-19T00:00:00.000Z" },
      { namespace: "beta", version: 1, applied_at: "2026-11-19T00:00:00.000Z" },
    ]);
    expect(tables(storage)).toEqual(["alpha_items", "beta_links", "schema_migrations"]);
    expect(namespaceVersion(storage, "alpha")).toBe(2);
    expect(namespaceVersion(storage, "beta")).toBe(1);
  });

  it("重跑只补新版本；新加的集从 v1 起跑、不影响已迁的集", () => {
    const storage = createNodeSqliteOwnerStorage();
    migrateNamespaces(storage, [{ ...ALPHA, migrations: ALPHA.migrations.slice(0, 1) }], NOW);

    const results = migrateNamespaces(storage, [ALPHA, BETA], NOW);

    expect(results).toEqual([
      { namespace: "alpha", from: 1, to: 2, applied: [2] },
      { namespace: "beta", from: 0, to: 1, applied: [1] },
    ]);
    expect(migrateNamespaces(storage, [ALPHA, BETA], NOW).flatMap((r) => r.applied)).toEqual([]);
  });

  it("库比代码新（Worker 回滚）不拒绝服务，to 保持库里的版本", () => {
    const storage = createNodeSqliteOwnerStorage();
    migrateNamespaces(storage, [ALPHA], NOW);

    expect(
      migrateNamespaces(storage, [{ ...ALPHA, migrations: ALPHA.migrations.slice(0, 1) }], NOW),
    ).toEqual([{ namespace: "alpha", from: 2, to: 2, applied: [] }]);
  });

  it.each([
    ["跳号", [step(1, "CREATE TABLE alpha_a (x)"), step(3, "CREATE TABLE alpha_b (x)")], 3],
    ["重号", [step(1, "CREATE TABLE alpha_a (x)"), step(1, "CREATE TABLE alpha_b (x)")], 1],
    ["不从 1 起", [step(2, "CREATE TABLE alpha_a (x)")], 2],
  ])("同集%s即抛，一句都不执行", (_label, migrations, version) => {
    const storage = createNodeSqliteOwnerStorage();

    const run = () =>
      migrateNamespaces(storage, [{ namespace: "alpha", tablePrefix: "alpha_", migrations }], NOW);

    expect(run).toThrow(SchemaMigrationError);
    expect(run).toThrow(`alpha v${version}`);
    expect(tables(storage)).toEqual([]);
  });

  it("命名空间重复即抛", () => {
    expect(() => migrateNamespaces(createNodeSqliteOwnerStorage(), [ALPHA, ALPHA], NOW)).toThrow(
      "duplicate migration namespace",
    );
  });

  it.each([
    ["表", "CREATE TABLE beta_x (id TEXT)", "beta_x"],
    ["索引", "CREATE UNIQUE INDEX IF NOT EXISTS items_x ON alpha_items(id)", "items_x"],
    ["虚表", "CREATE VIRTUAL TABLE fts USING fts5(body)", "fts"],
    ["触发器", "CREATE TRIGGER t AFTER DELETE ON alpha_items BEGIN SELECT 1; END", "t"],
    ["带引号的表", 'create table "other" (id TEXT)', "other"],
  ])("越前缀建%s即抛，一句都不执行", (_label, statement, name) => {
    const storage = createNodeSqliteOwnerStorage();
    const set: MigrationSet = {
      ...ALPHA,
      migrations: [...ALPHA.migrations, step(3, statement)],
    };

    const run = () => migrateNamespaces(storage, [set], NOW);

    expect(run).toThrow(`alpha v3 failed: creates "${name}" outside table prefix "alpha_"`);
    expect(tables(storage)).toEqual([]);
  });

  it("单版失败：该版整体回滚、抛带命名空间与版本的错，之前的版本保留", () => {
    const storage = createNodeSqliteOwnerStorage();
    const set: MigrationSet = {
      ...ALPHA,
      migrations: [
        ...ALPHA.migrations,
        step(3, "CREATE TABLE alpha_half (id TEXT)", "INSERT INTO alpha_missing VALUES (1)"),
      ],
    };

    let caught: unknown;
    try {
      migrateNamespaces(storage, [set, BETA], NOW);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SchemaMigrationError);
    expect(caught).toMatchObject({ namespace: "alpha", version: 3 });
    expect((caught as Error).message).toContain("alpha_missing");
    expect(tables(storage)).toEqual(["alpha_items", "schema_migrations"]);
    expect(namespaceVersion(storage, "alpha")).toBe(2);
    expect(namespaceVersion(storage, "beta")).toBe(0);
  });
});

describe("迁移的边角", () => {
  it("迁移里先读行再写（数据迁移）：装配期录制不碰真库，真跑时读到实际数据", () => {
    const storage = createNodeSqliteOwnerStorage();
    migrateNamespaces(storage, [ALPHA], NOW);
    storage.sql.exec("INSERT INTO alpha_items (id) VALUES ('a'), ('b')");
    const backfill: MigrationSet = {
      ...ALPHA,
      migrations: [
        ...ALPHA.migrations,
        {
          version: 3,
          up(sql) {
            const { n } = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM alpha_items").one();
            for (const row of sql.exec<{ id: string }>("SELECT id FROM alpha_items").toArray()) {
              sql.exec("UPDATE alpha_items SET label = ? WHERE id = ?", `${row.id}/${n}`, row.id);
            }
          },
        },
      ],
    };

    migrateNamespaces(storage, [backfill], NOW);

    expect(storage.sql.exec("SELECT id, label FROM alpha_items ORDER BY id").toArray()).toEqual([
      { id: "a", label: "a/2" },
      { id: "b", label: "b/2" },
    ]);
  });

  it("up 抛的不是 Error 也包成 SchemaMigrationError", () => {
    const set: MigrationSet = {
      namespace: "alpha",
      tablePrefix: "alpha_",
      migrations: [
        {
          version: 1,
          up(sql) {
            if (sql.exec("SELECT 1 AS one").toArray().length) throw "boom";
          },
        },
      ],
    };

    expect(() => migrateNamespaces(createNodeSqliteOwnerStorage(), [set], NOW)).toThrow(
      "schema migration alpha v1 failed: boom",
    );
  });
});

describe("旧版 schema_migrations", () => {
  function legacyStorage() {
    const storage = createNodeSqliteOwnerStorage();
    storage.sql.exec(
      "CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
    );
    storage.sql.exec("INSERT INTO schema_migrations VALUES (81, 'x')");
    storage.sql.exec("CREATE TABLE bots (bot_id TEXT PRIMARY KEY)");
    storage.sql.exec("CREATE VIRTUAL TABLE bot_thread_fts USING fts5(body)");
    storage.sql.exec("CREATE TABLE cf_agents_state (id TEXT PRIMARY KEY)");
    return storage;
  }

  it("检测到无 namespace 列的旧表即整库清空，之后从头迁", async () => {
    const storage = legacyStorage();
    expect(hasLegacySchemaMigrations(storage)).toBe(true);

    expect(await resetLegacyStorage(storage)).toBe(true);

    expect(tables(storage)).toEqual([]);
    expect(migrateNamespaces(storage, [ALPHA], NOW)).toEqual([
      { namespace: "alpha", from: 0, to: 2, applied: [1, 2] },
    ]);
    expect(hasLegacySchemaMigrations(storage)).toBe(false);
  });

  it("新版库与空库不清", async () => {
    const empty = createNodeSqliteOwnerStorage();
    expect(await resetLegacyStorage(empty)).toBe(false);

    const current = createNodeSqliteOwnerStorage();
    migrateNamespaces(current, [ALPHA], NOW);
    expect(await resetLegacyStorage(current)).toBe(false);
    expect(tables(current)).toEqual(["alpha_items", "schema_migrations"]);
  });

  it("没先重置就迁：直接抛，不在旧表上写", () => {
    const storage = legacyStorage();

    expect(() => migrateNamespaces(storage, [ALPHA], NOW)).toThrow("call resetLegacyStorage first");
    expect(tables(storage)).not.toContain("alpha_items");
  });
});
