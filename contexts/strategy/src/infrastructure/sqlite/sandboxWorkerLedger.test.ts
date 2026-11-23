import { describe, expect, it } from "vitest";

import { createNodeSqliteStorage } from "./__fixtures__/nodeSqliteStorage";
import { migrateStrategySchema } from "./migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "./migrations";
import { createSqliteSandboxWorkerLedger } from "./sandboxWorkerLedger";

// 沙箱 Worker 的日账本（SIGLA-1886）：所有者当天第一次用到某个沙箱包才算一次（计费单位 = 每天不同的 Dynamic Worker），
// 记在 `owner_state` 一行里，换天清空。

const DAY = 86_400_000;
const NOV_4 = Date.UTC(2026, 10, 4);

function ledger() {
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
  return createSqliteSandboxWorkerLedger(storage.sql);
}

describe("createSqliteSandboxWorkerLedger", () => {
  it("同一天同一个包只算第一次；不同的包各算一次", () => {
    const workers = ledger();
    expect(workers.firstUseToday("bundle-a", NOV_4 + 1000)).toBe(true);
    expect(workers.firstUseToday("bundle-a", NOV_4 + 5000)).toBe(false);
    expect(workers.firstUseToday("bundle-b", NOV_4 + 6000)).toBe(true);
  });

  it("换天（UTC）清空：昨天用过的包今天再算一次", () => {
    const workers = ledger();
    expect(workers.firstUseToday("bundle-a", NOV_4 + DAY - 1)).toBe(true);
    expect(workers.firstUseToday("bundle-a", NOV_4 + DAY)).toBe(true);
    expect(workers.firstUseToday("bundle-a", NOV_4 + DAY + 1)).toBe(false);
  });

  it("不碰休眠检查的键", () => {
    const storage = createNodeSqliteStorage();
    migrateStrategySchema(storage, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
    storage.sql.exec("INSERT INTO owner_state (key, value) VALUES ('dormancy_checked_at', '42')");
    createSqliteSandboxWorkerLedger(storage.sql).firstUseToday("bundle-a", NOV_4);
    expect(
      storage.sql
        .exec<{ key: string }>("SELECT key FROM owner_state ORDER BY key")
        .toArray()
        .map((row) => row.key),
    ).toEqual(["dormancy_checked_at", "sandbox_workers_day"]);
  });
});
