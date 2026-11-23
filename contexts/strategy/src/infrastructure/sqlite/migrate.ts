import type { SchemaMigration } from "./migrations";
import type { StrategyStorage } from "./sqlStorage";

// 迁移 runner：apps/strategy 的 StrategyOwner 在构造函数里同步调用——构造跑完前 DO 不接请求，迁移是同步的，不需要
// `ctx.blockConcurrencyWhile`。
// 每个待跑版本在独立的 `transactionSync` 里执行 `up` + 写版本行，失败即整体回滚并抛错。只进不退：库比代码新（Worker 回滚）不报错。

export class SchemaMigrationError extends Error {
  readonly version: number;

  constructor(version: number, message: string, options?: { cause?: unknown }) {
    super(`strategy schema migration v${version} failed: ${message}`, options);
    this.name = "SchemaMigrationError";
    this.version = version;
  }
}

function currentSchemaVersion(storage: StrategyStorage): number {
  const [table] = storage.sql
    .exec<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .toArray();
  if (!table) return 0;
  const row = storage.sql
    .exec<{ version: number | null }>("SELECT MAX(version) AS version FROM schema_migrations")
    .one();
  return row.version ?? 0;
}

export function migrateStrategySchema(
  storage: StrategyStorage,
  migrations: readonly SchemaMigration[],
  now: () => Date,
): readonly number[] {
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) {
      throw new SchemaMigrationError(
        migration.version,
        "versions must start at 1 and be consecutive",
      );
    }
  });
  const current = currentSchemaVersion(storage);
  const applied: number[] = [];
  for (const migration of migrations) {
    if (migration.version <= current) continue;
    try {
      storage.transactionSync(() => {
        migration.up(storage.sql);
        storage.sql.exec(
          "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
          migration.version,
          now().toISOString(),
        );
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new SchemaMigrationError(migration.version, reason, { cause });
    }
    applied.push(migration.version);
  }
  return applied;
}
