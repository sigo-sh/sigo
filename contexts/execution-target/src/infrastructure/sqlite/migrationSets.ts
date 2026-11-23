import type { MigrationSet } from "@sigla/do-sqlite";

import { EXECUTION_TARGET_SCHEMA_V1_STATEMENTS } from "./schema/v001";

/**
 * execution-target 的 DO schema 迁移集（ADR-0327 §4）：表 / 索引一律 `xt_` 前缀，版本从 v1 起。物理上仍在所有者 DO 内
 * （桌面节点的 WebSocket 连的就是它）。只依赖 DDL 常量，供组合根与数据字典提取器直接 import。🔒 已发布版本只增不改。
 */
export const EXECUTION_TARGET_MIGRATIONS: MigrationSet = {
  namespace: "execution_target",
  tablePrefix: "xt_",
  migrations: [
    {
      version: 1,
      up(sql) {
        for (const statement of EXECUTION_TARGET_SCHEMA_V1_STATEMENTS) sql.exec(statement);
      },
    },
  ],
};
