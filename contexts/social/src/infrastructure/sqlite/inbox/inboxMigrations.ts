import type { SchemaMigration } from "../migrations";
import { INBOX_SCHEMA_V1_STATEMENTS } from "./inboxSchemaV1";
import { INBOX_SCHEMA_V2_STATEMENTS } from "./inboxSchemaV2";
import { INBOX_SCHEMA_V3_STATEMENTS } from "./inboxSchemaV3";
import { INBOX_SCHEMA_V4_STATEMENTS } from "./inboxSchemaV4";
import { INBOX_SCHEMA_V5_STATEMENTS } from "./inboxSchemaV5";
import { INBOX_SCHEMA_V6_STATEMENTS } from "./inboxSchemaV6";
import { INBOX_SCHEMA_V7_STATEMENTS } from "./inboxSchemaV7";
import { INBOX_SCHEMA_V8_STATEMENTS } from "./inboxSchemaV8";
import { INBOX_SCHEMA_V9_STATEMENTS } from "./inboxSchemaV9";
import { INBOX_SCHEMA_V10_STATEMENTS } from "./inboxSchemaV10";

// SocialInbox DO 的 schema 迁移（ADR-0252 §23）：同 SocialDirectConversation，代码里的有序数组，🔒 只增不改（doMigrations 快照闸守）。
export const INBOX_SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V1_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 2,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V2_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 3,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V3_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 4,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V4_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 5,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V5_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 6,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V6_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 7,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V7_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 8,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V8_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 9,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V9_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 10,
    up(sql) {
      for (const statement of INBOX_SCHEMA_V10_STATEMENTS) sql.exec(statement);
    },
  },
];
