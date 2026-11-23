import type { MigrationSet } from "@sigla/do-sqlite";
import { OUTBOX_SCHEMA_MIGRATION } from "@sigla/durable-work";

import { BOT_SCHEMA_V1_STATEMENTS } from "./schema/bot/v001";
import { BOT_SCHEMA_V2_STATEMENTS } from "./schema/bot/v002";
import { BOT_SCHEMA_V3_STATEMENTS } from "./schema/bot/v003";

// 本 context 拥有的 DO schema 迁移集（ADR-0327 §4）。只依赖 DDL 常量，供组合根与数据字典提取器（scripts/schema-docs）直接 import。

/** 核心 bot 的迁移集（ADR-0327 §4）：表 / 索引一律 `bot_` 前缀，版本从 v1 起。🔒 已发布版本只增不改。 */
export const BOT_MIGRATIONS: MigrationSet = {
  namespace: "bot",
  tablePrefix: "bot_",
  migrations: [
    {
      version: 1,
      up(sql) {
        for (const statement of BOT_SCHEMA_V1_STATEMENTS) sql.exec(statement);
      },
    },
    {
      version: 2,
      up(sql) {
        for (const statement of BOT_SCHEMA_V2_STATEMENTS) sql.exec(statement);
      },
    },
    {
      version: 3,
      up(sql) {
        for (const statement of BOT_SCHEMA_V3_STATEMENTS) sql.exec(statement);
      },
    },
  ],
};

/**
 * 所有者 DO 的事务 outbox 表（SIG-131）。表结构归 `@sigla/durable-work`（social / strategy 的 DO 共用同名表），
 * 表名就是 `outbox`、改不了前缀，故单列一个 `outbox` 命名空间。
 */
export const OWNER_OUTBOX_MIGRATIONS: MigrationSet = {
  namespace: "outbox",
  tablePrefix: "outbox",
  migrations: [
    {
      version: 1,
      up(sql) {
        for (const statement of OUTBOX_SCHEMA_MIGRATION) sql.exec(statement);
      },
    },
  ],
};
