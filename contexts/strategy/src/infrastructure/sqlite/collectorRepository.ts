import { z } from "zod";

import {
  ARCHIVE_EVENT_KINDS,
  type ArchiveEvent,
  type CollectorStateRepository,
  type StoredJob,
} from "../../application/archive/ports";
import { AGGREGATED_INTERVALS } from "../../domain/archive/aggregation";
import { jobKey, type CollectionJob } from "../../domain/archive/collectionJobs";
import type { SeriesCursor, SeriesId } from "../../domain/archive/coverage";
import { WEIGHT_WINDOW_MS } from "../../domain/archive/throttle";
import type { MarketSpec } from "../../domain/value-objects/marketData";
import {
  ARCHIVED_TIMEFRAMES,
  isArchivedTimeframe,
  isTimeframe,
} from "../../domain/value-objects/timeframe";
import type { SqlExecutor } from "./sqlStorage";

/** 事件详情：只放计数、时刻、币种这类元数据（不含用户信息）。 */
const EventDetailSchema = z.record(z.string(), z.unknown());

// 采集 DO（单例）的 SQLite 仓储：币表、序列游标、任务队列、HL 权重流水、事件。全部同步（DO SQLite）。

/** 事件只留最近这么多条（足够回看几天的告警；更久的看 Workers Logs）。 */
const EVENT_RETENTION = 2000;

const coin = z.string().min(1).max(20);
const JobSchema: z.ZodType<CollectionJob> = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("universe") }),
  z.strictObject({ kind: z.literal("candles"), coin, interval: z.enum(ARCHIVED_TIMEFRAMES) }),
  z.strictObject({ kind: z.literal("funding"), coin }),
  z.strictObject({
    kind: z.literal("enrich"),
    coin,
    interval: z.enum(ARCHIVED_TIMEFRAMES).nullable(),
    from: z.number().int().min(0),
    through: z.number().int().min(0),
  }),
  z.strictObject({
    kind: z.literal("reconcile"),
    coin,
    interval: z.enum(AGGREGATED_INTERVALS),
    day: z.number().int(),
  }),
]);

interface CoinRow extends Record<string, string | number | null> {
  coin: string;
  sz_decimals: number;
  max_leverage: number;
  /** 保证金分档的 JSON（v2 迁移前写下的行为 NULL）。 */
  margin_tiers: string | null;
  active: number;
}

/** 分档在币表里的存法（JSON）。 */
function tiersColumn(market: MarketSpec): string {
  return JSON.stringify(market.marginTiers);
}

/** 市场参数与币表那一行是否一致。 */
function sameMarket(row: CoinRow, market: MarketSpec): boolean {
  return (
    row.sz_decimals === market.szDecimals &&
    row.max_leverage === market.maxLeverage &&
    row.margin_tiers === tiersColumn(market)
  );
}

interface SeriesRow extends Record<string, string | number> {
  coin: string;
  kind: string;
  interval: string;
  first_time: number;
  last_time: number;
  continuous_since: number;
}

interface JobRow extends Record<string, string | number> {
  key: string;
  job_json: string;
  priority: number;
  due_at: number;
  attempts: number;
}

interface EventRow extends Record<string, string | number | null> {
  at: number;
  kind: string;
  coin: string | null;
  interval: string | null;
  detail_json: string;
}

function seriesKey(id: SeriesId): { readonly kind: string; readonly interval: string } {
  return id.kind === "funding"
    ? { kind: "funding", interval: "" }
    : { kind: "candles", interval: id.interval };
}

function seriesIdOf(row: SeriesRow): SeriesId | null {
  if (row.kind === "funding") return { kind: "funding" };
  return isArchivedTimeframe(row.interval) ? { kind: "candles", interval: row.interval } : null;
}

function cursorOf(row: SeriesRow): SeriesCursor {
  return { first: row.first_time, last: row.last_time, continuousSince: row.continuous_since };
}

function jobOf(row: JobRow): StoredJob {
  return {
    key: row.key,
    job: JobSchema.parse(JSON.parse(row.job_json)),
    priority: row.priority,
    dueAt: row.due_at,
    attempts: row.attempts,
  };
}

export function createSqliteCollectorRepository(sql: SqlExecutor): CollectorStateRepository {
  const knownMarkets = () =>
    new Map(
      sql
        .exec<CoinRow>("SELECT coin, sz_decimals, max_leverage, margin_tiers, active FROM coins")
        .toArray()
        .map((row) => [row.coin, row]),
    );
  return {
    activeCoins() {
      return sql
        .exec<{ coin: string }>("SELECT coin FROM coins WHERE active = 1 ORDER BY coin")
        .toArray()
        .map((row) => row.coin);
    },

    diffMarkets(markets) {
      const known = knownMarkets();
      const added: string[] = [];
      const changed: string[] = [];
      for (const market of markets) {
        const row = known.get(market.coin);
        if (row === undefined) added.push(market.coin);
        else if (!sameMarket(row, market)) changed.push(market.coin);
      }
      return { added, changed };
    },

    syncMarkets(markets, now) {
      const known = knownMarkets();
      for (const market of markets) {
        const row = known.get(market.coin);
        if (row === undefined) {
          sql.exec(
            `INSERT INTO coins (coin, sz_decimals, max_leverage, margin_tiers, active, first_seen_at, updated_at)
             VALUES (?, ?, ?, ?, 1, ?, ?)`,
            market.coin,
            market.szDecimals,
            market.maxLeverage,
            tiersColumn(market),
            now,
            now,
          );
        } else if (!sameMarket(row, market) || row.active !== 1) {
          sql.exec(
            `UPDATE coins SET sz_decimals = ?, max_leverage = ?, margin_tiers = ?, active = 1, updated_at = ?
             WHERE coin = ?`,
            market.szDecimals,
            market.maxLeverage,
            tiersColumn(market),
            now,
            market.coin,
          );
        }
      }
      const listed = new Set(markets.map((market) => market.coin));
      for (const [name, row] of known) {
        if (!listed.has(name) && row.active === 1) {
          sql.exec("UPDATE coins SET active = 0, updated_at = ? WHERE coin = ?", now, name);
        }
      }
    },

    series(coinName, id) {
      const { kind, interval } = seriesKey(id);
      const [row] = sql
        .exec<SeriesRow>(
          "SELECT * FROM series WHERE coin = ? AND kind = ? AND interval = ?",
          coinName,
          kind,
          interval,
        )
        .toArray();
      return row === undefined ? null : cursorOf(row);
    },

    saveSeries(coinName, id, cursor, now) {
      const { kind, interval } = seriesKey(id);
      sql.exec(
        `INSERT INTO series (coin, kind, interval, first_time, last_time, continuous_since, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (coin, kind, interval) DO UPDATE SET
           first_time = excluded.first_time,
           last_time = excluded.last_time,
           continuous_since = excluded.continuous_since,
           updated_at = excluded.updated_at`,
        coinName,
        kind,
        interval,
        cursor.first,
        cursor.last,
        cursor.continuousSince,
        now,
      );
    },

    allSeries() {
      return sql
        .exec<SeriesRow>("SELECT * FROM series ORDER BY coin, kind, interval")
        .toArray()
        .flatMap((row) => {
          const id = seriesIdOf(row);
          return id === null ? [] : [{ coin: row.coin, id, cursor: cursorOf(row) }];
        });
    },

    enqueue(jobs, options) {
      for (const scheduled of jobs) {
        sql.exec(
          `INSERT INTO jobs (key, job_json, priority, due_at, attempts) VALUES (?, ?, ?, ?, 0)
           ON CONFLICT (key) DO UPDATE SET
             priority = MIN(priority, excluded.priority),
             due_at = MIN(due_at, excluded.due_at) WHERE ? = 0`,
          jobKey(scheduled.job),
          JSON.stringify(scheduled.job),
          scheduled.priority,
          scheduled.dueAt,
          options?.keepExisting ? 1 : 0,
        );
      }
    },

    nextDueJob(now) {
      const [row] = sql
        .exec<JobRow>(
          "SELECT * FROM jobs WHERE due_at <= ? ORDER BY priority, due_at, key LIMIT 1",
          now,
        )
        .toArray();
      return row === undefined ? null : jobOf(row);
    },

    earliestDue(beforePriority) {
      const row = sql
        .exec<{ due: number | null }>(
          "SELECT MIN(due_at) AS due FROM jobs WHERE priority < ?",
          beforePriority ?? Number.MAX_SAFE_INTEGER,
        )
        .one();
      return row.due;
    },

    pendingJob(key) {
      const row = sql.exec<JobRow>("SELECT * FROM jobs WHERE key = ?", key).toArray()[0];
      return row === undefined ? null : jobOf(row);
    },

    completeJob(key) {
      sql.exec("DELETE FROM jobs WHERE key = ?", key);
    },

    isReconciled(coinName, interval, day) {
      const [row] = sql
        .exec<{ day: number }>(
          "SELECT day FROM reconciliations WHERE coin = ? AND interval = ? AND day = ?",
          coinName,
          interval,
          day,
        )
        .toArray();
      return row !== undefined;
    },

    markReconciled(coinName, interval, day, now) {
      sql.exec(
        "INSERT OR REPLACE INTO reconciliations (coin, interval, day, done_at) VALUES (?, ?, ?, ?)",
        coinName,
        interval,
        day,
        now,
      );
    },

    rescheduleJob(key, dueAt, attempts, job) {
      sql.exec(
        "UPDATE jobs SET due_at = ?, attempts = ?, job_json = COALESCE(?, job_json) WHERE key = ?",
        dueAt,
        attempts,
        job === undefined ? null : JSON.stringify(job),
        key,
      );
    },

    spendsSince(since) {
      return sql
        .exec<{ at: number; weight: number; source: string }>(
          "SELECT at, weight, source FROM weight_spends WHERE at > ? ORDER BY at",
          since,
        )
        .toArray()
        .map((row) => ({
          at: row.at,
          weight: row.weight,
          source:
            row.source === "intrabar" ||
            row.source === "account" ||
            row.source === "predictedFundings" ||
            row.source === "minuteArchive" ||
            row.source === "minuteFeed"
              ? row.source
              : "collection",
        }));
    },

    recordSpend(spend) {
      const { id } = sql
        .exec<{ id: number }>(
          "INSERT INTO weight_spends (at, weight, source) VALUES (?, ?, ?) RETURNING id",
          spend.at,
          spend.weight,
          spend.source,
        )
        .one();
      sql.exec("DELETE FROM weight_spends WHERE at <= ?", spend.at - 2 * WEIGHT_WINDOW_MS);
      return id;
    },

    settleSpend(id, weight) {
      sql.exec("UPDATE weight_spends SET weight = ? WHERE id = ?", weight, id);
    },

    recordEvent(event: ArchiveEvent) {
      sql.exec(
        "INSERT INTO events (at, kind, coin, interval, detail_json) VALUES (?, ?, ?, ?, ?)",
        event.at,
        event.kind,
        event.coin,
        event.interval,
        JSON.stringify(event.detail),
      );
      sql.exec("DELETE FROM events WHERE id <= (SELECT MAX(id) FROM events) - ?", EVENT_RETENTION);
    },

    recentEvents(limit) {
      return sql
        .exec<EventRow>(
          "SELECT at, kind, coin, interval, detail_json FROM events ORDER BY id DESC LIMIT ?",
          limit,
        )
        .toArray()
        .flatMap((row) => {
          // 库里读出来的是未校验的字符串 / JSON：认不出的事件种类（旧版本写的）跳过，详情形状不对当空。
          const kind = ARCHIVE_EVENT_KINDS.find((item) => item === row.kind);
          if (kind === undefined) return [];
          const detail = EventDetailSchema.safeParse(JSON.parse(row.detail_json));
          const event: ArchiveEvent = {
            at: row.at,
            kind,
            coin: row.coin,
            interval:
              row.interval === "1m" || (row.interval !== null && isTimeframe(row.interval))
                ? row.interval
                : null,
            detail: detail.success ? detail.data : {},
          };
          return [event];
        });
    },
  };
}
