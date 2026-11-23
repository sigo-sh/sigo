// @sigla/do-sqlite —— DO SQLite 的存储端口、行编解码与按命名空间的 schema 迁移 runner（ADR-0327 §4）。
// `packages/` 桶（ADR-0102）：跨 bot 各能力 context 与 trade-execution 复用、无领域不变量、不进客户端、零依赖。

export {
  hasLegacySchemaMigrations,
  migrateNamespaces,
  namespaceVersion,
  recordStatements,
  resetLegacyStorage,
  SCHEMA_MIGRATIONS_DDL,
  SchemaMigrationError,
  type MigrationResult,
  type MigrationSet,
  type SchemaMigration,
} from "./migrate";
export { fromBlob, fromFlag, fromJson, isoTime, toBlob, toFlag, toJson } from "./rowCodec";
export type {
  OwnerStorage,
  ResettableOwnerStorage,
  SqlCursor,
  SqlExecutor,
  SqlRow,
  SqlValue,
} from "./storage";
