import type { SchemaMigration } from "../migrations";
import { GROUP_SCHEMA_V1_STATEMENTS } from "./schema/groupSchemaV1";
import { GROUP_SCHEMA_V2_STATEMENTS } from "./schema/groupSchemaV2";
import { GROUP_SCHEMA_V3_STATEMENTS } from "./schema/groupSchemaV3";
import { GROUP_SCHEMA_V4_STATEMENTS } from "./schema/groupSchemaV4";
import { GROUP_SCHEMA_V5_STATEMENTS } from "./schema/groupSchemaV5";
import { GROUP_SCHEMA_V6_STATEMENTS } from "./schema/groupSchemaV6";
import { GROUP_SCHEMA_V7_STATEMENTS } from "./schema/groupSchemaV7";
import { GROUP_SCHEMA_V8_STATEMENTS } from "./schema/groupSchemaV8";
import { GROUP_SCHEMA_V9_STATEMENTS } from "./schema/groupSchemaV9";
import { GROUP_SCHEMA_V10_STATEMENTS } from "./schema/groupSchemaV10";
import { GROUP_SCHEMA_V11_STATEMENTS } from "./schema/groupSchemaV11";
import { GROUP_SCHEMA_V12_STATEMENTS } from "./schema/groupSchemaV12";
import { GROUP_SCHEMA_V13_STATEMENTS } from "./schema/groupSchemaV13";
import { GROUP_SCHEMA_V14_STATEMENTS } from "./schema/groupSchemaV14";
import { GROUP_SCHEMA_V15_STATEMENTS } from "./schema/groupSchemaV15";
import { GROUP_SCHEMA_V16_STATEMENTS } from "./schema/groupSchemaV16";
import { GROUP_SCHEMA_V17_STATEMENTS } from "./schema/groupSchemaV17";
import { GROUP_SCHEMA_V18_STATEMENTS } from "./schema/groupSchemaV18";
import { GROUP_SCHEMA_V19_STATEMENTS } from "./schema/groupSchemaV19";
import { GROUP_SCHEMA_V20_STATEMENTS } from "./schema/groupSchemaV20";
import { GROUP_SCHEMA_V21_STATEMENTS } from "./schema/groupSchemaV21";
import { GROUP_SCHEMA_V22_STATEMENTS } from "./schema/groupSchemaV22";
import { GROUP_SCHEMA_V23_STATEMENTS } from "./schema/groupSchemaV23";
import { GROUP_SCHEMA_V24_STATEMENTS } from "./schema/groupSchemaV24";
import { GROUP_SCHEMA_V25_STATEMENTS } from "./schema/groupSchemaV25";
import { GROUP_SCHEMA_V26_STATEMENTS } from "./schema/groupSchemaV26";
import { GROUP_SCHEMA_V27_STATEMENTS } from "./schema/groupSchemaV27";

// SocialGroup DO 的 schema 迁移（ADR-0279）：有序数组，🔒 只增不改（apps/server 的 doMigrations 快照闸守）。
// 迁移 runner 与私信 DO 共用 `migrateChannelSchema`。

export const GROUP_SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V1_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 2,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V2_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 3,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V3_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 4,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V4_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 5,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V5_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 6,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V6_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 7,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V7_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 8,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V8_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 9,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V9_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 10,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V10_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 11,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V11_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 12,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V12_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 13,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V13_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 14,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V14_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 15,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V15_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 16,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V16_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 17,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V17_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 18,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V18_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 19,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V19_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 20,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V20_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 21,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V21_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 22,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V22_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 23,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V23_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 24,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V24_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 25,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V25_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 26,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V26_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 27,
    up(sql) {
      for (const statement of GROUP_SCHEMA_V27_STATEMENTS) sql.exec(statement);
    },
  },
];
