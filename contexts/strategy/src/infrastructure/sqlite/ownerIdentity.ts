import type { SqlExecutor } from "./sqlStorage";

// 所有者身份（SIGLA-1886）：DO 名 = users 的 user_id。按名字寻址（HTTP / RPC）时 `ctx.id.name` 有值，采集 DO 按 id 唤醒（盘中检查）
// 时为空。指标的 index 要 user_id（spec §9「只有 user_id 级别的元数据」），模拟部署推送与休眠判定也要（SIGLA-1962），所以
// 有名字时记进 `owner_state`，没名字时回读。
// 所有者 DO 总是先经 HTTP / RPC 按名字建出来（有部署才会被采集 DO 唤醒），回读不会落空。

const KEY = "owner_user_id";

export interface OwnerIdentityStore {
  /** 记下 DO 的名字（同一个名字不重复写）。 */
  remember(userId: string): void;
  /** 记下的名字；没记过为 null。 */
  recall(): string | null;
}

export function createSqliteOwnerIdentity(sql: SqlExecutor): OwnerIdentityStore {
  const recall = () => {
    const [row] = sql
      .exec<{ value: string }>("SELECT value FROM owner_state WHERE key = ?", KEY)
      .toArray();
    return row?.value ?? null;
  };
  return {
    recall,
    remember(userId) {
      if (recall() === userId) return;
      sql.exec(
        `INSERT INTO owner_state (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        KEY,
        userId,
      );
    },
  };
}
