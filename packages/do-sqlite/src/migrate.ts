import type { OwnerStorage, ResettableOwnerStorage, SqlExecutor } from "./storage";

// 按命名空间的 DO schema 迁移 runner（ADR-0327 §4）。一个 DO 的存储里住多套迁移集（每个 context 一套），
// 各集版本从 v1 连续递增、互不抢号；`schema_migrations` 以 `(namespace, version)` 为键。
//
// 调用方（Worker 壳的 DO 构造函数，即组合根）须包在 `ctx.blockConcurrencyWhile` 里——迁移完成前不放任何请求进来：
//
//   ctx.blockConcurrencyWhile(async () => migrateNamespaces(ctx.storage, [OUTBOX_MIGRATIONS, BOT_MIGRATIONS], now));
//
// 每个待跑版本在独立的 `transactionSync` 里执行 `up` + 写版本行：失败即该版本整体回滚、抛 `SchemaMigrationError`，
// 构造随之抛错、本次不服务（由壳记日志），不自动重试。不用 `PRAGMA user_version`（官方文档未列出支持），版本只认
// `schema_migrations` 表。只进不退：从不跑 down。

export interface SchemaMigration {
  readonly version: number;
  up(sql: SqlExecutor): void;
}

/**
 * 一个 context 的迁移集。`tablePrefix` = 该集能建的表 / 索引 / 触发器的名字前缀（装配期断言，越界即抛）；
 * 版本从 1 起连续递增。
 */
export interface MigrationSet {
  readonly namespace: string;
  readonly tablePrefix: string;
  readonly migrations: readonly SchemaMigration[];
}

export class SchemaMigrationError extends Error {
  readonly namespace: string;
  readonly version: number;

  constructor(namespace: string, version: number, message: string, options?: { cause?: unknown }) {
    super(`schema migration ${namespace} v${version} failed: ${message}`, options);
    this.name = "SchemaMigrationError";
    this.namespace = namespace;
    this.version = version;
  }
}

export interface MigrationResult {
  readonly namespace: string;
  readonly from: number;
  readonly to: number;
  readonly applied: readonly number[];
}

/** runner 自建的版本账表（数据字典提取器重放时也用它）。 */
export const SCHEMA_MIGRATIONS_DDL = `CREATE TABLE IF NOT EXISTS schema_migrations (
  namespace TEXT NOT NULL,
  version INTEGER NOT NULL,
  applied_at TEXT NOT NULL,
  PRIMARY KEY (namespace, version)
)`;

/** 依组合根给的顺序逐集迁到最新；返回每集的 from / to / 本次跑了哪些版本。 */
export function migrateNamespaces(
  storage: OwnerStorage,
  sets: readonly MigrationSet[],
  now: () => Date,
): MigrationResult[] {
  assertSets(sets);
  if (hasLegacySchemaMigrations(storage)) {
    throw new SchemaMigrationError(
      sets.map((set) => set.namespace).join(","),
      0,
      "legacy schema_migrations (no namespace column): call resetLegacyStorage first",
    );
  }
  storage.sql.exec(SCHEMA_MIGRATIONS_DDL);
  return sets.map((set) => migrateSet(storage, set, now));
}

function migrateSet(storage: OwnerStorage, set: MigrationSet, now: () => Date): MigrationResult {
  const latest = set.migrations.at(-1)?.version ?? 0;
  const current = namespaceVersion(storage, set.namespace);
  // 库比代码新 = Worker 回滚了。不拒绝服务：单版只加列 / 加表（破坏性变更两步走），旧代码读新 schema 本就兼容——
  // 拒绝反而让一次回滚把所有 DO 打下线。
  const applied: number[] = [];
  for (const migration of set.migrations) {
    if (migration.version <= current) continue;
    try {
      storage.transactionSync(() => {
        migration.up(storage.sql);
        storage.sql.exec(
          "INSERT INTO schema_migrations (namespace, version, applied_at) VALUES (?, ?, ?)",
          set.namespace,
          migration.version,
          now().toISOString(),
        );
      });
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : String(cause);
      throw new SchemaMigrationError(set.namespace, migration.version, reason, { cause });
    }
    applied.push(migration.version);
  }
  return { namespace: set.namespace, from: current, to: Math.max(current, latest), applied };
}

/** 某命名空间已迁到第几版；空库（`schema_migrations` 还不存在）或该集没跑过记为 0。 */
export function namespaceVersion(storage: OwnerStorage, namespace: string): number {
  if (!schemaMigrationsExists(storage)) return 0;
  const row = storage.sql
    .exec<{
      version: number | null;
    }>("SELECT MAX(version) AS version FROM schema_migrations WHERE namespace = ?", namespace)
    .one();
  return row.version ?? 0;
}

/** 旧版单序列 `schema_migrations`（没有 `namespace` 列）。 */
export function hasLegacySchemaMigrations(storage: OwnerStorage): boolean {
  if (!schemaMigrationsExists(storage)) return false;
  const columns = storage.sql
    .exec<{ name: string }>("SELECT name FROM pragma_table_info('schema_migrations')")
    .toArray();
  return !columns.some((column) => column.name === "namespace");
}

/**
 * 旧版 schema 的库整库清空（无存量用户，ADR-0327 §4）：检测到旧版 `schema_migrations` 即 `deleteAll()`，返回是否清了，
 * 由调用方打结构化日志。须在 `migrateNamespaces` 之前、同一个 `blockConcurrencyWhile` 里调。
 * TODO(SIG-93 testnet 验收 + mainnet 首发都跑过后删)：删掉本函数与调用点。
 */
export async function resetLegacyStorage(storage: ResettableOwnerStorage): Promise<boolean> {
  if (!hasLegacySchemaMigrations(storage)) return false;
  await storage.deleteAll();
  return true;
}

function schemaMigrationsExists(storage: OwnerStorage): boolean {
  return (
    storage.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
      .toArray().length > 0
  );
}

/**
 * 装配期校验：命名空间不重复、各集版本 1..n 连续、只建本前缀的对象。代码写错就构造期炸。
 * 前缀检查靠录制 `up` 的语句（读数据拿到空结果）：按查询结果分支才执行的 CREATE 录不到——迁移里别这么写。
 */
function assertSets(sets: readonly MigrationSet[]): void {
  const seen = new Set<string>();
  for (const set of sets) {
    if (seen.has(set.namespace)) {
      throw new SchemaMigrationError(set.namespace, 0, "duplicate migration namespace");
    }
    seen.add(set.namespace);
    set.migrations.forEach((migration, index) => {
      if (migration.version !== index + 1) {
        throw new SchemaMigrationError(
          set.namespace,
          migration.version,
          `migrations must be numbered 1..n without gaps (found v${migration.version} at position ${index + 1})`,
        );
      }
      for (const name of createdObjectNames(migration)) {
        if (!name.startsWith(set.tablePrefix)) {
          throw new SchemaMigrationError(
            set.namespace,
            migration.version,
            `creates "${name}" outside table prefix "${set.tablePrefix}"`,
          );
        }
      }
    });
  }
}

const CREATE_OBJECT =
  /\bCREATE\s+(?:TEMP(?:ORARY)?\s+)?(?:UNIQUE\s+)?(?:VIRTUAL\s+)?(?:TABLE|INDEX|TRIGGER)\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([A-Za-z_][\w$]*)/gi;

/** 录下 `up` 会发给 `sql.exec` 的语句序列，不碰真库（读数据的调用拿到空结果）。装配期断言与迁移快照共用。 */
export function recordStatements(migration: SchemaMigration): string[] {
  const statements: string[] = [];
  const recorder: SqlExecutor = {
    exec(query) {
      statements.push(query);
      return { toArray: () => [], one: () => ({}) } as never;
    },
  };
  migration.up(recorder);
  return statements;
}

/** 解析 `up` 里 `CREATE TABLE / INDEX / VIRTUAL TABLE / TRIGGER` 建的对象名。 */
function createdObjectNames(migration: SchemaMigration): string[] {
  return recordStatements(migration).flatMap((statement) =>
    [...statement.matchAll(CREATE_OBJECT)].map((match) => match[1]!),
  );
}
