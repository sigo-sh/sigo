import { OUTBOX_SCHEMA_MIGRATION } from "@sigla/durable-work";

import type { SqlExecutor } from "./sqlStorage";

// StrategyOwner DO 的 schema 迁移（ADR-0227 第 2 条）：有序数组，🔒 只增不改（apps/strategy 的快照测试守）。
// 优先加列 / 加表；已发布版本的 SQL 一个字都不许动。
// v2（SIGLA-1875）：回测记请求的区间与结果复用的键；大块结果改存 R2，`outcome_json` 只存报告摘要。
// v3（SIGLA-1870）：用户脚本进沙箱——版本加转译产物与来源（v1 的 `template_id` 是 NOT NULL，用户写的版本存空串，来源看
// `origin_kind`；v1/v2 的旧行两列都是 NULL = 官方模板、产物读时现转译）；按 UTC 日记沙箱里打包了哪些版本。
// v7（SIGLA-2187）：版本与部署记出处（Bot + 对话，或所有者自己）；旧行三列都是 NULL = 出处不明，不回填。
// v8（SIG-122）：事务 outbox 表（`@sigla/durable-work`，ADR-0330 §2）——模拟部署的推送意图与状态变更同一事务入表，alarm 投出。
// v10（SIG-202）：观察点库——自定义观察点按修订只追加；策略版本钉住的副本在版本的 `definition_json` 里，不引用这张表。

export interface SchemaMigration {
  readonly version: number;
  up(sql: SqlExecutor): void;
}

const SCHEMA_V1_STATEMENTS = [
  `CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`,
  `CREATE TABLE scripts (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE versions (
    id TEXT PRIMARY KEY,
    script_id TEXT NOT NULL REFERENCES scripts (id),
    number INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    dsl_version INTEGER NOT NULL,
    source TEXT NOT NULL,
    template_id TEXT NOT NULL,
    params_json TEXT NOT NULL,
    UNIQUE (script_id, number)
  )`,
  // 策略版本不可修改（spec §1）：库层再兜一道，任何 UPDATE 都中止。
  `CREATE TRIGGER versions_immutable BEFORE UPDATE ON versions
  BEGIN
    SELECT RAISE(ABORT, 'strategy versions are immutable');
  END`,
  `CREATE TABLE run_configs (
    id TEXT PRIMARY KEY,
    script_id TEXT NOT NULL REFERENCES scripts (id),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    config_json TEXT NOT NULL
  )`,
  `CREATE INDEX run_configs_by_script ON run_configs (script_id, created_at)`,
  `CREATE TABLE backtests (
    id TEXT PRIMARY KEY,
    version_id TEXT NOT NULL REFERENCES versions (id),
    run_config_id TEXT NOT NULL REFERENCES run_configs (id),
    config_json TEXT NOT NULL,
    range_from INTEGER NOT NULL,
    range_to INTEGER NOT NULL,
    data_revision INTEGER,
    engine_version TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    status TEXT NOT NULL,
    outcome_json TEXT NOT NULL
  )`,
];

const SCHEMA_V2_STATEMENTS = [
  "ALTER TABLE backtests ADD COLUMN requested_from INTEGER",
  "ALTER TABLE backtests ADD COLUMN requested_to INTEGER",
  "ALTER TABLE backtests ADD COLUMN reuse_key TEXT",
  "CREATE INDEX backtests_by_reuse_key ON backtests (reuse_key, created_at)",
  "CREATE INDEX backtests_by_created_at ON backtests (created_at)",
];

const SCHEMA_V3_STATEMENTS = [
  "ALTER TABLE versions ADD COLUMN compiled TEXT",
  "ALTER TABLE versions ADD COLUMN origin_kind TEXT",
  // 所有者当天（UTC 日起点）用到的版本：同一天的这些版本打包进同一个 Dynamic Worker（ADR-0227 第 3 条）。
  `CREATE TABLE sandbox_bundle_versions (
    day INTEGER NOT NULL,
    version_id TEXT NOT NULL REFERENCES versions (id),
    PRIMARY KEY (day, version_id)
  )`,
];

const SCHEMA_V4_STATEMENTS = [
  // 模拟部署（SIGLA-1877）：运行配置在启动时拍快照（之后改运行配置不影响部署）；两根之间的引擎状态存成快照。
  `CREATE TABLE deployments (
    id TEXT PRIMARY KEY,
    script_id TEXT NOT NULL REFERENCES scripts (id),
    version_id TEXT NOT NULL REFERENCES versions (id),
    run_config_id TEXT NOT NULL REFERENCES run_configs (id),
    config_json TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    stopped_at INTEGER,
    cursor INTEGER NOT NULL,
    last_close TEXT NOT NULL,
    next_run_at INTEGER,
    snapshot_json TEXT NOT NULL
  )`,
  "CREATE INDEX deployments_by_next_run ON deployments (status, next_run_at)",
  // 成交 / 平仓 / 没成交的单子 / 求值出错，按发生先后编号，只追加。
  `CREATE TABLE deployment_events (
    deployment_id TEXT NOT NULL REFERENCES deployments (id),
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    time INTEGER NOT NULL,
    event_json TEXT NOT NULL,
    PRIMARY KEY (deployment_id, seq)
  )`,
  `CREATE TABLE deployment_equity (
    deployment_id TEXT NOT NULL REFERENCES deployments (id),
    time INTEGER NOT NULL,
    equity TEXT NOT NULL,
    buy_and_hold TEXT NOT NULL,
    PRIMARY KEY (deployment_id, time)
  )`,
];

const SCHEMA_V5_STATEMENTS = [
  // 模拟部署的生命周期（SIGLA-1879）：暂停 / 停止原因、回撤上限与最高权益、连续出错、静音、上次推进用的引擎版本。
  // v4 的旧行这几列为 NULL：最高权益按初始资金、引擎版本按 2026.11.2.1 读（SIGLA-1877 写下它们时的版本）。
  "ALTER TABLE deployments ADD COLUMN pause_reason TEXT",
  "ALTER TABLE deployments ADD COLUMN stop_reason TEXT",
  "ALTER TABLE deployments ADD COLUMN max_drawdown_pct TEXT",
  "ALTER TABLE deployments ADD COLUMN peak_equity TEXT",
  "ALTER TABLE deployments ADD COLUMN consecutive_errors INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE deployments ADD COLUMN muted INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE deployments ADD COLUMN engine_version TEXT",
  // 所有者级的少量状态（键值）：上次查所有者最近活跃时间的时刻等。
  "CREATE TABLE owner_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
];

const SCHEMA_V7_STATEMENTS = [
  "ALTER TABLE versions ADD COLUMN provenance_kind TEXT CHECK (provenance_kind IN ('bot', 'user'))",
  "ALTER TABLE versions ADD COLUMN bot_id TEXT",
  "ALTER TABLE versions ADD COLUMN thread_id TEXT",
  "ALTER TABLE deployments ADD COLUMN provenance_kind TEXT CHECK (provenance_kind IN ('bot', 'user'))",
  "ALTER TABLE deployments ADD COLUMN bot_id TEXT",
  "ALTER TABLE deployments ADD COLUMN thread_id TEXT",
];

const SCHEMA_V10_STATEMENTS = [
  `CREATE TABLE custom_observation_revisions (
    observation_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    output TEXT NOT NULL,
    inputs_json TEXT NOT NULL,
    code TEXT NOT NULL,
    provenance_kind TEXT CHECK (provenance_kind IN ('bot', 'user')),
    bot_id TEXT,
    thread_id TEXT,
    PRIMARY KEY (observation_id, revision)
  )`,
  // 修订不可修改（同策略版本）：要改就追加新修订。
  `CREATE TRIGGER custom_observation_revisions_immutable BEFORE UPDATE ON custom_observation_revisions
  BEGIN
    SELECT RAISE(ABORT, 'custom observation revisions are immutable');
  END`,
];

export const STRATEGY_SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  {
    version: 1,
    up(sql) {
      for (const statement of SCHEMA_V1_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 2,
    up(sql) {
      for (const statement of SCHEMA_V2_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 3,
    up(sql) {
      for (const statement of SCHEMA_V3_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 4,
    up(sql) {
      for (const statement of SCHEMA_V4_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 5,
    up(sql) {
      for (const statement of SCHEMA_V5_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 6,
    up(sql) {
      sql.exec(
        "ALTER TABLE deployments ADD COLUMN mode TEXT NOT NULL DEFAULT 'paper' CHECK (mode IN ('paper', 'live'))",
      );
      sql.exec(`CREATE TRIGGER deployment_mode_immutable BEFORE UPDATE OF mode ON deployments
        WHEN OLD.mode != NEW.mode BEGIN SELECT RAISE(ABORT, 'deployment mode is immutable'); END`);
    },
  },
  {
    version: 7,
    up(sql) {
      for (const statement of SCHEMA_V7_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 8,
    up(sql) {
      for (const statement of OUTBOX_SCHEMA_MIGRATION) sql.exec(statement);
    },
  },
  {
    version: 9,
    up(sql) {
      sql.exec("ALTER TABLE versions ADD COLUMN definition_json TEXT");
    },
  },
  {
    version: 10,
    up(sql) {
      for (const statement of SCHEMA_V10_STATEMENTS) sql.exec(statement);
    },
  },
  {
    version: 11,
    up(sql) {
      sql.exec("ALTER TABLE scripts ADD COLUMN deleted_at INTEGER");
    },
  },
];
