import type { StrategyRepository } from "../../application/ports";
import {
  isTruncated,
  type BacktestRecord,
  type StoredRunConfig,
  type StrategyScript,
  type StrategyVersion,
  type StrategyVersionSummary,
  type VersionOrigin,
} from "../../domain/entities/strategy";
import { compileScript } from "../../domain/script/compileScript";
import type { ParamDeclaration } from "../../domain/signal/dsl";
import { RunConfigSchema, type RunConfig } from "../../domain/value-objects/runConfig";
import { createSqliteObservationLibraryRepository } from "./observationLibraryRepository";
import { provenanceOf, provenanceValues, type ProvenanceRow } from "./provenanceColumns";
import type { SqlExecutor } from "./sqlStorage";

// StrategyOwner DO 的 SQLite 仓储。DO 名 = user_id，一个所有者一个库：不同所有者天然互不可读。

interface ScriptRow extends Record<string, string | number | null> {
  id: string;
  name: string;
  description: string;
  created_at: number;
}

interface VersionSummaryRow extends Record<string, string | number | null>, ProvenanceRow {
  id: string;
  script_id: string;
  number: number;
  created_at: number;
  dsl_version: number;
  /** 用户写的版本为空串（v1 的列是 NOT NULL）。 */
  template_id: string;
  params_json: string;
  /** v3 起有；NULL = 官方模板（旧行）。 */
  origin_kind: VersionOrigin["kind"] | null;
}

interface VersionRow extends VersionSummaryRow {
  source: string;
  /** v3 起有；v1/v2 的旧行为 NULL（只可能是官方模板，读时现转译）。 */
  compiled: string | null;
  /** v9 起有；NULL 代表纯代码版本。 */
  definition_json: string | null;
}

interface RunConfigRow extends Record<string, string | number> {
  id: string;
  script_id: string;
  created_at: number;
  updated_at: number;
  config_json: string;
}

interface BacktestRow extends Record<string, string | number | null> {
  id: string;
  version_id: string;
  run_config_id: string;
  config_json: string;
  range_from: number;
  range_to: number;
  data_revision: number | null;
  engine_version: string;
  created_at: number;
  outcome_json: string;
  /** v2 起有（SIGLA-1875 之前没有线上回测记录：没有界面、mainnet 无会话）；为 NULL 时按数据段算。 */
  requested_from: number | null;
  requested_to: number | null;
}

function backtestOf(row: BacktestRow): BacktestRecord {
  const config = configOf(row.config_json);
  const range = { from: row.range_from, to: row.range_to };
  const requestedRange =
    row.requested_from === null || row.requested_to === null
      ? range
      : { from: row.requested_from, to: row.requested_to };
  return {
    id: row.id,
    versionId: row.version_id,
    runConfigId: row.run_config_id,
    config,
    requestedRange,
    range,
    truncated: isTruncated(requestedRange, range, config.interval),
    dataRevision: row.data_revision,
    engineVersion: row.engine_version,
    createdAt: row.created_at,
    outcome: JSON.parse(row.outcome_json) as BacktestRecord["outcome"],
  };
}

function scriptOf(row: ScriptRow): StrategyScript {
  return { id: row.id, name: row.name, description: row.description, createdAt: row.created_at };
}

function originOf(row: VersionSummaryRow): VersionOrigin {
  return row.origin_kind === "user"
    ? { kind: "user" }
    : { kind: "official_template", templateId: row.template_id };
}

function summaryOf(row: VersionSummaryRow): StrategyVersionSummary {
  return {
    id: row.id,
    scriptId: row.script_id,
    number: row.number,
    createdAt: row.created_at,
    dslVersion: row.dsl_version,
    origin: originOf(row),
    params: JSON.parse(row.params_json) as ParamDeclaration[],
    provenance: provenanceOf(row),
  };
}

/** 版本的产物；SIGLA-1870 之前存下的旧行没有产物，按源码现转译（只可能是受信的官方模板源码）。 */
function compiledOf(row: VersionRow): string {
  if (row.compiled !== null) return row.compiled;
  const result = compileScript(row.source);
  if (!result.ok) throw new Error(`stored version ${row.id} does not compile`);
  return result.compiled;
}

function versionOf(row: VersionRow): StrategyVersion {
  return {
    ...summaryOf(row),
    source: row.source,
    compiled: compiledOf(row),
    ...(row.definition_json == null
      ? {}
      : {
          definition: JSON.parse(row.definition_json) as NonNullable<StrategyVersion["definition"]>,
        }),
  };
}

function configOf(json: string): RunConfig {
  return RunConfigSchema.parse(JSON.parse(json));
}

function runConfigOf(row: RunConfigRow): StoredRunConfig {
  return {
    id: row.id,
    scriptId: row.script_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    config: configOf(row.config_json),
  };
}

export function createSqliteStrategyRepository(sql: SqlExecutor): StrategyRepository {
  return {
    ...createSqliteObservationLibraryRepository(sql),

    createScript(script) {
      sql.exec(
        "INSERT INTO scripts (id, name, description, created_at) VALUES (?, ?, ?, ?)",
        script.id,
        script.name,
        script.description,
        script.createdAt,
      );
    },

    renameScript(scriptId, name) {
      const [row] = sql
        .exec<ScriptRow>(
          "UPDATE scripts SET name = ? WHERE id = ? AND deleted_at IS NULL RETURNING *",
          name,
          scriptId,
        )
        .toArray();
      return row === undefined ? null : scriptOf(row);
    },

    softDeleteScript(scriptId, deletedAt) {
      sql.exec(
        "UPDATE scripts SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
        deletedAt,
        scriptId,
      );
    },

    listScripts() {
      return sql
        .exec<ScriptRow>("SELECT * FROM scripts WHERE deleted_at IS NULL ORDER BY created_at, id")
        .toArray()
        .map(scriptOf);
    },

    getScript(scriptId, options) {
      const [row] = sql
        .exec<ScriptRow>(
          options?.includeDeleted === true
            ? "SELECT * FROM scripts WHERE id = ?"
            : "SELECT * FROM scripts WHERE id = ? AND deleted_at IS NULL",
          scriptId,
        )
        .toArray();
      return row === undefined ? null : scriptOf(row);
    },

    appendVersion(version) {
      const { next } = sql
        .exec<{ next: number }>(
          "SELECT COALESCE(MAX(number), 0) + 1 AS next FROM versions WHERE script_id = ?",
          version.scriptId,
        )
        .one();
      const { origin } = version;
      sql.exec(
        `INSERT INTO versions (id, script_id, number, created_at, dsl_version, source, template_id, params_json,
           compiled, origin_kind, provenance_kind, bot_id, thread_id, definition_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        version.id,
        version.scriptId,
        next,
        version.createdAt,
        version.dslVersion,
        version.source,
        origin.kind === "official_template" ? origin.templateId : "",
        JSON.stringify(version.params),
        version.compiled,
        origin.kind,
        ...provenanceValues(version.provenance),
        version.definition === undefined ? null : JSON.stringify(version.definition),
      );
      return { ...version, number: next };
    },

    listVersions(scriptId) {
      return sql
        .exec<VersionSummaryRow>(
          `SELECT id, script_id, number, created_at, dsl_version, template_id, params_json,
             origin_kind, provenance_kind, bot_id, thread_id FROM versions WHERE script_id = ? ORDER BY number`,
          scriptId,
        )
        .toArray()
        .map(summaryOf);
    },

    getVersion(versionId) {
      const [row] = sql
        .exec<VersionRow>("SELECT * FROM versions WHERE id = ?", versionId)
        .toArray();
      return row === undefined ? null : versionOf(row);
    },

    addToSandboxBundle(day, versionId) {
      sql.exec("DELETE FROM sandbox_bundle_versions WHERE day < ?", day);
      sql.exec(
        "INSERT OR IGNORE INTO sandbox_bundle_versions (day, version_id) VALUES (?, ?)",
        day,
        versionId,
      );
    },

    listSandboxBundleIds(day) {
      return sql
        .exec<{ version_id: string }>(
          "SELECT version_id FROM sandbox_bundle_versions WHERE day = ? ORDER BY version_id",
          day,
        )
        .toArray()
        .map((row) => row.version_id);
    },

    getExecutableVersions(versionIds) {
      return versionIds.map((versionId) => {
        const [row] = sql
          .exec<VersionRow>("SELECT * FROM versions WHERE id = ?", versionId)
          .toArray();
        if (row === undefined) throw new Error(`version ${versionId} is missing`);
        return { id: row.id, compiled: compiledOf(row) };
      });
    },

    createRunConfig(runConfig) {
      sql.exec(
        "INSERT INTO run_configs (id, script_id, created_at, updated_at, config_json) VALUES (?, ?, ?, ?, ?)",
        runConfig.id,
        runConfig.scriptId,
        runConfig.createdAt,
        runConfig.updatedAt,
        JSON.stringify(runConfig.config),
      );
    },

    updateRunConfig(runConfigId, config, updatedAt) {
      const [row] = sql
        .exec<{ id: string }>(
          "UPDATE run_configs SET config_json = ?, updated_at = ? WHERE id = ? RETURNING id",
          JSON.stringify(config),
          updatedAt,
          runConfigId,
        )
        .toArray();
      return row !== undefined;
    },

    getRunConfig(runConfigId) {
      const [row] = sql
        .exec<RunConfigRow>("SELECT * FROM run_configs WHERE id = ?", runConfigId)
        .toArray();
      return row === undefined ? null : runConfigOf(row);
    },

    listRunConfigs(scriptId) {
      return sql
        .exec<RunConfigRow>(
          "SELECT * FROM run_configs WHERE script_id = ? ORDER BY created_at, id",
          scriptId,
        )
        .toArray()
        .map(runConfigOf);
    },

    saveBacktest(record, reuseKey) {
      sql.exec(
        `INSERT INTO backtests (id, version_id, run_config_id, config_json, range_from, range_to, data_revision,
           engine_version, created_at, status, outcome_json, requested_from, requested_to, reuse_key)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        record.id,
        record.versionId,
        record.runConfigId,
        JSON.stringify(record.config),
        record.range.from,
        record.range.to,
        record.dataRevision,
        record.engineVersion,
        record.createdAt,
        record.outcome.status,
        JSON.stringify(record.outcome),
        record.requestedRange.from,
        record.requestedRange.to,
        reuseKey,
      );
    },

    findBacktestByReuseKey(reuseKey) {
      const [row] = sql
        .exec<BacktestRow>(
          "SELECT * FROM backtests WHERE reuse_key = ? ORDER BY created_at, id LIMIT 1",
          reuseKey,
        )
        .toArray();
      return row === undefined ? null : backtestOf(row);
    },

    countBacktestsSince(time) {
      return sql
        .exec<{ count: number }>(
          `SELECT COUNT(*) AS count FROM backtests
           WHERE created_at >= ? AND json_extract(outcome_json, '$.error.code') IS NOT 'observation_data_limit'`,
          time,
        )
        .one().count;
    },

    deleteBacktest(backtestId) {
      sql.exec("DELETE FROM backtests WHERE id = ?", backtestId);
    },

    getBacktest(backtestId) {
      const [row] = sql
        .exec<BacktestRow>("SELECT * FROM backtests WHERE id = ?", backtestId)
        .toArray();
      return row === undefined ? null : backtestOf(row);
    },

    latestCompletedBacktest(versionId, coin, interval) {
      const row = sql
        .exec<BacktestRow>(
          `SELECT * FROM backtests WHERE version_id = ? AND status = 'completed'
         AND json_extract(config_json, '$.coin') = ? AND json_extract(config_json, '$.interval') = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
          versionId,
          coin,
          interval,
        )
        .toArray()[0];
      return row === undefined ? null : backtestOf(row);
    },

    listBacktests({ scriptId, versionId, before, limit }) {
      const conditions = ["versions.script_id = ?"];
      const bindings: (string | number)[] = [scriptId];
      if (versionId !== undefined) {
        conditions.push("backtests.version_id = ?");
        bindings.push(versionId);
      }
      if (before !== undefined) {
        // 游标那条不在这个脚本下（或不存在）时子查询为空、比较为 NULL：结果为空。
        conditions.push(
          `(backtests.created_at, backtests.rowid) < (
             SELECT anchor.created_at, anchor.rowid FROM backtests AS anchor
             JOIN versions AS anchor_version ON anchor_version.id = anchor.version_id
             WHERE anchor.id = ? AND anchor_version.script_id = ?)`,
        );
        bindings.push(before, scriptId);
      }
      return sql
        .exec<BacktestRow>(
          `SELECT backtests.* FROM backtests JOIN versions ON versions.id = backtests.version_id
           WHERE ${conditions.join(" AND ")}
           ORDER BY backtests.created_at DESC, backtests.rowid DESC LIMIT ?`,
          ...bindings,
          limit,
        )
        .toArray()
        .map(backtestOf);
    },
  };
}
