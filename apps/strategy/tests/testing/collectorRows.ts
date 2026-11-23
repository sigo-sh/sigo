import {
  AssetCtxCollector,
  captureMinuteStream,
  createSqliteAssetCtxRepository,
  createSqliteIntrabarRepository,
  createSqliteMinuteArchive,
  createSqlitePredictedFundingBuffer,
  type SqlExecutor,
  type StrategyStorage,
} from "@sigla/strategy/server";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 10, 20);
const COINS = Array.from({ length: 179 }, (_, index) => `COIN${index}`);

function candle(time: number) {
  return {
    time,
    open: "100.001",
    high: "101.012",
    low: "99.123",
    close: "100.04",
    volume: "3.2",
    n: 7,
  };
}

function measuredSql(sql: SqlStorage) {
  let written = 0;
  const executor: SqlExecutor = {
    exec<Row extends Record<string, SqlStorageValue>>(
      query: string,
      ...bindings: SqlStorageValue[]
    ) {
      const cursor = sql.exec<Row>(query, ...bindings);
      written += cursor.rowsWritten;
      return cursor;
    },
  };
  return { executor, written: () => written };
}

// 在真实内置 SQLite 上以 179 币推进模拟时钟，分别统计采集、封存和清理。
export function measureMinuteRows(storage: DurableObjectStorage, hours: number) {
  const count = measuredSql(storage.sql);
  const measured: StrategyStorage = {
    sql: count.executor,
    transactionSync: (fn) => storage.transactionSync(fn),
  };
  const buffer = createSqliteMinuteArchive(measured);
  const intrabar = createSqliteIntrabarRepository(measured);
  const seed = candle(START - MINUTE);
  for (const coin of COINS) {
    buffer.save(coin, { first: seed.time, last: seed.time, continuousSince: seed.time }, [seed]);
    buffer.markPublished(coin, START - HOUR);
  }
  intrabar.pruneMinutes(START);
  const samples = [];
  for (let hour = START; hour < START + hours * HOUR; hour += HOUR) {
    const startWrites = count.written();
    for (let time = hour; time < hour + HOUR; time += MINUTE) {
      captureMinuteStream(
        {
          buffer,
          state: { activeCoins: () => COINS, recordEvent: () => undefined },
          stream: { bars: () => ({ liveSince: START, bars: new Map([[time, candle(time)]]) }) },
        },
        time + MINUTE + 5_000,
      );
    }
    const captured = count.written();
    let chunks = 0;
    for (
      let pending = buffer.pending(hour + HOUR, 12);
      pending.length > 0;
      pending = buffer.pending(hour + HOUR, 12)
    ) {
      for (const { coin, hour: chunkHour, rows } of pending) {
        if (rows.length !== 60) throw new Error("预期封存一小时的 60 根 1m");
        buffer.markPublished(coin, chunkHour);
        chunks += 1;
      }
    }
    if (chunks !== COINS.length) throw new Error("预期每个币各封存一份小时块");
    const published = count.written();
    for (let before = hour + MINUTE; before <= hour + HOUR; before += MINUTE) {
      intrabar.pruneMinutes(before);
    }
    samples.push([captured - startWrites, published - captured, count.written() - published]);
  }
  return samples;
}

export async function measureOtherRows(storage: DurableObjectStorage, hours: number) {
  const count = measuredSql(storage.sql);
  let now = START;
  const assetCtx = new AssetCtxCollector({
    state: createSqliteAssetCtxRepository(count.executor),
    writer: { writeHour: () => Promise.resolve() },
    now: () => now,
  });
  assetCtx.setUniverse(COINS);
  const frame = COINS.map(() => ["123.456", "100.0", "101.0", "-0.01", "456.789"] as const);
  const kv = storage.kv;
  let puts = 0;
  let deletes = 0;
  const funding = createSqlitePredictedFundingBuffer({
    kv: {
      get: (key) => kv.get(key),
      list: (options) => kv.list(options),
      put(key, value) {
        kv.put(key, value);
        puts += 1;
      },
      delete(key) {
        const deleted = kv.delete(key);
        if (deleted) deletes += 1;
        return deleted;
      },
    },
    transactionSync: (fn) => storage.transactionSync(fn),
  });
  const samples = [];
  for (let hour = START; hour < START + (hours + 1) * HOUR; hour += HOUR) {
    const before = [count.written(), puts, deletes];
    for (let time = hour; time < hour + HOUR; time += MINUTE) {
      for (let offset = 0; offset < MINUTE; offset += 15_000) {
        now = time + offset;
        assetCtx.record(frame);
      }
      const progress = { attemptedAt: time, failures: 0 };
      funding.saveProgress(progress);
      funding.saveSample(
        time,
        COINS.map((coin) => [
          coin,
          [["HlPerp", { fundingRate: "0.0001", nextFundingTime: hour + HOUR }]],
        ]),
      );
      funding.saveProgress(progress);
    }
    now = hour + HOUR;
    await assetCtx.flush();
    funding.sealOldestHour(now);
    for (
      let pending = funding.pendingChunks(12);
      pending.length > 0;
      pending = funding.pendingChunks(12)
    ) {
      for (const { id } of pending) funding.acknowledgeChunk(id);
    }
    if (hour > START)
      samples.push([count.written(), puts, deletes].map((total, index) => total - before[index]!));
  }
  return samples;
}
