import type { IntrabarStateRepository, OwnedWatch } from "../../application/archive/ports";
import { MINUTE_MS, type MinuteCoverage } from "../../domain/archive/intrabarWatch";
import {
  candleOf,
  firstArchiveMinute,
  HOUR,
  MINUTE_COLUMNS,
  readArchiveRows,
  readMinuteProgress,
  saveArchiveHours,
  saveLocalMinutes,
  type MinuteRow,
} from "./minuteRows";
import type { StrategyStorage } from "./sqlStorage";

// 采集 DO 里盘中检查的状态（SIGLA-1878，SQLite，同步）：各所有者报上来的监视、拉到 / 采样合成的 1m、各币 1m 收录到哪。

interface WatchRow extends Record<string, string | number | null> {
  owner: string;
  deployment_id: string;
  coin: string;
  bar_from: number;
  bar_to: number;
  below: string | null;
  above: string | null;
  open_pending: number;
}

function ownedWatch(row: WatchRow): OwnedWatch {
  return {
    owner: row.owner,
    watch: {
      deploymentId: row.deployment_id,
      coin: row.coin,
      from: row.bar_from,
      to: row.bar_to,
      below: row.below,
      above: row.above,
      openPending: row.open_pending === 1,
    },
  };
}

type CoverageRow = { covered_from: number | null; covered_through: number | null };

function coverageOf(row: CoverageRow | undefined): MinuteCoverage | null {
  return row?.covered_from == null || row.covered_through === null
    ? null
    : { from: row.covered_from, through: row.covered_through };
}

export function createSqliteIntrabarRepository(storage: StrategyStorage): IntrabarStateRepository {
  const { sql } = storage;

  function archiveMinuteCoverage(coin: string): MinuteCoverage | null {
    const { cursor } = readMinuteProgress(sql, coin);
    if (cursor === null) return null;
    const through = cursor.last + MINUTE_MS;
    const from = firstArchiveMinute(sql, coin, cursor.continuousSince, through);
    return from === null ? null : { from, through };
  }

  return {
    replaceWatches(owner, watches) {
      storage.transactionSync(() => {
        // 已由所有者算出区间的（同一部署、同一根）：这次又报「开盘待定」就留着算出来的。
        const resolved = new Map(
          sql
            .exec<WatchRow>(
              "SELECT * FROM intrabar_watches WHERE owner = ? AND open_pending = 0",
              owner,
            )
            .toArray()
            .map((row) => [`${row.deployment_id}:${row.bar_from}`, row] as const),
        );
        sql.exec("DELETE FROM intrabar_watches WHERE owner = ?", owner);
        for (const watch of watches) {
          const kept = watch.openPending
            ? resolved.get(`${watch.deploymentId}:${watch.from}`)
            : undefined;
          sql.exec(
            `INSERT INTO intrabar_watches
               (owner, deployment_id, coin, bar_from, bar_to, below, above, open_pending)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            owner,
            watch.deploymentId,
            watch.coin,
            watch.from,
            watch.to,
            kept === undefined ? watch.below : kept.below,
            kept === undefined ? watch.above : kept.above,
            kept === undefined && watch.openPending ? 1 : 0,
          );
        }
      });
    },

    resolveWatch(owner, deploymentId, from, band) {
      // 答「没有要盯的」也留着这一行（两侧都是 null）：同一根里所有者再报「开盘待定」时不再唤醒。
      sql.exec(
        `UPDATE intrabar_watches SET below = ?, above = ?, open_pending = 0
         WHERE owner = ? AND deployment_id = ? AND bar_from = ?`,
        band?.below ?? null,
        band?.above ?? null,
        owner,
        deploymentId,
        from,
      );
    },

    watchesSince(since) {
      return sql
        .exec<WatchRow>(
          "SELECT * FROM intrabar_watches WHERE bar_to > ? ORDER BY owner, deployment_id",
          since,
        )
        .toArray()
        .map(ownedWatch);
    },

    archiveMinuteCoverage,

    minuteCoverage(coin) {
      const [local] = sql
        .exec<CoverageRow>(
          "SELECT covered_from, covered_through FROM minute_coverage WHERE coin = ?",
          coin,
        )
        .toArray();
      const archive = archiveMinuteCoverage(coin);
      const localRange = coverageOf(local);
      if (archive === null) return localRange;
      const { from, through } = archive;
      if (localRange === null) return { from, through };
      if (localRange.through < from || through < localRange.from)
        return through > localRange.through ? { from, through } : localRange;
      return {
        from: Math.min(from, localRange.from),
        through: Math.max(through, localRange.through),
      };
    },

    saveMinutes(coin, rows, coverage, archive) {
      storage.transactionSync(() => {
        const active =
          archive &&
          sql.exec<{ active: number }>("SELECT active FROM coins WHERE coin = ?", coin).toArray()[0]
            ?.active === 1;
        const last = active ? (readMinuteProgress(sql, coin).cursor?.last ?? -1) : Infinity;
        saveArchiveHours(
          sql,
          coin,
          rows.filter((row) => row.time > last),
        );
        saveLocalMinutes(
          sql,
          coin,
          rows.filter((row) => row.time <= last),
        );
        sql.exec(
          `INSERT INTO minute_coverage (coin, covered_from, covered_through) VALUES (?, ?, ?)
           ON CONFLICT (coin) DO UPDATE SET covered_from = excluded.covered_from,
             covered_through = excluded.covered_through`,
          coin,
          coverage.from,
          coverage.through,
        );
      });
    },

    minutes(coin, from, to) {
      const local = sql
        .exec<MinuteRow>(
          `SELECT ${MINUTE_COLUMNS} FROM minute_candles
           WHERE coin = ? AND time >= ? AND time < ? AND archive = 0 ORDER BY time`,
          coin,
          from,
          to,
        )
        .toArray()
        .map(candleOf);
      const byTime = new Map(local.map((row) => [row.time, row]));
      for (const row of readArchiveRows(sql, coin, from, to)) byTime.set(row.time, row);
      return [...byTime.values()].sort((a, b) => a.time - b.time);
    },

    pruneMinutes(before) {
      storage.transactionSync(() => {
        sql.exec(
          "DELETE FROM minute_candles WHERE time < ? AND (archive = 0 OR archived = 1)",
          before,
        );
        sql.exec(
          "DELETE FROM minute_archive_hours WHERE published = 1 AND hour <= ?",
          before - HOUR,
        );
        // 整小时回收前先隐藏已发布的过期分钟，避免每分钟重写小时块。
        sql.exec(
          "UPDATE minute_archive_cursors SET pruned_before = ? WHERE pruned_before < ?",
          before,
          before,
        );
        // 删掉的那段不再完整：收录起点跟着后移；收录到的末端早于 `before`（中间缺了一段）就不记。
        sql.exec("DELETE FROM minute_coverage WHERE covered_through < ?", before);
        sql.exec(
          "UPDATE minute_coverage SET covered_from = ? WHERE covered_from < ?",
          before,
          before,
        );
      });
    },
  };
}
