import { SCHEMA_V1_STATEMENTS } from "./schema/schemaV1";
import { SCHEMA_V2_STATEMENTS } from "./schema/schemaV2";
import { SCHEMA_V3_STATEMENTS } from "./schema/schemaV3";
import { SCHEMA_V4_STATEMENTS } from "./schema/schemaV4";
import { SCHEMA_V5_STATEMENTS } from "./schema/schemaV5";
import { SCHEMA_V6_STATEMENTS } from "./schema/schemaV6";
import { SCHEMA_V7_STATEMENTS } from "./schema/schemaV7";
import { SCHEMA_V8_STATEMENTS } from "./schema/schemaV8";
import { SCHEMA_V9_STATEMENTS } from "./schema/schemaV9";
import { SCHEMA_V10_STATEMENTS } from "./schema/schemaV10";
import { SCHEMA_V11_STATEMENTS } from "./schema/schemaV11";
import { SCHEMA_V12_STATEMENTS } from "./schema/schemaV12";
import type { SqlExecutor } from "./sqlStorage";

// SocialDirectConversation DO 的 schema 迁移（ADR-0235）：代码里的有序数组，🔒 只增不改（ADR-0188 §2.7，apps/server 的
// doMigrations 快照闸守）。优先加列 / 加表；已发布版本的 SQL 一个字都不许动。

export interface SchemaMigration {
  readonly version: number;
  up(sql: SqlExecutor): void;
}

export const CHANNEL_SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    up(sql) {
      for (const statement of SCHEMA_V1_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 2,
    up(sql) {
      for (const statement of SCHEMA_V2_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 3,
    up(sql) {
      for (const statement of SCHEMA_V3_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 4,
    up(sql) {
      for (const statement of SCHEMA_V4_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 5,
    up(sql) {
      for (const statement of SCHEMA_V5_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 6,
    up(sql) {
      for (const statement of SCHEMA_V6_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 7,
    up(sql) {
      for (const statement of SCHEMA_V7_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 8,
    up(sql) {
      for (const statement of SCHEMA_V8_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 9,
    up(sql) {
      for (const statement of SCHEMA_V9_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 10,
    up(sql) {
      for (const statement of SCHEMA_V10_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 11,
    up(sql) {
      for (const statement of SCHEMA_V11_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 12,
    up(sql) {
      for (const statement of SCHEMA_V12_STATEMENTS) sql.exec(statement);
    },
  },
];
