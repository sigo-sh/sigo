import type {
  MinuteArchiveBuffer,
  MinuteArchiveState,
  MinuteArchiveUpdate,
} from "../../application/archive/minuteCollector";
import { bucketStart } from "../../domain/archive/aggregation";
import type { SeriesCursor } from "../../domain/archive/coverage";
import { MINUTE_MS } from "../../domain/archive/intrabarWatch";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { HOUR, readArchiveRows, readMinuteProgress, saveArchiveHours } from "./minuteRows";
import type { StrategyStorage } from "./sqlStorage";

export function createSqliteMinuteArchive(storage: StrategyStorage): MinuteArchiveBuffer {
  const { sql } = storage;

  function saveProgress(patch: Record<string, unknown>): void {
    sql.exec(
      "UPDATE minute_archive_cursors SET progress = jsonb_patch(progress, ?) WHERE id = 1",
      JSON.stringify(patch),
    );
  }

  function advance(updates: readonly MinuteArchiveUpdate[]): void {
    saveProgress(
      Object.fromEntries(
        updates.map(({ coin, cursor }) => {
          const row = readArchiveRows(sql, coin, cursor.last, cursor.last + 1)[0];
          if (row === undefined) throw new Error("1m archive cursor has no candle");
          return [coin, { cursor, close: row.close }];
        }),
      ),
    );
  }

  function compact(before: number): void {
    storage.transactionSync(() => {
      // 已结束的分钟批次独立于 R2 成败合并，近期读路径只需扫描当前小时的跨币批次。
      sql.exec(
        `INSERT INTO minute_archive_hours (coin, hour, first_time, candles)
         SELECT c.key, s.time - s.time % ?, MIN(s.time), jsonb_group_object(s.time, json(c.value))
         FROM minute_stream_batches s, json_each(s.candles) c
         WHERE s.time < ? GROUP BY c.key, s.time - s.time % ?
         ON CONFLICT (coin, hour) DO UPDATE SET
           first_time = MIN(minute_archive_hours.first_time, excluded.first_time),
           candles = jsonb_patch(excluded.candles, minute_archive_hours.candles)
         WHERE minute_archive_hours.published = 0`,
        HOUR,
        before,
        HOUR,
      );
      sql.exec("DELETE FROM minute_stream_batches WHERE time < ?", before);
    });
  }

  return {
    progress: (coin) => readMinuteProgress(sql, coin),
    save(coin, cursor, rows) {
      storage.transactionSync(() => {
        saveArchiveHours(sql, coin, rows);
        advance([{ coin, cursor, rows }]);
      });
    },
    saveStream(updates) {
      if (updates.length === 0) return;
      // 数组让 jsonb_patch 整根取其第一次收录的值，连缺失的 n 字段也保留。
      const batches = new Map<number, Map<string, readonly [ArchiveCandle]>>();
      for (const { coin, rows } of updates) {
        for (const row of rows) {
          const batch = batches.get(row.time) ?? new Map<string, readonly [ArchiveCandle]>();
          batch.set(coin, [row]);
          batches.set(row.time, batch);
        }
      }
      storage.transactionSync(() => {
        for (const [time, batch] of batches) {
          sql.exec(
            `INSERT INTO minute_stream_batches (time, candles) VALUES (?, jsonb(?))
             ON CONFLICT (time) DO UPDATE SET candles = jsonb_patch(excluded.candles, minute_stream_batches.candles)`,
            time,
            JSON.stringify(Object.fromEntries(batch)),
          );
        }
        advance(updates);
      });
    },
    deferRest(coin, nextRestAt) {
      saveProgress({ [coin]: { nextRestAt } });
    },
    pending(before, limit) {
      // 即便截止点落在小时中间，也要先合并整个候选小时。
      const hour = bucketStart(before, "1h");
      compact(before > hour ? hour + HOUR : hour);
      // 游标越过小时末尾才封存，R2 丢回执也能重试同一个对象。
      return sql
        .exec<{ coin: string; hour: number; rows: string }>(
          `SELECT h.coin, h.hour, json(h.candles) AS rows
           FROM minute_archive_hours h, minute_archive_cursors p
           WHERE h.published = 0 AND h.first_time < ?
             AND h.hour + ? <= (p.progress -> ('$.' || json_quote(h.coin)) -> 'cursor' ->> 'last') + ?
           ORDER BY h.hour DESC, h.coin LIMIT ?`,
          before,
          HOUR,
          MINUTE_MS,
          limit,
        )
        .toArray()
        .map(({ coin, hour, rows }) => ({
          coin,
          hour,
          rows: Object.values(JSON.parse(rows) as Record<string, readonly [ArchiveCandle]>)
            .map(([row]) => row)
            .sort((a, b) => a.time - b.time),
        }));
    },
    states() {
      return sql
        .exec<{ coin: string; cursor: string; unpublished_from: number | null }>(
          `WITH unpublished AS (
             SELECT coin, first_time AS time FROM minute_archive_hours WHERE published = 0
             UNION ALL
             SELECT c.key, s.time FROM minute_stream_batches s, json_each(s.candles) c
           ), oldest AS (
             SELECT coin, MIN(time) AS time FROM unpublished GROUP BY coin
           )
           SELECT p.key AS coin, p.value -> 'cursor' AS cursor, o.time AS unpublished_from
           FROM minute_archive_cursors, json_each(progress) p LEFT JOIN oldest o ON o.coin = p.key
           WHERE p.value ->> 'cursor' IS NOT NULL ORDER BY p.key`,
        )
        .toArray()
        .map((row): MinuteArchiveState => ({
          coin: row.coin,
          cursor: JSON.parse(row.cursor) as SeriesCursor,
          unpublishedFrom: row.unpublished_from,
        }));
    },
    recentRows: (coin, from, to) => readArchiveRows(sql, coin, from, to),
    markPublished(coin, hour) {
      sql.exec(
        "UPDATE minute_archive_hours SET published = 1 WHERE coin = ? AND hour = ? AND published = 0",
        coin,
        hour,
      );
    },
  };
}
