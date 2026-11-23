import type { MigrationSet } from "@sigla/do-sqlite";

import { MODEL_ACCESS_SCHEMA_V1_STATEMENTS } from "./schema/v001";

/**
 * model-access 的 DO schema 迁移集（ADR-0327 §4）：表 / 索引一律 `model_` 前缀，版本从 v1 起。物理上仍在所有者 DO 内
 *（与核心同事务写）。只依赖 DDL 常量，供组合根与数据字典提取器直接 import。🔒 已发布版本只增不改。
 */
export const MODEL_ACCESS_MIGRATIONS: MigrationSet = {
  namespace: "model_access",
  tablePrefix: "model_",
  migrations: [
    {
      version: 1,
      up(sql) {
        for (const statement of MODEL_ACCESS_SCHEMA_V1_STATEMENTS) sql.exec(statement);
      },
    },
  ],
};
