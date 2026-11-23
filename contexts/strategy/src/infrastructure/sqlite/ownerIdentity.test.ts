import { describe, expect, it } from "vitest";

import { createNodeSqliteStorage } from "./__fixtures__/nodeSqliteStorage";
import { migrateStrategySchema } from "./migrate";
import { STRATEGY_SCHEMA_MIGRATIONS } from "./migrations";
import { createSqliteOwnerIdentity } from "./ownerIdentity";

// 所有者身份（SIGLA-1886）：DO 按名字（users 的 user_id）寻址时记下名字；按 id 唤醒（采集 DO 的盘中检查）时 `ctx.id.name` 为空，
// 回读记下的，指标的 index 才不会落成 unknown。

function storage() {
  const db = createNodeSqliteStorage();
  migrateStrategySchema(db, STRATEGY_SCHEMA_MIGRATIONS, () => new Date(0));
  return db;
}

describe("createSqliteOwnerIdentity", () => {
  it("没记过 → null；记下后回读；同一个名字不重复写", () => {
    const db = storage();
    const identity = createSqliteOwnerIdentity(db.sql);
    expect(identity.recall()).toBeNull();
    identity.remember("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    identity.remember("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(createSqliteOwnerIdentity(db.sql).recall()).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(
      db.sql
        .exec<{ n: number }>("SELECT COUNT(*) AS n FROM owner_state WHERE key = 'owner_user_id'")
        .one().n,
    ).toBe(1);
  });
});
