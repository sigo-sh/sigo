import { DatabaseSync } from "node:sqlite";

import { syncSqliteStorage } from "../../../testing/syncSqliteStorage";
import type { StrategyStorage } from "../sqlStorage";

/**
 * DO SQLite 的 node:sqlite 替身（Node ≥ 22.5 内置，零原生依赖；做法同 contexts/bot 的同名夹具）。适配逻辑在
 * `testing/syncSqliteStorage.ts`（`@sigla/strategy/testing` 也发布它，给别的包的 node 测试用）。
 */
export function createNodeSqliteStorage(): StrategyStorage {
  return syncSqliteStorage(new DatabaseSync(":memory:", { enableForeignKeyConstraints: true }));
}
