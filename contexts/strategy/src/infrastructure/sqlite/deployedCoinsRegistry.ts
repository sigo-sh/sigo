import type { DeployedCoinsRegistry } from "../../application/archive/ports";
import type { StrategyStorage } from "./sqlStorage";

// 采集 DO 里的「有活跃部署的币」登记（SIGLA-1877）：按所有者整组替换，读所有所有者的并集。

export function createSqliteDeployedCoinsRegistry(storage: StrategyStorage): DeployedCoinsRegistry {
  const { sql } = storage;
  return {
    replace(owner, coins) {
      storage.transactionSync(() => {
        sql.exec("DELETE FROM deployed_coins WHERE owner = ?", owner);
        for (const coin of new Set(coins)) {
          sql.exec("INSERT INTO deployed_coins (owner, coin) VALUES (?, ?)", owner, coin);
        }
      });
    },
    deployedOwners() {
      const [row] = sql
        .exec<{ owners: number }>("SELECT COUNT(DISTINCT owner) AS owners FROM deployed_coins")
        .toArray();
      return row?.owners ?? 0;
    },
    deployedCoins() {
      const rows = sql
        .exec<{ coin: string }>("SELECT DISTINCT coin FROM deployed_coins ORDER BY coin")
        .toArray();
      return Promise.resolve(rows.map((row) => row.coin));
    },
  };
}
