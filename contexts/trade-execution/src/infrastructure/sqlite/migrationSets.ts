import type { MigrationSet } from "@sigla/do-sqlite";

import { TRADE_EXECUTION_SCHEMA_V1_STATEMENTS } from "./schema/v001";
import { TRADE_EXECUTION_SCHEMA_V2_STATEMENTS } from "./schema/v002";
import { TRADE_EXECUTION_SCHEMA_V3_STATEMENTS } from "./schema/v003";
import { TRADE_EXECUTION_SCHEMA_V4_STATEMENTS } from "./schema/v004";

/**
 * trade-execution 的 DO schema 迁移集（ADR-0327 §4）：表 / 索引一律 `te_` 前缀，版本从 v1 起。只依赖 DDL 常量，供组合根与数据字典
 * 提取器直接 import。🔒 已发布版本只增不改。
 */
export const TRADE_EXECUTION_MIGRATIONS: MigrationSet = {
  namespace: "trade_execution",
  tablePrefix: "te_",
  migrations: [
    {
      version: 1,
      up(sql) {
        for (const statement of TRADE_EXECUTION_SCHEMA_V1_STATEMENTS) sql.exec(statement);
      },
    },
    {
      version: 2,
      up(sql) {
        for (const statement of TRADE_EXECUTION_SCHEMA_V2_STATEMENTS) sql.exec(statement);
      },
    },
    {
      version: 3,
      up(sql) {
        for (const statement of TRADE_EXECUTION_SCHEMA_V3_STATEMENTS) sql.exec(statement);
      },
    },
    {
      version: 4,
      up(sql) {
        for (const statement of TRADE_EXECUTION_SCHEMA_V4_STATEMENTS) sql.exec(statement);
      },
    },
  ],
};
