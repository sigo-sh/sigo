import type { AssetCtxRepository } from "../../application/archive/assetCtxCollector";
import type { CoinAssetCtx } from "../../domain/archive/assetCtx";
import type { SqlExecutor } from "./sqlStorage";

export function createSqliteAssetCtxRepository(sql: SqlExecutor): AssetCtxRepository {
  return {
    start(at) {
      sql.exec("INSERT OR IGNORE INTO asset_ctx_state (id, started_at) VALUES (1, ?)", at);
    },

    startedAt() {
      return sql
        .exec<{ started_at: number }>("SELECT started_at FROM asset_ctx_state WHERE id = 1")
        .one().started_at;
    },

    universe() {
      const { universe_json: universe } = sql
        .exec<{ universe_json: string | null }>(
          "SELECT universe_json FROM asset_ctx_state WHERE id = 1",
        )
        .one();
      return universe === null ? null : (JSON.parse(universe) as (string | null)[]);
    },

    saveUniverse(coins) {
      sql.exec("UPDATE asset_ctx_state SET universe_json = ? WHERE id = 1", JSON.stringify(coins));
    },

    saveMinute(time, samples) {
      sql.exec(
        `INSERT INTO asset_ctx_minutes (minute_start, samples_json) VALUES (?, ?)
         ON CONFLICT(minute_start) DO UPDATE SET samples_json = excluded.samples_json WHERE archived_at IS NULL`,
        time,
        JSON.stringify(samples),
      );
    },

    oldestPending() {
      return sql
        .exec<{ time: number | null }>(
          "SELECT MIN(minute_start) AS time FROM asset_ctx_minutes WHERE archived_at IS NULL",
        )
        .one().time;
    },

    pending(from, to) {
      return sql
        .exec<{ time: number; samples_json: string }>(
          "SELECT minute_start AS time, samples_json FROM asset_ctx_minutes WHERE minute_start >= ? AND minute_start < ? AND archived_at IS NULL ORDER BY minute_start",
          from,
          to,
        )
        .toArray()
        .map(({ time, samples_json }) => ({
          time,
          samples: JSON.parse(samples_json) as CoinAssetCtx[],
        }));
    },

    finishHour(from, to, archivedAt) {
      sql.exec(
        "UPDATE asset_ctx_minutes SET archived_at = ? WHERE minute_start >= ? AND minute_start < ? AND archived_at IS NULL",
        archivedAt,
        from,
        to,
      );
    },

    minutes(from, to) {
      return sql
        .exec<{ time: number }>(
          "SELECT minute_start AS time FROM asset_ctx_minutes WHERE minute_start >= ? AND minute_start < ? ORDER BY minute_start",
          from,
          to,
        )
        .toArray()
        .map(({ time }) => time);
    },

    prune(before) {
      sql.exec(
        "DELETE FROM asset_ctx_minutes WHERE minute_start < ? AND archived_at IS NOT NULL",
        before,
      );
    },
  };
}
