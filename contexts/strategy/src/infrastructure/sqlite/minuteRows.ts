import type { MinuteArchiveProgress } from "../../application/archive/minuteCollector";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import type { SqlExecutor } from "./sqlStorage";

export const HOUR = TIMEFRAME_MS["1h"];

export interface MinuteRow extends Record<string, string | number | null> {
  time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  n: number | null;
}

export const MINUTE_COLUMNS = "time, open, high, low, close, volume, n";

export function candleOf(row: MinuteRow): ArchiveCandle {
  const { time, open, high, low, close, volume, n } = row;
  return { time, open, high, low, close, volume, ...(n === null ? {} : { n }) };
}

export function coinPath(coin: string): string {
  return "$." + JSON.stringify(coin);
}

export function readMinuteProgress(sql: SqlExecutor, coin: string): MinuteArchiveProgress {
  const { progress } = sql
    .exec<{ progress: string | null }>(
      "SELECT progress -> ? AS progress FROM minute_archive_cursors WHERE id = 1",
      coinPath(coin),
    )
    .one();
  const entry = progress === null ? null : (JSON.parse(progress) as Partial<MinuteArchiveProgress>);
  return {
    cursor: entry?.cursor ?? null,
    close: entry?.close ?? null,
    nextRestAt: entry?.nextRestAt ?? 0,
  };
}

export function saveLocalMinutes(
  sql: SqlExecutor,
  coin: string,
  rows: readonly ArchiveCandle[],
): void {
  if (rows.length === 0) return;
  sql.exec(
    `INSERT INTO minute_candles (coin, ${MINUTE_COLUMNS}, archive, archived)
     SELECT ?, value->>'time', value->>'open', value->>'high', value->>'low', value->>'close',
       value->>'volume', value->>'n', 0, 0
     FROM json_each(?) WHERE true
     ON CONFLICT (coin, time) DO UPDATE SET open = excluded.open, high = excluded.high,
       low = excluded.low, close = excluded.close, volume = excluded.volume, n = excluded.n
     WHERE minute_candles.archive = 0`,
    coin,
    JSON.stringify(rows),
  );
}

// REST 可一次回补最多 5000 根，直接按小时落盘。已收下的实测根优先于后来收到的实测或本地采样。
export function saveArchiveHours(
  sql: SqlExecutor,
  coin: string,
  rows: readonly ArchiveCandle[],
): void {
  if (rows.length === 0) return;
  sql.exec(
    `WITH incoming AS (
       SELECT value AS candle, value->>'time' AS time FROM json_each(?)
     )
     INSERT INTO minute_archive_hours (coin, hour, first_time, candles)
     SELECT ?, i.time - i.time % ?, MIN(i.time), jsonb_group_object(i.time, json_array(json(i.candle)))
     FROM incoming i LEFT JOIN minute_stream_batches s ON s.time = i.time
     WHERE s.candles -> ? IS NULL
     GROUP BY i.time - i.time % ?
     ON CONFLICT (coin, hour) DO UPDATE SET
       first_time = MIN(minute_archive_hours.first_time, excluded.first_time),
       candles = jsonb_patch(excluded.candles, minute_archive_hours.candles)
     WHERE minute_archive_hours.published = 0`,
    JSON.stringify(rows),
    coin,
    HOUR,
    coinPath(coin),
    HOUR,
  );
}

export function readArchiveRows(
  sql: SqlExecutor,
  coin: string,
  from: number,
  to: number,
): ArchiveCandle[] {
  const packed = sql
    .exec<{ candle: string }>(
      `SELECT c.value -> 0 AS candle FROM minute_archive_hours h, json_each(h.candles) c, minute_archive_cursors p
       WHERE h.coin = ? AND h.hour > ? - ? AND h.hour < ?
         AND CAST(c.key AS INTEGER) >= ? AND CAST(c.key AS INTEGER) < ?
         AND (h.published = 0 OR CAST(c.key AS INTEGER) >= p.pruned_before)`,
      coin,
      from,
      HOUR,
      to,
      from,
      to,
    )
    .toArray();
  const streamed = sql
    .exec<{ candle: string | null }>(
      "SELECT candles -> ? -> 0 AS candle FROM minute_stream_batches WHERE time >= ? AND time < ?",
      coinPath(coin),
      from,
      to,
    )
    .toArray();
  const byTime = new Map<number, ArchiveCandle>();
  for (const { candle } of [...streamed, ...packed]) {
    if (candle === null) continue;
    const row = JSON.parse(candle) as ArchiveCandle;
    byTime.set(row.time, row);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

export function firstArchiveMinute(
  sql: SqlExecutor,
  coin: string,
  from: number,
  to: number,
): number | null {
  return sql
    .exec<{ time: number | null }>(
      `SELECT MIN(time) AS time FROM (
       SELECT CASE WHEN h.first_time >= ? AND (h.published = 0 OR h.first_time >= p.pruned_before)
         THEN h.first_time ELSE (
           SELECT MIN(CAST(key AS INTEGER)) FROM json_each(h.candles)
           WHERE CAST(key AS INTEGER) >= ? AND (h.published = 0 OR CAST(key AS INTEGER) >= p.pruned_before)
         ) END AS time
       FROM minute_archive_hours h, minute_archive_cursors p
       WHERE h.coin = ? AND h.hour > ? - ? AND h.first_time < ?
       UNION ALL
       SELECT MIN(time) FROM minute_stream_batches WHERE time >= ? AND time < ? AND candles -> ? IS NOT NULL
     ) WHERE time < ?`,
      from,
      from,
      coin,
      from,
      HOUR,
      to,
      from,
      to,
      coinPath(coin),
      to,
    )
    .one().time;
}
