import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import {
  ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS,
  captureMinuteStream,
  createSqliteIntrabarRepository,
  createSqliteMinuteArchive,
  migrateStrategySchema,
} from "@sigla/strategy/server";

import type { Env } from "./bindings";
import { ArchiveCollector } from "./collector/ArchiveCollector";

// 采集 DO 给 1m / 5m 部署的近期 1m（SIG-206，spec §14.7）：真 ArchiveCollector DO（workerd + SQLite）。测试环境的采集角色是
// production（`ARCHIVE_ROLE = collector`）：只读 SIG-193 的连续 1m 缓冲，不打 HL，不记 `minuteFeed` 权重。

const M1 = 60_000;
const HOUR = 60 * M1;

vi.mock("./platform/hlStream", () => ({
  createMainnetArchiveChannels: () => ({
    candles: {
      subscribe: () => () => undefined,
      online: () => false,
      onConnectionChange: () => () => undefined,
    },
    assetCtx: () => () => undefined,
  }),
}));

function candle(time: number) {
  return { time, open: "100.0", high: "101.0", low: "99.0", close: "100.5", volume: "3.2", n: 7 };
}

async function seedV6Collector(name: string, hour: number) {
  const collector = env.ARCHIVE_COLLECTOR.getByName(name);
  const published = candle(hour + HOUR - M1);
  const pending = candle(published.time + HOUR);
  const local = candle(pending.time + M1);
  const nextRestAt = local.time + M1;
  await runInDurableObject(collector, async (_, { storage }) => {
    await storage.deleteAll();
    migrateStrategySchema(
      storage,
      ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS.slice(0, 6),
      () => new Date(),
    );
    for (const [row, archive, archived] of [
      [published, 1, 1],
      [pending, 1, 0],
      [local, 0, 0],
    ] as const) {
      storage.sql.exec(
        `INSERT INTO minute_candles (coin, time, open, high, low, close, volume, n, archive, archived)
         VALUES ('SOL', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.time,
        row.open,
        row.high,
        row.low,
        row.close,
        row.volume,
        row.n,
        archive,
        archived,
      );
    }
    storage.sql.exec(
      `INSERT INTO minute_archive_progress (coin, first_time, last_time, continuous_since, last_close, next_rest_at)
       VALUES ('SOL', ?, ?, ?, ?, ?)`,
      published.time,
      pending.time,
      pending.time,
      pending.close,
      nextRestAt,
    );
  });
  return { collector, published, pending, local, nextRestAt };
}

describe("ArchiveCollector.recentMinutes（SIG-206）", () => {
  it("production：给出 `from` 起缓冲里进连续归档的原生 1m，不打 HL", async () => {
    const collector = env.ARCHIVE_COLLECTOR.getByName("mainnet");
    const now = Date.now();
    const last = now - (now % M1) - 2 * M1;
    const rows = [2, 1, 0].map((back) => candle(last - back * M1));
    await runInDurableObject(collector, (_, state) => {
      createSqliteMinuteArchive(state.storage).save(
        "SOL",
        { first: rows[0]!.time, last: rows[2]!.time, continuousSince: rows[0]!.time },
        rows,
      );
    });

    expect(await collector.recentMinutes("SOL", rows[1]!.time)).toEqual(rows.slice(1));
    const spent = await runInDurableObject(collector, (_, state) =>
      state.storage.sql
        .exec<{ n: number }>("SELECT COUNT(*) AS n FROM weight_spends WHERE source = 'minuteFeed'")
        .one(),
    );
    expect(spent.n).toBe(0);
  });

  it("WS 分钟重启后仍可读，和小时封存、盘中检查读到的是同一根", async () => {
    const collector = env.ARCHIVE_COLLECTOR.getByName("minute-stream-restart");
    const hour = Math.floor(Date.now() / HOUR) * HOUR - 2 * HOUR;
    const first = candle(hour + HOUR - 2 * M1);
    const last = candle(first.time + M1);
    await runInDurableObject(collector, (_, { storage }) => {
      const archive = createSqliteMinuteArchive(storage);
      archive.save("SOL", { first: first.time, last: first.time, continuousSince: first.time }, [
        first,
      ]);
      createSqliteIntrabarRepository(storage).saveMinutes(
        "SOL",
        [{ ...last, close: "999.0" }],
        { from: last.time, through: last.time + M1 },
        false,
      );
      captureMinuteStream(
        {
          buffer: archive,
          state: { activeCoins: () => ["SOL"], recordEvent: () => undefined },
          stream: { bars: () => ({ liveSince: last.time, bars: new Map([[last.time, last]]) }) },
        },
        hour + HOUR + 5_000,
      );
    });
    const afterRestart = await runInDurableObject(collector, (_, state) =>
      new ArchiveCollector(state, env as unknown as Env).recentMinutes("SOL", first.time),
    );
    expect(afterRestart).toEqual([first, last]);
    await runInDurableObject(collector, (_, { storage }) => {
      const archive = createSqliteMinuteArchive(storage);
      const intrabar = createSqliteIntrabarRepository(storage);
      const pending = [{ coin: "SOL", hour, rows: [first, last] }];
      expect(archive.pending(last.time, 12)).toEqual(pending);
      // 未收到 R2 回执时，下轮仍给原块。
      expect(archive.pending(hour + HOUR, 12)).toEqual(pending);
      archive.markPublished("SOL", hour);
      expect(archive.pending(hour + HOUR, 12)).toEqual([]);
      expect(intrabar.minutes("SOL", first.time, last.time + M1)).toEqual([first, last]);
      intrabar.pruneMinutes(last.time);
      expect(intrabar.archiveMinuteCoverage("SOL")).toEqual({
        from: last.time,
        through: last.time + M1,
      });
    });
    expect(await collector.recentMinutes("SOL", first.time)).toEqual([last]);
  });

  it("v6 升级保留已发布分钟、待发布分钟、本地行和 REST 重试时间", async () => {
    const hour = Math.floor(Date.now() / HOUR) * HOUR - 3 * HOUR;
    const { collector, published, pending, local, nextRestAt } = await seedV6Collector(
      "minute-v6-upgrade",
      hour,
    );
    const afterUpgrade = await runInDurableObject(collector, (_, state) =>
      new ArchiveCollector(state, env as unknown as Env).recentMinutes("SOL", published.time),
    );
    expect(afterUpgrade).toEqual([published, pending]);
    await runInDurableObject(collector, (_, { storage }) => {
      const archive = createSqliteMinuteArchive(storage);
      expect(archive.progress("SOL")).toEqual({
        cursor: { first: published.time, last: pending.time, continuousSince: pending.time },
        close: pending.close,
        nextRestAt,
      });
      expect(archive.pending(hour + 2 * HOUR, 12)).toEqual([
        { coin: "SOL", hour: hour + HOUR, rows: [pending] },
      ]);
      expect(
        createSqliteIntrabarRepository(storage).minutes("SOL", published.time, local.time + M1),
      ).toEqual([published, pending, local]);
    });
  });

  it("运行 v7 后，v6 可用旧 SQL 读取游标和分钟，再继续采集与裁剪", async () => {
    const hour = Math.floor(Date.now() / HOUR) * HOUR - 3 * HOUR;
    const { collector, published, pending, local, nextRestAt } = await seedV6Collector(
      "minute-rollback",
      hour,
    );
    await runInDurableObject(collector, (_, { storage }) => {
      const { sql } = storage;
      expect(
        migrateStrategySchema(storage, ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS, () => new Date()),
      ).toEqual([7]);
      const newestLocal = candle(local.time + M1);
      const intrabar = createSqliteIntrabarRepository(storage);
      intrabar.saveMinutes(
        "SOL",
        [{ ...pending, close: "999.0" }, newestLocal],
        { from: local.time, through: newestLocal.time + M1 },
        false,
      );
      createSqliteMinuteArchive(storage).markPublished("SOL", hour + HOUR);
      intrabar.pruneMinutes(local.time);
      expect(intrabar.minutes("SOL", published.time, newestLocal.time + M1)).toEqual([
        local,
        newestLocal,
      ]);

      // 旧 Worker 的覆盖率索引查询仍能读取待发布分钟与原游标。
      expect(
        sql
          .exec(
            `SELECT p.last_time, p.next_rest_at, (SELECT MIN(m.time) FROM minute_candles m
           WHERE m.coin = p.coin AND m.archive = 1 AND m.archived = 0) AS unpublished_from
         FROM minute_archive_progress p WHERE p.coin = ?`,
            "SOL",
          )
          .one(),
      ).toEqual({
        last_time: pending.time,
        next_rest_at: nextRestAt,
        unpublished_from: pending.time,
      });
      expect(
        sql
          .exec(
            "SELECT time, close, archive, archived FROM minute_candles WHERE coin = ? AND time >= ? ORDER BY time",
            "SOL",
            published.time,
          )
          .toArray(),
      ).toEqual([
        { time: pending.time, close: pending.close, archive: 1, archived: 0 },
        { time: local.time, close: local.close, archive: 0, archived: 0 },
        { time: newestLocal.time, close: newestLocal.close, archive: 0, archived: 0 },
      ]);

      // v6 用实测根替换本地行，随后确认封存并回收已发布分钟。
      sql.exec(
        `INSERT INTO minute_candles (coin, time, open, high, low, close, volume, n, archive, archived)
         VALUES ('SOL', ?, ?, ?, ?, ?, ?, ?, 1, 0)
         ON CONFLICT (coin, time) DO UPDATE SET close = excluded.close, archive = excluded.archive
         WHERE minute_candles.archive = 0`,
        newestLocal.time,
        newestLocal.open,
        newestLocal.high,
        newestLocal.low,
        "100.6",
        newestLocal.volume,
        newestLocal.n,
      );
      sql.exec(
        "UPDATE minute_archive_progress SET last_time = ?, last_close = ? WHERE coin = 'SOL'",
        newestLocal.time,
        "100.6",
      );
      expect(
        sql
          .exec(
            `SELECT (SELECT MIN(time) FROM minute_candles
                   WHERE coin = p.coin AND time BETWEEN p.continuous_since AND p.last_time
                     AND archive = 1) AS covered_from,
                p.last_time + ? AS covered_through
         FROM minute_archive_progress p WHERE coin = ?`,
            M1,
            "SOL",
          )
          .one(),
      ).toEqual({ covered_from: pending.time, covered_through: newestLocal.time + M1 });
      sql.exec("UPDATE minute_candles SET archived = 1 WHERE coin = 'SOL' AND archive = 1");
      sql.exec(
        "DELETE FROM minute_candles WHERE time < ? AND (archive = 0 OR archived = 1)",
        newestLocal.time + M1,
      );
      expect(
        sql.exec("SELECT COUNT(*) AS count FROM minute_candles WHERE coin = 'SOL'").one(),
      ).toEqual({ count: 0 });
    });
  });
});
