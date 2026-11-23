import type { SchemaMigration } from "./migrations";

// 行情归档采集 DO（ArchiveCollector，单例）的 schema 迁移：有序数组，🔒 只增不改（apps/strategy 的快照测试守）。
// 表：在采的币、每条序列的游标、任务队列、HL 权重流水（滑动 60 秒窗口）、告警 / 运营事件、已对账的日子。
// v2（SIGLA-1874）：币表记保证金分档（JSON；旧行为 NULL，下次刷新币表时当作「市场参数变了」补写新修订）。
// v3（SIGLA-1877）：有活跃部署的币。v4（SIGLA-1878）：盘中检查——各所有者报上来的监视、拉到 / 采样合成的 1m、各币 1m
// 收录到哪；权重流水记来源。

const COLLECTOR_V1_STATEMENTS = [
  `CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`,
  `CREATE TABLE coins (
    coin TEXT PRIMARY KEY,
    sz_decimals INTEGER NOT NULL,
    max_leverage INTEGER NOT NULL,
    active INTEGER NOT NULL,
    first_seen_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE series (
    coin TEXT NOT NULL,
    kind TEXT NOT NULL,
    interval TEXT NOT NULL,
    first_time INTEGER NOT NULL,
    last_time INTEGER NOT NULL,
    continuous_since INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (coin, kind, interval)
  )`,
  `CREATE TABLE jobs (
    key TEXT PRIMARY KEY,
    job_json TEXT NOT NULL,
    priority INTEGER NOT NULL,
    due_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL
  )`,
  `CREATE INDEX jobs_by_order ON jobs (priority, due_at)`,
  `CREATE TABLE weight_spends (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    weight INTEGER NOT NULL
  )`,
  `CREATE INDEX weight_spends_by_at ON weight_spends (at)`,
  `CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    coin TEXT,
    interval TEXT,
    detail_json TEXT NOT NULL
  )`,
  `CREATE INDEX events_by_at ON events (at)`,
  `CREATE TABLE reconciliations (
    coin TEXT NOT NULL,
    interval TEXT NOT NULL,
    day INTEGER NOT NULL,
    done_at INTEGER NOT NULL,
    PRIMARY KEY (coin, interval, day)
  )`,
];

export const ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    up(sql) {
      for (const statement of COLLECTOR_V1_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 2,
    up(sql) {
      sql.exec("ALTER TABLE coins ADD COLUMN margin_tiers TEXT");
    },
  },
  {
    version: 3,
    up(sql) {
      // 有活跃部署的币，按所有者 DO 登记（SIGLA-1877）。
      sql.exec(`CREATE TABLE deployed_coins (
        owner TEXT NOT NULL,
        coin TEXT NOT NULL,
        PRIMARY KEY (owner, coin)
      )`);
    },
  },
  {
    version: 4,
    up(sql) {
      // 盘中监视：一个部署同时只盯正在走的那一根。below / above 是十进制字符串（NULL = 那一侧没有价位）。
      sql.exec(`CREATE TABLE intrabar_watches (
        owner TEXT NOT NULL,
        deployment_id TEXT NOT NULL,
        coin TEXT NOT NULL,
        bar_from INTEGER NOT NULL,
        bar_to INTEGER NOT NULL,
        below TEXT,
        above TEXT,
        open_pending INTEGER NOT NULL,
        PRIMARY KEY (owner, deployment_id)
      )`);
      // archive：1 = 要写进行情归档（HL 原生 1m，只有 production）；archived：1 = 已写。
      sql.exec(`CREATE TABLE minute_candles (
        coin TEXT NOT NULL,
        time INTEGER NOT NULL,
        open TEXT NOT NULL,
        high TEXT NOT NULL,
        low TEXT NOT NULL,
        close TEXT NOT NULL,
        volume TEXT NOT NULL,
        archive INTEGER NOT NULL,
        archived INTEGER NOT NULL,
        PRIMARY KEY (coin, time)
      )`);
      sql.exec(`CREATE TABLE minute_coverage (
        coin TEXT PRIMARY KEY,
        covered_from INTEGER NOT NULL,
        covered_through INTEGER NOT NULL
      )`);
      // 权重流水记来源：15m 采集与盘中检查记同一本账、分开限额（旧行都是采集）。
      sql.exec("ALTER TABLE weight_spends ADD COLUMN source TEXT NOT NULL DEFAULT 'collection'");
    },
  },
  {
    version: 5,
    up(sql) {
      // SIG-191：币表保留 HL 下标；每分钟一行主 DEX 样本，闭合小时写完 R2 才清理。
      sql.exec(`CREATE TABLE asset_ctx_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        started_at INTEGER NOT NULL,
        universe_json TEXT
      )`);
      sql.exec(`CREATE TABLE asset_ctx_minutes (
        minute_start INTEGER PRIMARY KEY,
        samples_json TEXT NOT NULL,
        archived_at INTEGER
      )`);
    },
  },
  {
    version: 6,
    up(sql) {
      sql.exec("ALTER TABLE minute_candles ADD COLUMN n INTEGER");
      // 旧盘中缓冲仍可用于检查，连续归档由新的 REST 回补确立起点。
      sql.exec("UPDATE minute_candles SET archive = 0, archived = 0 WHERE archive = 1");
      sql.exec(`CREATE INDEX minute_candles_pending ON minute_candles (coin, time)
        WHERE archive = 1 AND archived = 0`);
      sql.exec("CREATE INDEX minute_candles_by_time ON minute_candles (time)");
      sql.exec(`CREATE TABLE minute_archive_progress (
        coin TEXT PRIMARY KEY,
        first_time INTEGER,
        last_time INTEGER,
        continuous_since INTEGER,
        last_close TEXT,
        next_rest_at INTEGER NOT NULL DEFAULT 0
      )`);
    },
  },
  {
    version: 7,
    up(sql) {
      // SIG-224：行情流每分钟跨币合写，封存与回补按币小时打包。
      // 发布回滚只换 Worker：保留 v6 表、索引与游标，让旧 Worker 可继续采集。
      sql.exec(`CREATE TABLE minute_stream_batches (
        time INTEGER PRIMARY KEY,
        candles BLOB NOT NULL
      )`);
      sql.exec(`CREATE TABLE minute_archive_hours (
        coin TEXT NOT NULL,
        hour INTEGER NOT NULL,
        first_time INTEGER NOT NULL,
        candles BLOB NOT NULL,
        published INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (coin, hour)
      ) WITHOUT ROWID`);
      sql.exec(`CREATE TABLE minute_archive_cursors (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        progress BLOB NOT NULL,
        pruned_before INTEGER NOT NULL DEFAULT 0
      )`);
      sql.exec(`INSERT INTO minute_archive_cursors (id, progress)
        SELECT 1, jsonb_group_object(coin, json_object(
          'cursor', CASE WHEN first_time IS NOT NULL AND last_time IS NOT NULL AND continuous_since IS NOT NULL
            THEN json_object('first', first_time, 'last', last_time, 'continuousSince', continuous_since) END,
          'close', last_close, 'nextRestAt', next_rest_at))
        FROM minute_archive_progress`);
      sql.exec(`INSERT INTO minute_archive_hours (coin, hour, first_time, candles, published)
        SELECT coin, time - time % 3600000, MIN(time), jsonb_group_object(time, json_array(json_patch(
          json_object('time', time, 'open', open, 'high', high, 'low', low, 'close', close, 'volume', volume),
          json_object('n', n)))), MIN(archived)
        FROM minute_candles WHERE archive = 1 GROUP BY coin, time - time % 3600000`);
    },
  },
];
