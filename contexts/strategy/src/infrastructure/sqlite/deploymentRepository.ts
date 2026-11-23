import type { DeploymentListFilter, DeploymentRepository } from "../../application/ports";
import type { EquityPoint } from "../../domain/calculators/backtestSummary";
import type { EngineSnapshot } from "../../domain/engine/session";
import type {
  Deployment,
  DeploymentEvent,
  DeploymentMode,
  DeploymentStatus,
  PauseReason,
  StopReason,
} from "../../domain/entities/deployment";
import type { LiveOpenSpend } from "../../domain/live/openBudget";
import { RunConfigSchema } from "../../domain/value-objects/runConfig";
import { provenanceOf, provenanceValues, type ProvenanceRow } from "./provenanceColumns";
import type { SqlExecutor, StrategyStorage } from "./sqlStorage";

// 模拟部署的 SQLite 仓储（SIGLA-1877 / SIGLA-1879，所有者 DO 内）。部署变了要写的东西（部署行、快照、事件、权益点）放进
// 同一个事务。

/** v4 的旧行（SIGLA-1877）没有引擎版本：写下它们时的版本。 */
const LEGACY_ENGINE_VERSION = "2026.11.2.1";

interface DeploymentRow extends Record<string, string | number | null>, ProvenanceRow {
  id: string;
  mode: DeploymentMode;
  script_id: string;
  version_id: string;
  run_config_id: string;
  config_json: string;
  status: DeploymentStatus;
  pause_reason: PauseReason | null;
  stop_reason: StopReason | null;
  started_at: number;
  stopped_at: number | null;
  cursor: number;
  last_close: string;
  next_run_at: number | null;
  max_drawdown_pct: string | null;
  peak_equity: string | null;
  consecutive_errors: number;
  muted: number;
  engine_version: string | null;
}

interface EquityRow extends Record<string, string | number> {
  time: number;
  equity: string;
  buy_and_hold: string;
}

/** 部署行的列（不含快照：快照只在推进 / 改状态时读）。 */
const DEPLOYMENT_COLUMNS = [
  "id",
  "mode",
  "script_id",
  "version_id",
  "run_config_id",
  "config_json",
  "status",
  "pause_reason",
  "stop_reason",
  "started_at",
  "stopped_at",
  "cursor",
  "last_close",
  "next_run_at",
  "max_drawdown_pct",
  "peak_equity",
  "consecutive_errors",
  "muted",
  "engine_version",
  // 出处（SIGLA-2187）：启动时写下，之后每次 save 原样写回
  "provenance_kind",
  "bot_id",
  "thread_id",
] as const;

const SELECT_COLUMNS = DEPLOYMENT_COLUMNS.join(", ");

function deploymentOf(row: DeploymentRow): Deployment {
  const config = RunConfigSchema.parse(JSON.parse(row.config_json));
  return {
    id: row.id,
    mode: row.mode,
    scriptId: row.script_id,
    versionId: row.version_id,
    runConfigId: row.run_config_id,
    config,
    status: row.status,
    pauseReason: row.pause_reason,
    stopReason: row.status === "stopped" ? (row.stop_reason ?? "user") : null,
    startedAt: row.started_at,
    stoppedAt: row.stopped_at,
    cursor: row.cursor,
    lastClose: row.last_close,
    nextRunAt: row.next_run_at,
    maxDrawdownPct: row.max_drawdown_pct,
    peakEquity: row.peak_equity ?? config.initialCapital,
    consecutiveErrors: row.consecutive_errors,
    muted: row.muted === 1,
    engineVersion: row.engine_version ?? LEGACY_ENGINE_VERSION,
    provenance: provenanceOf(row),
  };
}

/** 部署 → 行的列值（顺序同 DEPLOYMENT_COLUMNS）。 */
function rowValues(deployment: Deployment): (string | number | null)[] {
  return [
    deployment.id,
    deployment.mode,
    deployment.scriptId,
    deployment.versionId,
    deployment.runConfigId,
    JSON.stringify(deployment.config),
    deployment.status,
    deployment.pauseReason,
    deployment.stopReason,
    deployment.startedAt,
    deployment.stoppedAt,
    deployment.cursor,
    deployment.lastClose,
    deployment.nextRunAt,
    deployment.maxDrawdownPct,
    deployment.peakEquity,
    deployment.consecutiveErrors,
    deployment.muted ? 1 : 0,
    deployment.engineVersion,
    ...provenanceValues(deployment.provenance),
  ];
}

/** 快照是本仓储写下的；格式版本对不上（引擎换了快照格式却没写迁移）宁可报错，不按错的格式推进。 */
function engineSnapshotOf(json: string): EngineSnapshot {
  const snapshot = JSON.parse(json) as { readonly v?: unknown };
  if (snapshot.v !== 1)
    throw new Error(`unsupported engine snapshot version ${String(snapshot.v)}`);
  return snapshot as EngineSnapshot;
}

function appendEvents(sql: SqlExecutor, deploymentId: string, events: readonly DeploymentEvent[]) {
  if (events.length === 0) return;
  const { last } = sql
    .exec<{ last: number }>(
      "SELECT COALESCE(MAX(seq), 0) AS last FROM deployment_events WHERE deployment_id = ?",
      deploymentId,
    )
    .one();
  events.forEach((event, index) => {
    sql.exec(
      "INSERT INTO deployment_events (deployment_id, seq, kind, time, event_json) VALUES (?, ?, ?, ?, ?)",
      deploymentId,
      last + index + 1,
      event.kind,
      event.time,
      JSON.stringify(event),
    );
  });
}

function appendEquity(sql: SqlExecutor, deploymentId: string, point: EquityPoint | null) {
  if (point === null) return;
  sql.exec(
    `INSERT INTO deployment_equity (deployment_id, time, equity, buy_and_hold) VALUES (?, ?, ?, ?)
     ON CONFLICT (deployment_id, time) DO UPDATE SET equity = excluded.equity, buy_and_hold = excluded.buy_and_hold`,
    deploymentId,
    point.time,
    point.equity,
    point.buyAndHold,
  );
}

/** 列表 / 计数共用的筛选条件。 */
function listConditions(filter: Pick<DeploymentListFilter, "scriptId" | "status">): {
  conditions: string[];
  bindings: string[];
} {
  const conditions: string[] = [];
  const bindings: string[] = [];
  if (filter.status === "active") conditions.push("status IN ('running', 'paused')");
  if (filter.status === "stopped") conditions.push("status = 'stopped'");
  if (filter.scriptId !== undefined) {
    conditions.push("script_id = ?");
    bindings.push(filter.scriptId);
  }
  return { conditions, bindings };
}

const DORMANCY_CHECKED_AT = "dormancy_checked_at";
/** 所有者最近发出的开仓类实盘写（SIGLA-2342），JSON 数组。 */
const LIVE_OPEN_SPENDS = "live_open_spends";

export function createSqliteDeploymentRepository(storage: StrategyStorage): DeploymentRepository {
  const { sql } = storage;
  return {
    insert(deployment, snapshot) {
      const placeholders = DEPLOYMENT_COLUMNS.map(() => "?").join(", ");
      sql.exec(
        `INSERT INTO deployments (${SELECT_COLUMNS}, snapshot_json) VALUES (${placeholders}, ?)`,
        ...rowValues(deployment),
        JSON.stringify(snapshot),
      );
    },

    get(deploymentId) {
      const [row] = sql
        .exec<DeploymentRow>(`SELECT ${SELECT_COLUMNS} FROM deployments WHERE id = ?`, deploymentId)
        .toArray();
      return row === undefined ? null : deploymentOf(row);
    },

    snapshot(deploymentId) {
      const [row] = sql
        .exec<{ snapshot_json: string }>(
          "SELECT snapshot_json FROM deployments WHERE id = ?",
          deploymentId,
        )
        .toArray();
      return row === undefined ? null : engineSnapshotOf(row.snapshot_json);
    },

    listActive() {
      return sql
        .exec<DeploymentRow>(
          `SELECT ${SELECT_COLUMNS} FROM deployments WHERE status IN ('running', 'paused')
           ORDER BY next_run_at, id`,
        )
        .toArray()
        .map(deploymentOf);
    },

    listStoppedSince(time) {
      return sql
        .exec<DeploymentRow>(
          `SELECT ${SELECT_COLUMNS} FROM deployments WHERE status = 'stopped' AND stopped_at >= ?
           ORDER BY stopped_at, id`,
          time,
        )
        .toArray()
        .map(deploymentOf);
    },

    list({ status, scriptId, before, limit }) {
      const { conditions, bindings } = listConditions({ status, scriptId });
      if (before !== undefined) {
        // 游标那个部署不存在时子查询为空、比较为 NULL：结果为空。
        conditions.push(
          "(started_at, rowid) < (SELECT started_at, rowid FROM deployments WHERE id = ?)",
        );
        bindings.push(before);
      }
      const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
      return sql
        .exec<DeploymentRow>(
          `SELECT ${SELECT_COLUMNS} FROM deployments ${where}
           ORDER BY started_at DESC, rowid DESC LIMIT ?`,
          ...bindings,
          limit,
        )
        .toArray()
        .map(deploymentOf);
    },

    count(filter) {
      const { conditions, bindings } = listConditions(filter);
      const where = conditions.length === 0 ? "" : `WHERE ${conditions.join(" AND ")}`;
      return sql
        .exec<{ count: number }>(`SELECT COUNT(*) AS count FROM deployments ${where}`, ...bindings)
        .one().count;
    },

    save(deployment, change, alongside) {
      const assignments = DEPLOYMENT_COLUMNS.slice(1)
        .map((column) => `${column} = ?`)
        .join(", ");
      storage.transactionSync(() => {
        sql.exec(
          `UPDATE deployments SET ${assignments}, snapshot_json = ? WHERE id = ?`,
          ...rowValues(deployment).slice(1),
          JSON.stringify(change.snapshot),
          deployment.id,
        );
        appendEvents(sql, deployment.id, change.events);
        appendEquity(sql, deployment.id, change.equity);
        alongside?.();
      });
    },

    reschedule(deploymentId, nextRunAt) {
      sql.exec("UPDATE deployments SET next_run_at = ? WHERE id = ?", nextRunAt, deploymentId);
    },

    setMuted(deploymentId, muted) {
      sql.exec("UPDATE deployments SET muted = ? WHERE id = ?", muted ? 1 : 0, deploymentId);
    },

    events(deploymentId, { kinds, waitingForCandle, beforeSeq, limit }) {
      const conditions = ["deployment_id = ?"];
      const bindings: (string | number)[] = [deploymentId];
      if (kinds !== undefined && kinds.length > 0) {
        conditions.push(`kind IN (${kinds.map(() => "?").join(", ")})`);
        bindings.push(...kinds);
      }
      if (waitingForCandle === true) {
        conditions.push("kind = 'bars_missing' AND json_extract(event_json, '$.waiting') = 1");
      }
      if (beforeSeq !== undefined) {
        conditions.push("seq < ?");
        bindings.push(beforeSeq);
      }
      return sql
        .exec<{ seq: number; event_json: string }>(
          `SELECT seq, event_json FROM deployment_events WHERE ${conditions.join(" AND ")}
           ORDER BY seq DESC LIMIT ?`,
          ...bindings,
          limit,
        )
        .toArray()
        .map((row) => ({ seq: row.seq, event: JSON.parse(row.event_json) as DeploymentEvent }));
    },

    eventsOfKind(deploymentId, kind) {
      return sql
        .exec<{ event_json: string }>(
          "SELECT event_json FROM deployment_events WHERE deployment_id = ? AND kind = ? ORDER BY seq",
          deploymentId,
          kind,
        )
        .toArray()
        .map((row) => JSON.parse(row.event_json) as DeploymentEvent);
    },

    storedEventsOfKinds(deploymentId, kinds) {
      if (kinds.length === 0) return [];
      return sql
        .exec<{ seq: number; event_json: string }>(
          `SELECT seq, event_json FROM deployment_events
           WHERE deployment_id = ? AND kind IN (${kinds.map(() => "?").join(", ")}) ORDER BY seq`,
          deploymentId,
          ...kinds,
        )
        .toArray()
        .map((row) => ({ seq: row.seq, event: JSON.parse(row.event_json) as DeploymentEvent }));
    },

    equityCurve(deploymentId) {
      return sql
        .exec<EquityRow>(
          "SELECT time, equity, buy_and_hold FROM deployment_equity WHERE deployment_id = ? ORDER BY time",
          deploymentId,
        )
        .toArray()
        .map((row) => ({ time: row.time, equity: row.equity, buyAndHold: row.buy_and_hold }));
    },

    dormancyCheckedAt() {
      const [row] = sql
        .exec<{ value: string }>("SELECT value FROM owner_state WHERE key = ?", DORMANCY_CHECKED_AT)
        .toArray();
      return row === undefined ? null : Number.parseInt(row.value, 10);
    },

    markDormancyChecked(at) {
      sql.exec(
        `INSERT INTO owner_state (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        DORMANCY_CHECKED_AT,
        String(at),
      );
    },

    liveOpenSpends() {
      const [row] = sql
        .exec<{ value: string }>("SELECT value FROM owner_state WHERE key = ?", LIVE_OPEN_SPENDS)
        .toArray();
      return row === undefined ? [] : (JSON.parse(row.value) as LiveOpenSpend[]);
    },

    saveLiveOpenSpends(spends) {
      sql.exec(
        `INSERT INTO owner_state (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        LIVE_OPEN_SPENDS,
        JSON.stringify(spends),
      );
    },
  };
}
